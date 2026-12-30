// /data/…: queries, edits, live updates and history.
import {Buffer} from 'node:buffer'
import type {Call, Caller} from './call'
import {boom, lake} from './errors'
import type {CommitRequest, ListenRequest, ListenerSpec, QueryRequest} from './dataset'
import {afterAssetChanges} from './assets'
import {type DatasetRow, type Identity, listDatasets} from './directory'
import type {LiveRequest} from './live'
import {groups} from './control'
import {rulesFor} from './hooks'
import {datasetStub} from './region'

const MAX_BODY = 8_000_000
const KEEPALIVE_MS = 20_000
const MAX_BACKLOG = 4_000_000

function jsonParams(search: URLSearchParams): Record<string, unknown> {
  const params: Record<string, unknown> = {}
  for (const [name, value] of search) {
    if (!name.startsWith('$')) continue
    try {
      params[name.slice(1)] = JSON.parse(value)
    } catch {
      throw lake(400, 'httpBadRequest', `Parameter ${name} is not valid JSON`)
    }
  }
  return params
}

export async function readBody(call: Call): Promise<string> {
  if (Number(call.request.headers.get('content-length') ?? 0) > MAX_BODY) {
    throw boom(413, `The request is larger than ${MAX_BODY} bytes`)
  }
  const bytes = await call.request.arrayBuffer()
  if (bytes.byteLength > MAX_BODY) throw boom(413, `The request is larger than ${MAX_BODY} bytes`)
  return Buffer.from(bytes).toString('utf8')
}

type QueryFields = Omit<QueryRequest, keyof Caller>

/** What `/data/query` asks, from its URL. */
export function queryFromUrl(search: URLSearchParams): QueryFields {
  const query = search.get('query')
  if (query === null) throw lake(400, 'httpBadRequest', 'Missing query parameter "query"')
  const explain = search.get('explain') ?? 'false'
  if (explain !== 'true' && explain !== 'only' && explain !== 'false') throw lake(400, 'httpBadRequest', 'The parameter "explain" is true, false or only')
  return {
    query,
    params: jsonParams(search),
    returnQuery: search.get('returnQuery') !== 'false',
    perspective: search.get('perspective') ?? undefined,
    sourceMap: search.get('resultSourceMap') ?? undefined,
    ...(explain !== 'false' && {explain}),
  }
}

async function queryFromBody(call: Call): Promise<QueryFields> {
  let body: {query?: unknown; params?: Record<string, unknown>; returnQuery?: boolean} | null
  try {
    const text = await readBody(call)
    body = JSON.parse(text)
    if (body) Object.assign(call.line, {query: typeof body.query === 'string' ? body.query : undefined, params: text.length > 100_000 ? '(too long)' : {...(call.line.params as object), ...body.params}})
  } catch (error) {
    if (error instanceof SyntaxError) throw lake(400, 'httpBadRequest', 'The request body is not valid JSON')
    throw error
  }
  if (typeof body?.query !== 'string') throw lake(400, 'httpBadRequest', 'The request body needs a "query"')
  const search = new URLSearchParams(call.query)
  search.set('query', body.query)
  const fields = queryFromUrl(search)
  return {
    ...fields,
    params: {...fields.params, ...body.params},
    returnQuery: body.returnQuery ?? fields.returnQuery,
  }
}

/**
 * Studio's question for who may be mentioned or given a task, word for word.
 * Who is in which group is in D1, not in documents, so it is answered from there.
 */
const GROUPS = '*[_type == "system.group"]{members, grants}'

export async function query(call: Call): Promise<Response> {
  const dataset = await call.dataset()
  if (call.query.get('query') === GROUPS && (await call.who())?.role) return Response.json({result: await groups(call), ms: 0})
  return queryIn(call, dataset)
}

type Params = Record<string, unknown>
/** `meant` changes the parameters before they are used. */
export async function queryIn(call: Call, dataset: DatasetRow, meant = (params: Params) => params): Promise<Response> {
  const caller = await call.reader(dataset)
  const asked = call.request.method === 'POST' ? await queryFromBody(call) : queryFromUrl(call.query)
  // A plan says how the dataset is stored and how much is in it.
  if (asked.explain && !(await call.who())?.role) throw boom(401, 'You must be signed in to see a query plan', {errorCode: 'SIO-401-ANF'})
  return call.ask(dataset, '/query', {...caller, ...asked, params: meant(asked.params)})
}

const splitIds = (text: string): string[] => {
  const ids = [...new Set(text.split(',').map((id) => id.trim()).filter(Boolean))]
  if (ids.length === 0 || ids.length > 1_000) throw boom(400, 'Between 1 and 1,000 document IDs are needed')
  return ids
}

export async function documents(call: Call): Promise<Response> {
  const dataset = await call.dataset()
  const caller = await call.reader(dataset)
  return call.ask(dataset, '/doc', {ids: splitIds(call.params.ids!), caller})
}

const commit = (actions: boolean) => async (call: Call): Promise<Response> => {
  const who = await call.who()
  if (!who?.role || who.role === 'viewer') {
    if (!who) throw boom(401, 'You must be signed in to edit', {errorCode: 'SIO-401-ANF'})
    throw lakeForbidden()
  }
  const dataset = await call.dataset()
  const hooks = rulesFor(call.env, call.project.id, dataset)
  const request: CommitRequest = {
    ...(await call.reader(dataset)),
    body: await readBody(call),
    actions,
    author: who.id,
    transactionId: call.query.get('transactionId') ?? undefined,
    returnIds: call.flag('returnIds'),
    returnDocuments: call.flag('returnDocuments'),
    autoGenerateArrayKeys: call.flag('autoGenerateArrayKeys'),
    dryRun: call.flag('dryRun'),
    hooks: await hooks,
  }
  const answer = await call.ask(dataset, '/commit', request)
  return afterAssetChanges(call, dataset, answer)
}

const lakeForbidden = () => {
  const description = 'Insufficient permissions; permission "update" required'
  return boom(403, description, {
    error: {
      type: 'mutationError',
      description: `The mutation(s) failed: ${description}`,
      items: [{error: {type: 'insufficientPermissionsError', description, permission: 'update'}}],
    },
  })
}

export const mutate = commit(false)
export const actions = commit(true)

export async function exportDataset(call: Call): Promise<Response> {
  await call.need('viewer')
  const types = call.query.get('types')
  return call.ask(await call.dataset(), '/export', {types: types ? types.split(',') : null})
}

export async function references(call: Call): Promise<Response> {
  await call.need('viewer')
  const dataset = await call.dataset()
  const limit = Math.min(Number(call.query.get('limit') ?? 100) || 100, 1_000)

  const all = await listDatasets(call.env, call.project.id, true)
  let totalCount = 0
  const found: {projectId: string; datasetName: string; documentId: string}[] = []
  for (const source of all) {
    const internal = source.name === dataset.name
    if (internal && call.flag('excludeInternalReferences')) continue
    const answer = await call.ask(source, '/references', {id: call.params.id, dataset: dataset.name, internal, limit})
    const {totalCount: count, ids} = (await answer.json()) as {totalCount: number; ids: string[]}
    totalCount += count
    for (const documentId of ids) found.push({projectId: call.project.id, datasetName: source.name, documentId})
  }
  return Response.json({totalCount, references: found.slice(0, limit)})
}

// --- Live updates

export const listen = async (call: Call): Promise<Response> => listenIn(call, await call.dataset())

export async function listenIn(call: Call, dataset: DatasetRow, meant = (params: Params) => params): Promise<Response> {
  const text = call.query.get('query')
  if (!text) throw lake(400, 'httpBadRequest', 'Missing query parameter "query"')
  const who = await call.who()
  const spec: ListenerSpec = {
    ...(await call.reader(dataset)),
    query: text,
    params: meant(jsonParams(call.query)),
    includeResult: call.flag('includeResult'),
    includePreviousRevision: call.flag('includePreviousRevision'),
    includeMutations: call.query.get('includeMutations') !== 'false',
    includeAllVersions: call.flag('includeAllVersions'),
    effects: call.query.get('effectFormat') === 'mendoza',
    visibility: call.query.get('visibility') ?? 'query',
  }
  const start: ListenRequest = {
    spec,
    last: call.flag('enableResume') ? call.request.headers.get('last-event-id') : null,
    hash: who?.hash ?? null,
    until: who?.expiresAt ?? null,
  }
  return relay(call, dataset, '/listen', who, start)
}

/** The Live Content API: `message` events that say which query tags changed. */
export async function liveEvents(call: Call): Promise<Response> {
  const dataset = await call.dataset()
  const who = await call.who()
  const includeDrafts = call.flag('includeDrafts')
  // Without drafts the client never says who is asking, so a private dataset
  // answers too. All it tells is that something was published.
  if (includeDrafts && !who?.role) {
    throw boom(401, 'includeDrafts needs an authenticated request', {errorCode: 'SIO-401-ANF'})
  }
  const start: LiveRequest = {
    project: call.project.id, dataset: dataset.name, includeDrafts,
    last: call.request.headers.get('last-event-id'), until: who?.expiresAt ?? null,
  }
  return relay(call, dataset, '/live', who, start)
}

/**
 * Server-sent events. This Worker holds the browser's response open, and a
 * socket to the dataset, whose object can sleep between edits.
 */
async function relay(
  call: Call, dataset: DatasetRow, path: string, who: Identity | undefined, start: ListenRequest | LiveRequest,
): Promise<Response> {
  const stub = datasetStub(call.env, dataset.object)
  const opened = await stub.fetch(`https://dataset${path}`, {
    headers: {upgrade: 'websocket', ...(who && {'x-credential': who.hash})},
  })
  const socket = opened.webSocket
  if (!socket) throw boom(503, 'Live updates are not available right now')

  const encoder = new TextEncoder()
  let timer: ReturnType<typeof setInterval> | undefined
  let quiet = 0
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        let open = true
        const end = () => {
          if (!open) return
          open = false
          clearInterval(timer)
          try {
            controller.close()
          } catch {
            // The browser is already gone.
          }
          try {
            socket.close(1000, 'done')
          } catch {
            // Closed by the other side.
          }
        }
        const write = (chunk: string) => {
          // A reader this far behind reconnects and catches up from the log.
          if (!open) return
          if ((controller.desiredSize ?? 0) < -MAX_BACKLOG) return end()
          controller.enqueue(encoder.encode(chunk))
        }
        socket.accept()
        socket.addEventListener('message', ({data}) => {
          quiet = 0
          if (data !== 'pong') write(String(data))
        })
        socket.addEventListener('close', end)
        socket.addEventListener('error', end)
        call.request.signal.addEventListener('abort', end)
        write(':\n\n')
        socket.send(JSON.stringify(start))
        timer = setInterval(() => {
          write(':\n\n')
          // The dataset answers `ping` without waking up. Silence means the
          // connection is dead, and the browser has to make a new one.
          quiet += 1
          if (quiet > 9) return end()
          if (quiet > 3) {
            try {
              socket.send('ping')
            } catch {
              end()
            }
          }
        }, KEEPALIVE_MS)
      },
      cancel() {
        clearInterval(timer)
        try {
          socket.close(1000, 'done')
        } catch {
          // Closed by the other side.
        }
      },
    },
    new ByteLengthQueuingStrategy({highWaterMark: 65_536}),
  )
  return new Response(stream, {
    headers: {'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no'},
  })
}

/** Presence: the browser's WebSocket goes straight to the dataset. */
export async function socket(call: Call): Promise<Response> {
  if (call.request.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw boom(426, 'A WebSocket is needed')
  const dataset = await call.dataset()
  const stub = datasetStub(call.env, dataset.object)
  // Only what the object needs; the credential comes as the first message.
  return stub.fetch('https://dataset/presence', {headers: {upgrade: 'websocket', 'x-project': call.project.id}})
}

// --- History

export async function historyDocuments(call: Call): Promise<Response> {
  await call.need('viewer')
  const revision = call.query.get('revision') ?? undefined
  const time = call.query.get('time') ?? undefined
  const last = call.query.has('lastRevision') && call.query.get('lastRevision') !== 'false'
  if (!revision && !time && !last) throw boom(400, 'One of `revision`, `time` or `lastRevision` is needed')
  return call.ask(await call.dataset(), '/history/documents', {ids: splitIds(call.params.ids!), revision, time, last: last && !revision && !time})
}

export async function historyTransactions(call: Call): Promise<Response> {
  await call.need('viewer')
  if (!call.flag('excludeContent')) throw boom(403, 'Set `excludeContent=true`')
  const q = call.query
  const authors = q.get('authors')
  return call.ask(await call.dataset(), '/history/transactions', {
    ids: call.params.ids ? splitIds(call.params.ids) : null,
    authors: authors ? authors.split(',') : null,
    from: q.get('fromTransaction'),
    to: q.get('toTransaction'),
    fromTime: q.get('fromTime'),
    toTime: q.get('toTime'),
    reverse: call.flag('reverse'),
    limit: Math.min(Math.max(Number(q.get('limit')) || 1_000, 1), 10_000),
    mutations: !call.flag('excludeMutations'),
    effects: q.get('effectFormat') === 'mendoza',
    identifiedOnly: call.flag('includeIdentifiedDocumentsOnly'),
  })
}

/** What happened to a release: created, documents added, scheduled, published… */
export async function historyReleaseEvents(call: Call): Promise<Response> {
  await call.need('viewer')
  return call.ask(await call.dataset(), '/history/releases', {
    release: call.params.id,
    limit: Math.min(Math.max(Number(call.query.get('limit')) || 100, 1), 1_000),
    cursor: call.query.get('nextCursor') || null,
  })
}

export async function historyEvents(call: Call): Promise<Response> {
  await call.need('viewer')
  const cursor = call.query.get('nextCursor')
  if (cursor && !/^\d+$/.test(cursor)) throw boom(400, 'nextCursor is not valid')
  return call.ask(await call.dataset(), '/history/events', {
    id: call.params.id,
    limit: Math.min(Math.max(Number(call.query.get('limit')) || 100, 1), 1_000),
    cursor: cursor ? Number(cursor) : null,
  })
}
