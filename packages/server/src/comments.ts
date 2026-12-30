// /collaboration/comments: what editors write in the margin of a document.
// Each dataset has its comments in a store beside it, an object of their own,
// so they are never part of the content, its export or its history.
import {type Call, askDataset} from './call'
import {listenIn, queryIn, readBody} from './data'
import type {CommitRequest} from './dataset'
import type {DatasetRow, Identity} from './directory'
import {boom} from './errors'

type Json = Record<string, any>
type Block = {_type: string; _key?: string; children?: Json[]; [name: string]: unknown}
interface Point {_key: string; offset: number}
interface Anchor {type: 'portable-text'; start: Point; end: Point; fieldValue?: Block[]}

const SHORT_NAMES = [':-1:', ':+1:', ':eyes:', ':heart:', ':heavy_plus_sign:', ':rocket:']
/** They go around the commented text, in the text of its block. */
const [START, END] = ['\uF000', '\uF001']

/** The store with the comments of `dataset`. */
export const commentsOf = (dataset: DatasetRow): DatasetRow => ({
  ...dataset, object: `${dataset.object}:comments`, acl_mode: 'private',
})

/**
 * At an address of its own, such as cms.example.com, Studio knows the project
 * as "cms". What it is called in the comments must not depend on the address,
 * so it is changed on the way in and out.
 */
function otherName(call: Call): string | undefined {
  const label = call.url.hostname.split('.')[0]!
  return label !== call.project.id && call.query.get('resourceId')?.startsWith(`${label}.`) ? label : undefined
}

function meant(call: Call) {
  const name = otherName(call)
  const [from, to] = [`dataset:${name}.`, `dataset:${call.project.id}.`]
  return (params: Json): Json =>
    name ? Object.fromEntries(Object.entries(params).map(([key, value]) => [key, typeof value === 'string' && value.startsWith(from) ? to + value.slice(from.length) : value])) : params
}

const inItsName = (handler: (call: Call) => Promise<Response>) => async (call: Call): Promise<Response> => {
  const answer = await handler(call)
  const name = otherName(call)
  if (!name || !answer.body) return answer
  const [from, to] = [`"dataset:${call.project.id}.`, `"dataset:${name}.`]
  let rest = ''
  const renamed = new TransformStream<string, string>({
    // Up to the last line break: a name can be cut in two between parts.
    transform(part, controller) {
      rest += part
      const end = rest.lastIndexOf('\n') + 1
      if (end) controller.enqueue(rest.slice(0, end).replaceAll(from, to))
      rest = rest.slice(end)
    },
    flush: (controller) => controller.enqueue(rest.replaceAll(from, to)),
  })
  const out = new Response(answer.body.pipeThrough(new TextDecoderStream()).pipeThrough(renamed).pipeThrough(new TextEncoderStream()), answer)
  out.headers.delete('content-length')
  return out
}

/** The dataset a request names: `resourceType=dataset&resourceId=<project>.<dataset>`. */
async function storeOf(call: Call) {
  const id = call.query.get('resourceId') ?? ''
  if (call.query.get('resourceType') !== 'dataset') throw boom(400, 'resourceType must be "dataset"')
  const prefix = `${otherName(call) ?? call.project.id}.`
  if (!id.startsWith(prefix)) throw boom(400, `resourceId must be "${call.project.id}.<dataset>"`)
  const dataset = await call.dataset(id.slice(prefix.length))
  return {id: `${call.project.id}.${dataset.name}`, dataset, store: commentsOf(dataset)}
}

/** Everyone who works in the project may comment; a token needs a role that writes. */
async function writer(call: Call): Promise<Identity> {
  return call.need((await call.who())?.kind === 'token' ? 'editor' : 'viewer')
}

export const query = inItsName(async (call) => {
  await call.need('viewer')
  return queryIn(call, (await storeOf(call)).store, meant(call))
})

export const listen = inItsName(async (call) => {
  await call.need('viewer')
  return listenIn(call, (await storeOf(call)).store, meant(call))
})

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

async function bodyOf(call: Call): Promise<Json> {
  try {
    const body = JSON.parse(await readBody(call))
    if (isObject(body)) return body
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  throw boom(400, 'The request body is not a JSON object')
}

function messageOf(value: unknown): Block[] {
  const valid =
    Array.isArray(value) && value.length > 0 &&
    value.every((block) => isObject(block) && typeof block._type === 'string' && Array.isArray(block.children) && block.children.every((child) => isObject(child) && typeof child._type === 'string'))
  if (!valid) throw boom(400, 'message must be a list of Portable Text blocks')
  return value as Block[]
}

function text(value: unknown, name: string): string {
  if (typeof value === 'string' && value !== '') return value
  throw boom(400, `${name} must be a text`)
}
const optional = (value: unknown, name: string) => (value === undefined || value === null ? undefined : text(value, name))

/** One document of `dataset`, with drafts and versions told apart. */
async function ask(call: Call, dataset: DatasetRow, groq: string, params: Json): Promise<any> {
  const answer = await call.ask(dataset, '/query', {
    ...(await call.reader(dataset)), api: 'v2025-02-19', query: groq, params, returnQuery: false, perspective: 'raw',
  })
  if (!answer.ok) throw boom(400, 'This cannot be read')
  return ((await answer.json()) as {result: unknown}).result
}

async function comment(call: Call, store: DatasetRow, id: string): Promise<Json> {
  const found = await ask(call, store, '*[_type == "sanity.comment" && _id == $id][0]', {id})
  if (found) return found
  throw boom(404, `Comment "${id}" not found`)
}

/** Writes `mutations` and answers as `/data/mutate` does, with the comments. */
async function write(call: Call, store: DatasetRow, who: Identity, mutations: unknown[]): Promise<Response> {
  const request: CommitRequest = {
    ...(await call.reader(store)),
    body: JSON.stringify({mutations}),
    actions: false,
    author: who.id,
    transactionId: call.query.get('transactionId') ?? undefined,
    returnIds: true,
    returnDocuments: true,
    autoGenerateArrayKeys: true,
    dryRun: false,
  }
  return askDataset(call.env, store, '/commit', request)
}

// --- Commented text

const textOf = (block: Block) => (block.children ?? []).map((child) => (child._type === 'span' ? String(child.text ?? '') : '')).join('')

/** The part of `block` from `from` to `to`, counted in its plain text. */
function cut(block: Block, from: number, to: number): Block {
  let at = 0
  const children: Json[] = []
  for (const child of block.children ?? []) {
    const length = child._type === 'span' ? String(child.text ?? '').length : 0
    const [start, end] = [Math.max(from - at, 0), Math.min(to - at, length)]
    if (length === 0 ? at > from && at < to : start < end) {
      children.push(length === 0 ? child : {...child, text: child.text.slice(start, end)})
    }
    at += length
  }
  return {...block, children}
}

/** A copy whose references no longer hold on to what they point at. */
function weaken(value: unknown): any {
  if (Array.isArray(value)) return value.map(weaken)
  if (!isObject(value)) return value
  const copy = Object.fromEntries(Object.entries(value).map(([name, one]) => [name, weaken(one)]))
  return typeof copy._ref === 'string' ? {...copy, _weak: true} : copy
}

const isPoint = (value: unknown): value is Point =>
  isObject(value) && typeof value._key === 'string' && Number.isInteger(value.offset) && value.offset >= 0

const PATH = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*|\[\d+\]|\[_key\s*==\s*"[^"\\]*"\])*$/

/** What `anchor` covers: the text of each block with marks in it, and a copy. */
async function resolve(call: Call, dataset: DatasetRow, id: string, path: string, anchor: unknown) {
  if (!isObject(anchor) || anchor.type !== 'portable-text' || !isPoint(anchor.start) || !isPoint(anchor.end)) {
    throw boom(400, 'anchor needs the type "portable-text", a start and an end')
  }
  const {start, end, fieldValue} = anchor as Anchor
  let blocks: unknown = fieldValue
  if (blocks === undefined) {
    if (!PATH.test(path)) throw boom(400, 'path is not valid')
    blocks = (await ask(call, dataset, `*[_id == $id][0]{"value": ${path}}`, {id}))?.value
  }
  const all = Array.isArray(blocks) ? (blocks as Block[]).filter(isObject) : []
  const [first, last] = [all.findIndex(({_key}) => _key === start._key), all.findIndex(({_key}) => _key === end._key)]
  if (first < 0 || last < first || (first === last && end.offset <= start.offset)) {
    throw boom(400, 'anchor does not match the text of the field')
  }
  const covered = all.slice(first, last + 1).map((block, index, {length}) => {
    const whole = textOf(block)
    const from = index === 0 ? Math.min(start.offset, whole.length) : 0
    const to = index === length - 1 ? Math.min(end.offset, whole.length) : whole.length
    return {block, whole, from, to}
  })
  return {
    selection: {
      type: 'text',
      value: covered.map(({block, whole, from, to}) => ({
        _key: block._key, text: `${whole.slice(0, from)}${START}${whole.slice(from, to)}${END}${whole.slice(to)}`,
      })),
    },
    snapshot: covered.map(({block, from, to}) => weaken(cut(block, from, to))),
  }
}

// --- Writing

const published = (id: string) => id.replace(/^(drafts\.|versions\.[^.]+\.)/, '')

export const create = inItsName(async (call) => {
  const who = await writer(call)
  const {id: resource, dataset, store} = await storeOf(call)
  const body = await bodyOf(call)
  const id = body._id === undefined ? crypto.randomUUID() : text(body._id, '_id')
  if (!/^[\w-]{1,128}$/.test(id)) throw boom(400, '_id is not valid')
  if (body.context !== undefined && !isObject(body.context)) throw boom(400, 'context must be an object')
  if (Boolean(body.target) === Boolean(body.parentCommentId)) throw boom(400, 'A comment needs a target or a parentCommentId, and not both')
  const base = {
    _id: id, _type: 'sanity.comment', _system: {createdBy: who.id},
    message: messageOf(body.message), reactions: [], ...(body.context && {context: body.context}),
  }

  if (body.parentCommentId) {
    const parent = await comment(call, store, text(body.parentCommentId, 'parentCommentId'))
    if (parent.parentCommentId) throw boom(400, 'A reply cannot be replied to')
    const {target, status, threadId} = parent
    return write(call, store, who, [{create: {...base, target, status, threadId, parentCommentId: parent._id}}])
  }

  const {target} = body
  if (!isObject(target)) throw boom(400, 'target must be an object')
  const documentId = text(target.documentId, 'target.documentId')
  const path = optional(target.path, 'target.path')
  if (target.anchor && !path) throw boom(400, 'target.anchor needs a path')
  const marked = target.anchor && (await resolve(call, dataset, documentId, path!, target.anchor))
  const revision = optional(target.documentRevisionId, 'target.documentRevisionId')
  return write(call, store, who, [
    {
      create: {
        ...base,
        status: 'open',
        threadId: optional(body.threadId, 'threadId') ?? crypto.randomUUID(),
        ...(marked && {contentSnapshot: marked.snapshot}),
        target: {
          document: {_type: 'globalDocumentReference', _ref: `dataset:${resource}:${published(documentId)}`, _weak: true},
          documentType: text(target.documentType, 'target.documentType'),
          sourceDocumentId: documentId,
          ...(revision && {documentRevisionId: revision}),
          ...(path && {path: {field: path, ...(marked && {selection: marked.selection})}}),
        },
      },
    },
  ])
})

export const update = inItsName(async (call) => {
  const who = await writer(call)
  const {dataset, store} = await storeOf(call)
  const body = await bodyOf(call)
  const found = await comment(call, store, call.params.id!)
  const set: Json = {}
  const unset: string[] = []
  if (body.message !== undefined) {
    if (found._system?.createdBy !== who.id) throw boom(403, 'Only its author can change a comment')
    set.message = messageOf(body.message)
    set.lastEditedAt = new Date().toISOString()
  }
  if (body.anchor === null) unset.push('target.path.selection')
  else if (body.anchor !== undefined) {
    const field = found.target?.path?.field
    if (!field) throw boom(400, 'This comment is not about a field')
    set['target.path.selection'] = (await resolve(call, dataset, found.target.sourceDocumentId, field, body.anchor)).selection
  }
  const mutations: unknown[] = []
  // Always one for the comment itself, which the caller gets back.
  mutations.push({patch: {id: found._id, set, ...(unset.length > 0 && {unset})}})
  if (body.status !== undefined) {
    if (body.status !== 'open' && body.status !== 'resolved') throw boom(400, 'status is "open" or "resolved"')
    // A thread is open or resolved as a whole.
    const params = {root: found.parentCommentId ?? found._id}
    mutations.push({patch: {query: '*[_type == "sanity.comment" && (_id == $root || parentCommentId == $root)]', params, set: {status: body.status}}})
  }
  return write(call, store, who, mutations)
})

export const remove = inItsName(async (call) => {
  const who = await writer(call)
  const {store} = await storeOf(call)
  const found = await comment(call, store, call.params.id!)
  if (found._system?.createdBy !== who.id && who.role !== 'administrator') throw boom(403, 'Only its author or an administrator can delete a comment')
  return write(call, store, who, [
    {delete: {query: '*[_type == "sanity.comment" && (_id == $id || parentCommentId == $id)]', params: {id: found._id}}},
  ])
})

const react = (added: boolean) => async (call: Call): Promise<Response> => {
  const who = await writer(call)
  const {store} = await storeOf(call)
  const shortName = added ? (await bodyOf(call)).shortName : call.params.name
  if (!SHORT_NAMES.includes(shortName)) throw boom(400, `shortName is one of ${SHORT_NAMES.join(' ')}`)
  const {_id: id} = await comment(call, store, call.params.id!)
  const _key = `${who.id}-${shortName}`
  const patch = {
    id, setIfMissing: {reactions: []}, unset: [`reactions[_key=="${_key}"]`],
    ...(added && {insert: {after: 'reactions[-1]', items: [{_key, shortName, userId: who.id, addedAt: new Date().toISOString()}]}}),
  }
  return write(call, store, who, [{patch}])
}

export const addReaction = inItsName(react(true))
export const removeReaction = inItsName(react(false))
