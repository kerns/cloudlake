// One dataset: a Durable Object whose SQLite holds the documents and the edit
// log. Everything here runs one request at a time. The Worker has already
// decided who the caller is; `Caller` says what they may see.
import {DurableObject} from 'cloudflare:workers'
import type {Caller} from './call'
import {type DatasetRow, identify} from './directory'
import {withEngine} from './engine'
import type {Env} from './env'
import {HttpError, boom} from './errors'
import {type HookRule, rulesFor} from './hooks'
import * as history from './history'
import {type LiveRequest, type LiveSeat, live, syncTags} from './live'
import {type Line, record} from './log'
import {Outbox, outboxTables} from './outbox'
import {HEARTBEAT_MS, type PresenceSeat, presence} from './presence'
import {dueReleases, nextRelease} from './releases'
import {type Step, takeSteps} from './steps'

const encoder = new TextEncoder()
const JSON_HEADERS = {'content-type': 'application/json; charset=utf-8'}

export interface QueryRequest extends Caller {
  query: string
  params: Record<string, unknown>
  perspective?: string
  sourceMap?: string
  /** The plan with the result, or instead of it. */
  explain?: 'true' | 'only'
  returnQuery: boolean
}

export interface CommitRequest extends Caller {
  body: string
  actions: boolean
  author: string
  transactionId?: string
  returnIds: boolean
  returnDocuments: boolean
  autoGenerateArrayKeys: boolean
  dryRun: boolean
  /** The webhooks this change may concern. */
  hooks?: HookRule[]
}

export interface ListenerSpec extends Caller {
  query: string
  params: Record<string, unknown>
  includeResult: boolean
  includePreviousRevision: boolean
  includeMutations: boolean
  includeAllVersions: boolean
  effects: boolean
  visibility: string
}

/** The Worker's first message on a listener's socket. */
export interface ListenRequest {
  spec: ListenerSpec
  /** The last event id the client saw; only with `enableResume`. */
  last: string | null
  /** The credential's hash, and when it expires. */
  hash: string | null
  until: number | null
}

interface ListenerSeat {
  kind: 'listener'
  spec: ListenerSpec
  until: number | null
}

export type Seat = ListenerSeat | LiveSeat | PresenceSeat

const LISTENER = 'listener'
const ANONYMOUS = 'anonymous'
const RETRY_MS = 60_000
export const credentialTag = (hash: string | null) => (hash ? `key:${hash}` : ANONYMOUS)

export function sse(event: string, data: string, id?: string): string {
  return `event: ${event}\n${id === undefined ? '' : `id: ${id}\n`}data: ${data}\n\n`
}

/**
 * What makes the storage of a dataset. A step that was released never changes,
 * nor do the tables it makes (engine/src/schema.rs for the first): people have
 * content in them. A change is a new step at the end. The first finds its tables
 * there already in a dataset from 0.1.4, which did not count yet.
 */
const STEPS: Step[] = [
  (sql) => {
    withEngine(sql, (engine) => engine.migrate())
    sql.exec('CREATE TABLE IF NOT EXISTS self (one INTEGER PRIMARY KEY CHECK (one = 1), project TEXT NOT NULL, dataset TEXT NOT NULL)')
    outboxTables(sql)
  },
]
const LATER_MS = 3600_000

export class Dataset extends DurableObject<Env> {
  #sql: SqlStorage
  /** The newest transaction that changed something anonymous readers can see. */
  #published: number | undefined
  #outbox: Outbox
  /** False when a newer Cloudlake changed the storage: then this one keeps its hands off. */
  #usable: boolean
  /** Whether it has written down which dataset it is, for work nobody asked for. */
  #named = false

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.#sql = ctx.storage.sql
    this.#usable = takeSteps(ctx.storage, STEPS)
    this.#outbox = new Outbox(ctx, env, (time) => this.#wakeBy(time))
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname
    try {
      if (!this.#usable) throw boom(503, 'A newer version of Cloudlake changed this dataset, and this server is older. An administrator can update it: npx cloudlake@latest update')
      if (request.headers.get('upgrade') === 'websocket') return this.#openSocket(path, request)
      const body = await request.json()
      return await this.#answer(path, body)
    } catch (error) {
      if (error instanceof HttpError) {
        return Response.json(error.body, {status: error.status, headers: error.headers})
      }
      throw error
    }
  }

  async #answer(path: string, body: any): Promise<Response> {
    const sql = this.#sql
    switch (path) {
      case '/query':
        return this.#query(body)
      case '/commit':
        return this.#commit(body)
      case '/doc':
        return this.#documents(body.ids, body.caller)
      case '/export':
        return this.#export(body.types)
      case '/version':
        return new Response(String(this.#publishedVersion()))
      case '/references':
        return this.#references(body)
      case '/history/documents':
        return history.documentsAt(sql, body)
      case '/history/transactions':
        return history.transactions(sql, body)
      case '/history/events':
        return history.documentEvents(sql, body)
      case '/history/releases':
        return history.releaseEvents(sql, body)
      case '/hooks/check':
        withEngine(sql, (engine) => engine.check_hook(JSON.stringify({...body, now: Date.now()})))
        return new Response(null, {status: 204})
      case '/hooks/cancel':
        this.#outbox.cancel(body.hook)
        return new Response(null, {status: 204})
      case '/hooks/log':
        return Response.json(this.#outbox.log(body))
      case '/close': {
        // A credential was revoked, or the dataset became private.
        for (const socket of this.ctx.getWebSockets(credentialTag(body.hash))) socket.close(4001, 'Unauthorized')
        if (body.hash) presence.revoke(this.ctx, body.hash)
        return new Response(null, {status: 204})
      }
      case '/destroy': {
        this.#outbox.stop()
        for (const socket of this.ctx.getWebSockets()) socket.close(4004, 'Dataset deleted')
        await this.ctx.storage.deleteAlarm()
        await this.ctx.storage.deleteAll()
        return new Response(null, {status: 204})
      }
      default:
        throw boom(404, 'Not found')
    }
  }

  // --- Reading

  #query(request: QueryRequest): Response {
    const fields = withEngine(this.#sql, (engine) =>
      engine.query(JSON.stringify({...request, now: Date.now()})),
    )
    const head = request.returnQuery ? `{"query":${JSON.stringify(request.query)},` : '{'
    const tags = syncTags(request)
    return bytes(head, fields, tags ? `,"syncTags":${JSON.stringify(tags)},"ms":0}` : ',"ms":0}')
  }

  #documents(ids: string[], caller: Caller): Response {
    const found = new Map<string, string>()
    if (!caller.noAccess) {
      for (const row of this.#sql.exec<{id: string; body: string}>(
        'SELECT id, body FROM documents WHERE id IN (SELECT value FROM json_each(?))',
        JSON.stringify(ids),
      )) {
        found.set(row.id, row.body)
      }
    }
    const documents: string[] = []
    const omitted: {id: string; reason: 'existence' | 'permission'}[] = []
    for (const id of ids) {
      const hidden = caller.noAccess || (caller.publicOnly && id.includes('.'))
      const body = hidden ? undefined : found.get(id)
      if (body !== undefined) documents.push(body)
      else omitted.push({id, reason: hidden ? 'permission' : 'existence'})
    }
    return new Response(
      `{"ms":0,"documents":[${documents.join(',')}],"omitted":${JSON.stringify(omitted)}}`,
      {headers: JSON_HEADERS},
    )
  }

  /** Every document as one line of JSON, in the order they were first saved. */
  #export(types: string[] | null): Response {
    const sql = this.#sql
    let after = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const rows = sql
          .exec<{rid: number; body: string}>(
            `SELECT rid, body FROM documents WHERE rid > ?1
             AND (?2 IS NULL OR type IN (SELECT value FROM json_each(?2))) ORDER BY rid LIMIT 100`,
            after,
            types && JSON.stringify(types),
          )
          .toArray()
        const last = rows.at(-1)
        if (!last) return controller.close()
        after = last.rid
        controller.enqueue(encoder.encode(rows.map((row) => `${row.body}\n`).join('')))
      },
    })
    return new Response(stream, {headers: {'content-type': 'application/x-ndjson'}})
  }

  #references({id, dataset, internal, limit}: {
    id: string; dataset: string; internal: boolean; limit: number
  }): Response {
    // A reference into another dataset names it in `_dataset`.
    const where = internal
      ? 'r.ref = ?1 AND ?2 = ?2'
      : `r.ref = ?1 AND EXISTS (SELECT 1 FROM json_tree(d.body) t WHERE t.key = '_ref' AND t.atom = ?1
         AND json_extract(d.body, substr(t.fullkey, 1, length(t.fullkey) - 5) || '._dataset') = ?2)`
    const rows = this.#sql
      .exec<{id: string}>(
        `SELECT d.id FROM refs r JOIN documents d ON d.rid = r.src WHERE ${where} ORDER BY d.id`,
        id, dataset,
      )
      .toArray()
    return Response.json({totalCount: rows.length, ids: rows.slice(0, limit).map((row) => row.id)})
  }

  // --- Writing

  #commit({hooks = [], ...request}: CommitRequest): Response {
    let changed: {id: string; type?: string}[] = []
    let told = false
    const {project, dataset} = request
    if (project && !this.#named) {
      this.#sql.exec('INSERT OR REPLACE INTO self VALUES (1, ?, ?)', project, dataset)
      this.#named = true
    }
    const answer = this.ctx.storage.transactionSync(() =>
      withEngine(this.#sql, (engine) => {
        const text = engine.commit(JSON.stringify({...request, now: Date.now()}))
        changed = JSON.parse(engine.changed())
        if (changed.length > 0) told = this.#outbox.add(hooks, request)
        return text
      }),
    )
    if (told) this.#outbox.start()
    if (changed.length > 0) {
      if (changed.some(({id}) => !id.includes('.'))) this.#published = undefined
      this.#deliver()
      live.announce(this.ctx, this.#sql, changed.map(({id}) => id))
      if (changed.some(({type, id}) => type === 'system.release' || id.startsWith('_.releases.'))) this.#wakeForRelease()
    }
    const assets = changed.filter(({type}) => type === 'sanity.imageAsset' || type === 'sanity.fileAsset')
    return new Response(answer, {
      headers: {
        ...JSON_HEADERS,
        ...(changed.length > 0 && {'x-changed': `${changed.length} ${changed.slice(0, 10).map(({id}) => id).join(',')}`}),
        ...(assets.length > 0 && {'x-assets-changed': assets.slice(0, 1000).map(({id}) => id).join(',')}),
      },
    })
  }

  // --- Scheduled releases

  #wakeForRelease() {
    const next = nextRelease(this.#sql)
    if (next !== null) this.ctx.waitUntil(this.#wakeBy(next))
  }

  /** The object has one alarm: the earliest thing it has to do. */
  async #wakeBy(time: number) {
    const set = await this.ctx.storage.getAlarm()
    if (set === null || set > time) await this.ctx.storage.setAlarm(time)
  }

  /** Publishes the releases whose time has come; says when to try again if one could not be. */
  #publishDue(hooks: HookRule[], where: {project: string; dataset: string}): number | null {
    let retry: number | null = null
    for (const {release, rev} of dueReleases(this.#sql, Date.now())) {
      const by = {
        api: 'vX', identity: null, publicOnly: false, noAccess: false, ...where, author: 'system', hooks,
        returnIds: false, returnDocuments: false, autoGenerateArrayKeys: false, dryRun: false,
      }
      const line = {
        time: new Date().toISOString(), kind: 'change', dataset: where.dataset, status: 200, ms: 0,
        who: {type: 'system', name: 'Scheduled release'}, documents: [`_.releases.${release}`],
      } satisfies Line
      try {
        this.#commit({
          ...by, actions: true, transactionId: `sched:${release}:${rev}`,
          body: JSON.stringify({actions: [{actionType: 'sanity.action.release.publish', releaseId: release}]}),
        })
        record(this.env, this.ctx, where.project, line)
      } catch (error) {
        console.error(`publishing scheduled release ${release} failed`, error)
        if (!(error instanceof HttpError) || error.status >= 500) {
          retry = Date.now() + RETRY_MS
          continue
        }
        // It will not work next time either: the release says why, and waits
        // for somebody to schedule it again.
        const {error: detail} = error.body as {error?: {description?: string}}
        const message = detail?.description ?? 'The release could not be published'
        record(this.env, this.ctx, where.project, {...line, status: error.status, error: message})
        this.#commit({
          ...by, actions: false,
          body: JSON.stringify({mutations: [{patch: {id: `_.releases.${release}`, set: {error: {message}}}}]}),
        })
      }
    }
    return retry
  }

  #publishedVersion(): number {
    this.#published ??= Number(
      this.#sql.exec("SELECT seq FROM log_docs WHERE instr(doc_id, '.') = 0 ORDER BY seq DESC LIMIT 1").toArray()[0]?.seq ?? 0,
    )
    return this.#published
  }

  // --- Live updates

  /** Sends the last commit's changes to every listener they concern. */
  #deliver() {
    const groups = new Map<string, {spec: ListenerSpec; sockets: WebSocket[]}>()
    for (const socket of this.ctx.getWebSockets(LISTENER)) {
      const seat = socket.deserializeAttachment() as ListenerSeat | null
      if (!seat) continue
      if (seat.until !== null && seat.until < Date.now()) {
        socket.close(4001, 'Unauthorized')
        continue
      }
      const key = JSON.stringify(seat.spec)
      const group = groups.get(key)
      if (group) group.sockets.push(socket)
      else groups.set(key, {spec: seat.spec, sockets: [socket]})
    }
    const all = [...groups.values()]
    let events: ({id: string; data: string}[] | {error: unknown})[]
    try {
      const now = Date.now()
      events = JSON.parse(
        withEngine(this.#sql, (engine) => engine.deliver(JSON.stringify(all.map(({spec}) => ({...spec, now}))))),
      )
    } catch (error) {
      // The edit is saved. Listeners reconnect and catch up from the log.
      console.error('live updates failed', error)
      for (const {sockets} of all) for (const socket of sockets) socket.close(1011, 'Resynchronise')
      return
    }
    all.forEach(({sockets}, at) => {
      const mine = events[at]!
      const text = Array.isArray(mine)
        ? mine.map(({id, data}) => sse('mutation', data, id)).join('')
        : sse('channelError', JSON.stringify(mine.error))
      if (text) for (const socket of sockets) send(socket, text)
    })
  }

  #openSocket(path: string, request: Request): Response {
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket]
    if (path === '/listen') {
      const hash = request.headers.get('x-credential')
      this.ctx.acceptWebSocket(server, [LISTENER, credentialTag(hash)])
    } else if (path === '/live') {
      live.open(this.ctx, server, credentialTag(request.headers.get('x-credential')))
    } else if (path === '/presence') {
      const seat: PresenceSeat = {
        kind: 'presence', project: request.headers.get('x-project')!, user: null, hash: null, until: null,
        subscriptions: [], session: null,
      }
      presence.open(this.ctx, server, seat)
      this.ctx.waitUntil(this.#wakeBy(Date.now() + HEARTBEAT_MS))
    } else {
      throw boom(404, 'Not found')
    }
    return new Response(null, {status: 101, webSocket: client})
  }

  #startListening(socket: WebSocket, {spec, last, until}: ListenRequest) {
    const seat: ListenerSeat = {kind: 'listener', spec, until}
    const named = JSON.stringify({listenerName: crypto.randomUUID()})
    const withNow = JSON.stringify({...spec, now: Date.now()})
    try {
      // One synchronous step: no edit can fall between the catch-up and the
      // moment the socket starts receiving.
      const head = withEngine(this.#sql, (engine) => engine.listen(withNow))
      let text = sse('welcome', named, head)
      if (last !== null) {
        const missed = JSON.parse(withEngine(this.#sql, (engine) => engine.replay(withNow, last))) as
          | {id: string; data: string}[]
          | null
        text = missed
          ? sse('welcomeback', named) + missed.map(({id, data}) => sse('mutation', data, id)).join('')
          : sse('reset', named, head)
      }
      socket.serializeAttachment(seat)
      send(socket, text)
    } catch (error) {
      const body = error instanceof HttpError ? error.body : {error: {description: 'The listener could not start'}}
      if (!(error instanceof HttpError)) console.error('listen failed', error)
      const {error: detail} = body as {error?: {description?: string}}
      send(socket, sse('channelError', JSON.stringify({message: detail?.description ?? 'Listener failed', ...(body as object)})))
      socket.close(1000, 'Listener failed')
    }
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (!this.#usable) return socket.close(1012, 'Server is older than the dataset')
    if (typeof message !== 'string') return socket.close(1003, 'Text only')
    const seat = socket.deserializeAttachment() as Seat | null
    if (seat?.kind === 'presence') {
      return presence.message(this.ctx, socket, seat, message, (credential) =>
        identify(this.env, seat.project, credential),
      )
    }
    // Only the Worker talks on the other sockets, once.
    if (seat) return
    if (live.is(this.ctx, socket)) live.start(this.#sql, socket, JSON.parse(message) as LiveRequest)
    else this.#startListening(socket, JSON.parse(message) as ListenRequest)
  }

  webSocketClose(socket: WebSocket) {
    const seat = socket.deserializeAttachment() as Seat | null
    if (seat?.kind === 'presence') presence.left(this.ctx, seat)
  }

  webSocketError(socket: WebSocket) {
    this.webSocketClose(socket)
  }

  /** Which dataset this is, and its webhooks: nobody asked, so nobody said. */
  async #self(): Promise<{where: {project: string; dataset: string}; hooks: HookRule[]}> {
    const [known] = this.#sql.exec<{project: string; dataset: string}>('SELECT project, dataset FROM self').toArray()
    const row = await (known
      ? this.env.DB.prepare('SELECT * FROM datasets WHERE project_id = ? AND name = ?').bind(known.project, known.dataset)
      : this.env.DB.prepare('SELECT * FROM datasets WHERE object = ?').bind(this.ctx.id.name ?? '')
    ).first<DatasetRow>()
    if (!row) return {where: {project: '', dataset: ''}, hooks: []}
    return {where: {project: row.project_id, dataset: row.name}, hooks: await rulesFor(this.env, row.project_id, row)}
  }

  async alarm() {
    // Scheduled releases and webhooks wait for the update. An alarm that fails is given up after a few times.
    if (!this.#usable) return this.ctx.storage.setAlarm(Date.now() + LATER_MS)
    if (dueReleases(this.#sql, Date.now()).length > 0) {
      // Should this fail, the alarm comes back by itself.
      const {where, hooks} = await this.#self()
      const retry = this.#publishDue(hooks, where)
      if (retry !== null) await this.#wakeBy(retry)
    }
    const message = this.#outbox.next()
    if (message !== null) {
      if (message <= Date.now()) this.#outbox.start()
      else await this.#wakeBy(message)
    }
    if (presence.heartbeat(this.ctx)) await this.#wakeBy(Date.now() + HEARTBEAT_MS)
    const next = nextRelease(this.#sql)
    // One that is due was just tried, and waits for `retry`.
    if (next !== null && next > Date.now()) await this.#wakeBy(next)
  }
}

/** Sends, unless the socket is already gone; its close event follows. */
export function send(socket: WebSocket, text: string) {
  try {
    socket.send(text)
  } catch {
    // Closed in the meantime.
  }
}

function bytes(before: string, middle: Uint8Array, after: string): Response {
  const [a, b] = [encoder.encode(before), encoder.encode(after)]
  const out = new Uint8Array(a.length + middle.length + b.length)
  out.set(a)
  out.set(middle, a.length)
  out.set(b, a.length + middle.length)
  return new Response(out, {headers: JSON_HEADERS})
}
