// Webhooks: making and changing them, and their logs. The addresses and
// answers are those of Sanity's webhook API, so its tools and habits carry
// over. What a change sends is decided in the engine (engine/src/hooks.rs);
// sending happens in the dataset's object (outbox.ts).
import {type Call, askDataset} from './call'
import {shortId} from './auth/crypto'
import {PRIVATE} from './auth/pages'
import {type DatasetRow, listDatasets} from './directory'
import type {Env} from './env'
import {boom} from './errors'
import type {Attempt, LogRequest, Message} from './outbox'

export const OPERATIONS = ['create', 'update', 'delete'] as const
const METHODS = ['POST', 'PUT', 'PATCH', 'DELETE', 'GET']
/** What Sanity takes when a webhook names no API version. */
const DEFAULT_API = 'v2021-03-25'
const MOST = 100

export interface HookRow {
  id: string
  project_id: string
  name: string
  description: string | null
  dataset: string
  url: string
  method: string
  api_version: string
  rule: string
  include_drafts: number
  include_all_versions: number
  headers: string
  secret: string | null
  disabled: number
  created_at: string
  created_by: string
  updated_at: string
}

/** What the engine needs to know of a webhook. */
export interface HookRule {
  id: string
  api: string
  on: string[]
  filter?: string
  projection?: string
  includeDrafts: boolean
  includeAllVersions: boolean
}

/** The webhooks a change in this dataset may concern. Never from a cache. */
export async function rulesFor(env: Env, project: string, dataset: Pick<DatasetRow, 'name' | 'addon_for'>): Promise<HookRule[]> {
  // The tasks of a dataset are the server's own business.
  if (dataset.addon_for) return []
  const {results} = await env.DB.prepare(
    `SELECT id, api_version, rule, include_drafts, include_all_versions FROM hooks
     WHERE project_id = ? AND dataset IN ('*', ?) AND disabled = 0 ORDER BY created_at, id`,
  )
    .bind(project, dataset.name)
    .all<HookRow>()
  return results.map((row) => ({
    ...(JSON.parse(row.rule) as {on: string[]; filter?: string; projection?: string}),
    id: row.id, api: row.api_version, includeDrafts: row.include_drafts === 1, includeAllVersions: row.include_all_versions === 1,
  }))
}

// --- Checking what was sent

type Sent = Record<string, any>

async function body(call: Call): Promise<Sent> {
  const value = await call.request.json().catch(() => undefined)
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Sent
  throw boom(400, 'The request body is not a JSON object')
}

const text = (sent: Sent, name: string, most: number): string | null => {
  const value = sent[name]
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || value.length > most) throw boom(400, `\`${name}\` is a text of at most ${most} characters`)
  return value
}

const flag = (sent: Sent, name: string): boolean => {
  const value = sent[name] ?? false
  if (typeof value !== 'boolean') throw boom(400, `\`${name}\` is true or false`)
  return value
}

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|localdomain)$/
const PRIVATE_V4 = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./

/** Cloudflare cannot reach a private network anyway; this says so at once. */
export function checkUrl(url: string | null, onThisComputer: boolean): string {
  let parsed: URL
  try {
    parsed = new URL(url ?? '')
  } catch {
    throw boom(400, '`url` is a whole address, such as https://example.com/api/revalidate')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw boom(400, '`url` starts with https:// or http://')
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (!onThisComputer && (PRIVATE_NAME.test(host) || PRIVATE_V4.test(host) || host.startsWith('['))) {
    throw boom(400, `Hostname not allowed: ${host}. It has to be reachable from the internet`)
  }
  return url!
}

const RESERVED = /^(host|content-length|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade|expect)$/

function checkHeaders(headers: unknown): Record<string, string> {
  if (headers === undefined || headers === null) return {}
  if (typeof headers !== 'object' || Array.isArray(headers)) throw boom(400, '`headers` is an object with a text for each header')
  let size = 0
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9-]+$/.test(name)) throw boom(400, `The header name "${name}" may only have letters, digits and dashes`)
    if (RESERVED.test(name.toLowerCase())) throw boom(400, `The header "${name}" cannot be set`)
    if (typeof value !== 'string' || !/^[\x20-\x7e\t]*$/.test(value)) throw boom(400, `The header "${name}" needs a plain text without line breaks`)
    size += name.length + value.length
  }
  if (size > 2048) throw boom(400, 'All headers together may have 2 kB')
  return headers as Record<string, string>
}

/** The settings of a webhook, all of them, or the reason they cannot be. */
async function checked(call: Call, sent: Sent) {
  if (sent.type !== undefined && sent.type !== 'document') throw boom(400, 'Only webhooks of the type "document" can be made. The older transaction webhooks are not supported')
  const name = text(sent, 'name', 200)?.trim()
  if (!name) throw boom(400, '`name` is needed')
  const dataset = text(sent, 'dataset', 64)
  if (!dataset || !/^(\*|[a-z0-9][-_a-z0-9]*)$/.test(dataset)) throw boom(400, '`dataset` is the name of a dataset, or * for all')
  const method = text(sent, 'httpMethod', 10) ?? 'POST'
  if (!METHODS.includes(method)) throw boom(400, `\`httpMethod\` is one of ${METHODS.join(', ')}`)
  const api = (text(sent, 'apiVersion', 20) ?? DEFAULT_API).replace(/^(?=\d)/, 'v')
  if (!/^v(1|X|\d{4}-\d{2}-\d{2})$/.test(api)) throw boom(400, '`apiVersion` looks like v2025-02-19')
  const rule = sent.rule as Sent | undefined
  const on = rule?.on as string[] | undefined
  if (!Array.isArray(on) || on.length === 0 || !on.every((one) => (OPERATIONS as readonly string[]).includes(one))) {
    throw boom(400, '`rule.on` is a list with "create", "update" or "delete"')
  }
  const [filter, projection] = [text(rule!, 'filter', 20_000), text(rule!, 'projection', 20_000)]
  const settings = {
    name,
    description: text(sent, 'description', 2_000),
    dataset,
    url: checkUrl(text(sent, 'url', 2_000), call.url.hostname.endsWith('.localhost')),
    method,
    api_version: api,
    rule: {on: [...new Set(on)], ...(filter !== null && {filter}), ...(projection !== null && {projection})},
    include_drafts: flag(sent, 'includeDrafts'),
    include_all_versions: flag(sent, 'includeAllVersions'),
    headers: checkHeaders(sent.headers),
    secret: text(sent, 'secret', 1_000) || null,
    disabled: flag(sent, 'isDisabledByUser'),
  }
  // Any dataset can read the rule and say whether it makes sense.
  const [any] = await listDatasets(call.env, call.project.id)
  if (any) {
    const answer = await call.ask(any, '/hooks/check', {id: '', api, ...settings.rule, project: call.project.id, dataset: any.name})
    if (!answer.ok) {
      const {error} = (await answer.json()) as {error?: {description?: string}}
      throw boom(answer.status, `The filter or projection is not right: ${error?.description ?? 'unknown'}`)
    }
  }
  return settings
}

// --- Answers

const view = (row: HookRow, secret: string | null = null) => ({
  type: 'document',
  id: row.id,
  projectId: row.project_id,
  name: row.name,
  description: row.description,
  dataset: row.dataset,
  url: row.url,
  httpMethod: row.method,
  apiVersion: row.api_version,
  rule: JSON.parse(row.rule) as unknown,
  includeDrafts: row.include_drafts === 1,
  includeAllVersions: row.include_all_versions === 1,
  headers: JSON.parse(row.headers) as unknown,
  secret,
  hasSecret: row.secret !== null,
  isDisabled: row.disabled === 1,
  isDisabledByUser: row.disabled === 1,
  createdAt: row.created_at,
  createdByUserId: row.created_by,
  updatedAt: row.updated_at,
  deletedAt: null,
})

const answer = (value: unknown, status = 200) => Response.json(value, {status, headers: PRIVATE})

async function find(call: Call): Promise<HookRow> {
  const row = await call.env.DB.prepare('SELECT * FROM hooks WHERE id = ? AND project_id = ?').bind(call.params.id, call.project.id).first<HookRow>()
  if (!row) throw boom(404, 'Hook not found')
  return row
}

export async function list(call: Call): Promise<Response> {
  await call.need('administrator')
  const {results} = await call.env.DB.prepare('SELECT * FROM hooks WHERE project_id = ? ORDER BY created_at, id').bind(call.project.id).all<HookRow>()
  return answer(results.map((row) => view(row)))
}

export async function read(call: Call): Promise<Response> {
  await call.need('administrator')
  return answer(view(await find(call)))
}

const taken = (name: string) => boom(409, `There is a webhook named "${name}" already`)
const isTaken = (error: unknown) => /UNIQUE constraint/.test(String(error))

export async function create(call: Call): Promise<Response> {
  const who = await call.need('administrator')
  const made = await checked(call, await body(call))
  const now = new Date().toISOString()
  const id = shortId('', 16)
  const added = await call.env.DB.prepare(
    `INSERT INTO hooks (id, project_id, name, description, dataset, url, method, api_version, rule, include_drafts,
       include_all_versions, headers, secret, disabled, created_at, created_by, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?15
     WHERE (SELECT COUNT(*) FROM hooks WHERE project_id = ?2) < ${MOST}`,
  )
    .bind(
      id, call.project.id, made.name, made.description, made.dataset, made.url, made.method, made.api_version, JSON.stringify(made.rule),
      Number(made.include_drafts), Number(made.include_all_versions), JSON.stringify(made.headers), made.secret, Number(made.disabled), now, who.id,
    )
    .run()
    .catch((error: unknown) => {
      throw isTaken(error) ? taken(made.name) : error
    })
  if (added.meta.changes === 0) throw boom(400, `A project has at most ${MOST} webhooks`)
  call.params.id = id
  return answer(view(await find(call), made.secret), 201)
}

const FIELDS = ['name', 'description', 'dataset', 'url', 'httpMethod', 'apiVersion', 'rule', 'includeDrafts', 'includeAllVersions', 'headers', 'secret', 'isDisabledByUser']

export async function update(call: Call): Promise<Response> {
  await call.need('administrator')
  const row = await find(call)
  const sent = await body(call)
  const changes = Object.fromEntries(FIELDS.filter((name) => sent[name] !== undefined).map((name) => [name, sent[name]]))
  const made = await checked(call, {...view(row, row.secret), ...changes})
  await call.env.DB.prepare(
    `UPDATE hooks SET name = ?3, description = ?4, dataset = ?5, url = ?6, method = ?7, api_version = ?8, rule = ?9, include_drafts = ?10,
       include_all_versions = ?11, headers = ?12, secret = ?13, disabled = ?14, updated_at = ?15 WHERE id = ?1 AND project_id = ?2`,
  )
    .bind(
      row.id, call.project.id, made.name, made.description, made.dataset, made.url, made.method, made.api_version, JSON.stringify(made.rule),
      Number(made.include_drafts), Number(made.include_all_versions), JSON.stringify(made.headers), made.secret, Number(made.disabled), new Date().toISOString(),
    )
    .run()
    .catch((error: unknown) => {
      throw isTaken(error) ? taken(made.name) : error
    })
  if (made.disabled && !row.disabled) await cancel(call, row)
  return answer(view(await find(call)))
}

export async function remove(call: Call): Promise<Response> {
  await call.need('administrator')
  const row = await find(call)
  await call.env.DB.prepare('DELETE FROM hooks WHERE id = ? AND project_id = ?').bind(row.id, call.project.id).run()
  await cancel(call, row)
  return answer({id: row.id, deleted: 1})
}

/** The datasets whose log may mention it. */
const datasetsOf = async (call: Call) => (await listDatasets(call.env, call.project.id, true)).filter((one) => !one.addon_for)

/** What waits is not sent any more. */
async function cancel(call: Call, row: HookRow) {
  await Promise.all((await datasetsOf(call)).map((one) => askDataset(call.env, one, '/hooks/cancel', {hook: row.id})))
}

// --- The logs

const count = (call: Call, name: string, fallback: number, most: number): number => {
  const value = Number(call.query.get(name) ?? fallback)
  if (!Number.isInteger(value) || value < 0) throw boom(400, `\`${name}\` is a number`)
  return Math.min(value, most)
}

/** Newest first, from every dataset. */
async function logOf<T extends {createdAt: string}>(call: Call, request: Omit<LogRequest, 'limit'>): Promise<T[]> {
  const [limit, offset] = [count(call, 'limit', 25, 200), count(call, 'offset', 0, 10_000)]
  const parts = await Promise.all(
    (await datasetsOf(call)).map(async (one) => (await askDataset(call.env, one, '/hooks/log', {...request, limit: limit + offset})).json() as Promise<T[]>),
  )
  return parts.flat().sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)).slice(offset, offset + limit)
}

export async function messages(call: Call): Promise<Response> {
  await call.need('administrator')
  const {id} = await find(call)
  const found = await logOf<Message>(call, {kind: 'messages', hook: id})
  return answer(found.map((one) => ({...one, projectId: call.project.id})))
}

export async function attempts(call: Call): Promise<Response> {
  await call.need('administrator')
  const {id} = await find(call)
  const state = call.query.get('state')
  if (state !== null && state !== 'success' && state !== 'failure') throw boom(400, '`state` is "success" or "failure"')
  const found = await logOf<Attempt>(call, {kind: 'attempts', hook: id, message: call.params.message, state: state ?? undefined})
  return answer(found.map((one) => ({...one, projectId: call.project.id})))
}

export async function attempt(call: Call): Promise<Response> {
  await call.need('administrator')
  const [found] = await logOf<Attempt>(call, {kind: 'attempts', attempt: call.params.attempt})
  if (!found) throw boom(404, 'Attempt not found')
  return answer({...found, projectId: call.project.id})
}
