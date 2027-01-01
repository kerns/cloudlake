// The log: one line for each request, and one for each webhook that was sent.
//
// A line is written after the answer has gone out, together with the others of
// the last two seconds, so nobody waits for it and a busy site does not pay
// for a write per visitor. It never holds a key, a password or a visitor's
// network address, and is forgotten after a week. Anybody can put text in it,
// by asking for something: it is made harmless when it is written.
import {Buffer} from 'node:buffer'
import {DurableObject} from 'cloudflare:workers'
import type {Call} from './call'
import {PRIVATE} from './auth/pages'
import {OWN_KEY} from './directory'
import type {Env} from './env'
import {boom} from './errors'
import {logStub} from './region'

export const KINDS = ['read', 'change', 'file', 'live', 'signin', 'webhook', 'other'] as const
export type Kind = (typeof KINDS)[number]

export interface Line {
  /** When it began. */
  time: string
  kind: Kind
  method?: string
  path?: string
  dataset?: string
  /** The answer; `null` when a webhook got none. */
  status: number | null
  ms: number
  /** From Cloudflare's cache, without asking the dataset. */
  cached?: boolean
  /** The browser was not allowed to use the answer: its website is not on the list. */
  blocked?: boolean
  error?: string
  who?: {type: 'user' | 'token' | 'system'; id?: string; name: string}
  /** The website a browser was on. */
  from?: string
  /** What asked, when it was not a browser. */
  program?: string
  /** Sanity's request tag, which a website gives its queries to tell them apart. */
  tag?: string
  query?: string
  params?: Record<string, unknown> | string
  perspective?: string
  /** The documents that changed: the first few, and how many. */
  documents?: string[]
  changed?: number
  webhook?: {id: string; name: string; host: string}
}

const HOLD_MS = 2_000
/** After this a write has failed, or nobody is left to hear of it. */
const GIVE_UP_MS = 10_000
/** What is written at once. A row may have 2 MB, and a letter takes up to 3 bytes. */
const BATCH_LINES = 100
const BATCH_CHARS = 300_000
/** When the log cannot keep up, lines are worth less than the server's memory. */
const MOST_CHARS = 5_000_000
const KEEP_MS = 7 * 86_400_000
const KEEP_BYTES = 500_000_000
const TRIM_MS = 6 * 3_600_000
/** The most text looked through for one answer. */
const SCAN_CHARS = 10_000_000

const MOST_QUERY = 4_000
const MOST_PARAMS = 2_000

// --- Writing

export interface Batch {
  /** The lines as JSON, `[…]`. */
  text: string
  failed: boolean
  slowest: number
  tally: Tally
}

/** What the overview needs of a batch, so that it never has to read the lines. */
interface Tally {
  /** Requests: webhooks are the server's own. */
  count: number
  failed: number
  cached: number
  /** How many took how long, by step. Those that stay open say nothing about speed. */
  took: Record<number, number>
}
const noTally = (): Tally => ({count: 0, failed: 0, cached: 0, took: {}})
/** Adds `more` to `to`. */
function sum(to: Tally, more: Tally) {
  to.count += more.count
  to.failed += more.failed
  to.cached += more.cached
  for (const [step, times] of Object.entries(more.took)) to.took[Number(step)] = (to.took[Number(step)] ?? 0) + times
  return to
}
const HOUR_MS = 3_600_000
/** Adds a batch to the hour it was written in. */
function count(day: Map<number, Tally>, at: number, tally: Tally) {
  const hour = Math.floor(at / HOUR_MS)
  day.set(hour, sum(day.get(hour) ?? noTally(), tally))
}
/** Eight steps for each doubling: right to within 5 percent, whatever the size. */
const stepOf = (ms: number) => Math.round(Math.log2(Math.max(ms, 1)) * 8)
const msOf = (step: number) => Math.round(2 ** (step / 8))

interface Waiting {
  /** Each as JSON: that is a copy, so a line does not hold on to the whole request it is about. */
  lines: string[]
  chars: number
  failed: boolean
  slowest: number
  tally: Tally
  /** Until when a request has promised to send them. It may be cut off and never do it. */
  promised: number
}
const none = (): Waiting => ({lines: [], chars: 0, failed: false, slowest: 0, tally: noTally(), promised: 0})
const waiting = new Map<string, Waiting>()
/** Everything on its way or waiting, of all projects. */
let held = 0
/** When it last changed. A request that is cut off never says that its lines are gone. */
let moved = 0

export function record(env: Env, ctx: Pick<ExecutionContext, 'waitUntil'>, project: string, line: Line) {
  const text = JSON.stringify(scrubbed(line))
  if (held + text.length > MOST_CHARS) {
    if (Date.now() - moved < 3 * GIVE_UP_MS) return
    // Nothing came or went for so long: what was on its way is lost, and what waits here can go.
    held = [...waiting.values()].reduce((sum, {chars}) => sum + chars, 0)
    moved = Date.now()
  }
  let mine = waiting.get(project)
  if (!mine) waiting.set(project, (mine = none()))
  if (mine.chars + text.length > BATCH_CHARS) ctx.waitUntil(send(env, project, mine))
  mine.lines.push(text)
  mine.chars += text.length
  held += text.length
  moved = Date.now()
  mine.failed ||= isFailure(line)
  mine.slowest = Math.max(mine.slowest, line.ms)
  if (line.kind !== 'webhook') {
    const {tally} = mine
    tally.count++
    if (isFailure(line)) tally.failed++
    if (line.cached) tally.cached++
    if (line.kind !== 'live') tally.took[stepOf(line.ms)] = (tally.took[stepOf(line.ms)] ?? 0) + 1
  }
  const now = Date.now()
  if (mine.lines.length >= BATCH_LINES) ctx.waitUntil(send(env, project, mine))
  else if (mine.promised < now) {
    mine.promised = now + 2 * HOLD_MS
    ctx.waitUntil(new Promise((done) => setTimeout(done, HOLD_MS)).then(() => {
      mine.promised = 0
      return send(env, project, mine)
    }))
  }
}

/** What waits now goes; it is taken before anything else can happen. */
async function send(env: Env, project: string, mine: Waiting) {
  const {lines, chars, failed, slowest, tally, promised} = mine
  if (lines.length === 0) return
  Object.assign(mine, none(), {promised})
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      logStub(env, project).append({text: `[${lines.join(',')}]`, failed, slowest, tally}),
      new Promise((_, fail) => (timer = setTimeout(() => fail(new Error('The log does not answer')), GIVE_UP_MS))),
    ])
  } catch (error) {
    console.error(`${lines.length} lines of the log were lost`, error)
  } finally {
    clearTimeout(timer)
    held = Math.max(0, held - chars)
    moved = Date.now()
  }
}

/** The server's own keys, and Sanity's, wherever they are. */
const KEY = new RegExp(`${OWN_KEY.source}|sk[A-Za-z0-9]{60,}`, 'g')
const SECRET_NAME = /secret|token|passw|credential|api_?key|authorization/i
/** What could steer a terminal, or make text look like something else. Line breaks and tabs stay. */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g
const EMAIL = /[^\s"'<>@]+@[^\s"'<>@]+/g

function clean(text: string, most: number): string {
  // Cut first: it can be megabytes. A key at the edge is cut with it.
  const start = text.slice(0, most + 300).replace(KEY, (key) => `${key.slice(0, 4)}…`).replace(CONTROL, '\ufffd')
  return start.length > most ? `${start.slice(0, most)}…` : start
}
const line1 = (text: string | undefined, most: number) => text && clean(text, most).replace(/\s+/g, ' ')

function cleanParams(params: Line['params']): Line['params'] {
  if (!params || typeof params === 'string') return params && clean(params, MOST_PARAMS)
  if (Object.keys(params).length === 0) return undefined
  try {
    const text = JSON.stringify(params, (name, value: unknown) => (SECRET_NAME.test(name) ? '(hidden)' : typeof value === 'string' ? clean(value, MOST_PARAMS) : value)).replace(KEY, (key) => `${key.slice(0, 4)}…`)
    return text.length > MOST_PARAMS ? clean(text, MOST_PARAMS) : (JSON.parse(text) as Record<string, unknown>)
  } catch {
    return '(not readable)'
  }
}

/** Without anything that opens a door. */
function scrubbed(line: Line): Line {
  return {
    ...line, params: cleanParams(line.params), query: line.query && clean(line.query, MOST_QUERY),
    path: line1(line.path, 500), error: line1(line.error?.slice(0, 1_000).replace(EMAIL, '…@…'), 500), from: line1(line.from, 200), program: line1(line.program, 60),
    tag: line1(line.tag, 100), dataset: line1(line.dataset, 64), perspective: line1(line.perspective, 200),
  }
}

export function kindOf(method: string, path: string): Kind {
  if (/^\/(images|files|assets)\//.test(path)) return 'file'
  if (/^\/auth\/(login|logout)$/.test(path) && method === 'POST') return 'signin'
  if (/^\/(data\/(listen|live)|socket|collaboration\/comments\/listen)(\/|$)|\/live\/events$/.test(path)) return 'live'
  if (/^\/data\/(mutate|actions)\//.test(path)) return 'change'
  if (/^\/data\/|^\/projects\/[^/]+\/datasets\/[^/]+\/query$/.test(path)) return 'read'
  if (path.startsWith('/collaboration/')) return method === 'GET' || path.endsWith('/query') ? 'read' : 'change'
  return 'other'
}

/** The website a request came from, without the page: that may say too much. */
function websiteOf(request: Request, own: string): string | undefined {
  for (const name of ['origin', 'referer']) {
    try {
      const {origin} = new URL(request.headers.get(name) ?? '')
      if (origin !== 'null') return origin === own ? undefined : origin
    } catch {
      // Not there, or not an address.
    }
  }
}

/** `node`, `curl/8.7.1`, `Googlebot/2.1`; nothing for a browser. */
function programOf(agent: string | null): string | undefined {
  if (!agent) return undefined
  if (!agent.startsWith('Mozilla/')) return agent.split(/[\s(;]/)[0]
  return /compatible; ([^;)]+)/.exec(agent)?.[1]
}

/** What an address of a picture may say about it. Anything else could be a key. */
const PICTURE = new Set('w h max-w max-h min-w min-h fit crop rect fp-x fp-y auto fm q dpr or flip blur sharp sharpen invert sat bg pad border frame dl'.split(' '))

function pictureAt(url: URL): string {
  const search = new URLSearchParams([...url.searchParams].filter(([name]) => PICTURE.has(name)))
  return url.pathname + (search.size ? `?${search}` : '')
}

const SEARCH_KINDS = new Set<Kind>(['read', 'live'])

/** What a request can say about itself, before anybody looked at it. */
export function begun(request: Request, url: URL, path: string): Line {
  const kind = kindOf(request.method, path)
  const {searchParams: search} = url
  const line: Line = {
    time: new Date().toISOString(), kind, method: request.method,
    path: kind === 'file' ? pictureAt(url) : url.pathname,
    status: 0, ms: 0,
    from: websiteOf(request, url.origin), program: programOf(request.headers.get('user-agent')), tag: search.get('tag') ?? undefined,
  }
  if (SEARCH_KINDS.has(kind)) {
    line.query = search.get('query') ?? undefined
    line.perspective = search.get('perspective') ?? undefined
    line.params = Object.fromEntries([...search].filter(([name]) => name.startsWith('$')).map(([name, value]) => [name.slice(1), parsed(value)]))
  }
  return line
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

interface Refusal { type?: string; description?: unknown; id?: unknown; items?: {error?: Refusal}[] }

/** Why it was refused, out of the answer. */
export function reasonIn(text: string, kind: Kind): string | undefined {
  const body = parsed(text) as {message?: unknown; error?: Refusal | string} | null
  if (!body || typeof body !== 'object') return undefined
  const error = typeof body.error === 'object' ? body.error : undefined
  const found = body.message ?? error?.description ?? body.error
  if (typeof found !== 'string') return undefined
  if (kind !== 'change') return found
  // The server quotes what it was sent, and that is content. Its own words come first.
  const items = (Array.isArray(error?.items) ? error.items : []).slice(0, 5).map(({error: one}) => [one?.type, one?.id].filter((part) => typeof part === 'string').join(' '))
  // Cut first: looking for quotes in a long text without any takes very long.
  return [found.slice(0, 1_000).replace(/"(?:[^"\\]|\\.)*"/g, '…').split(/: |"/)[0], ...new Set(items)].filter(Boolean).join(', ')
}

/** Somebody looking at the dashboard, or at the log itself, is not news, and "Signed in" says all about a sign-in. Whoever is refused is. */
export function dull(line: Line, request: Request, path: string): boolean {
  // Robots try addresses such as /wp-login.php on every server. Whoever uses this one asks for /v1/….
  if (line.kind === 'other' && line.status === 404 && !/^\/v[\dX]/.test(new URL(request.url).pathname) && !request.headers.has('authorization') && !request.headers.has('origin')) return true
  if (isFailure(line)) return false
  // Browsers ask before they ask.
  if (request.method === 'OPTIONS') return true
  if (request.method !== 'GET') return false
  if (/^\/(projects\/[^/]+\/log(\/summary)?|auth\/(login|fetch))$/.test(path)) return true
  // Only the dashboard is on the server's own address; it also counts documents.
  return (line.kind === 'other' || line.kind === 'read') && line.who?.type === 'user' && request.headers.get('sec-fetch-site') === 'same-origin'
}

// --- Reading

export interface Ask {
  before?: string
  after?: string
  kinds?: Kind[]
  failed?: boolean
  blocked?: boolean
  slow?: number
  from?: string
  text?: string
  limit: number
}

export interface Page {
  /** Newest first. */
  lines: (Line & {id: string})[]
  /** The end of the log, or as far as this got: pass it as `after` for what came later. */
  newer: string
  /** Pass it as `before` to go on; `null` at the beginning of the log. */
  older: string | null
  /** How far back this looked. */
  since: string | null
}

export async function read(call: Call): Promise<Response> {
  await call.need('administrator')
  const {query} = call
  const number = (name: string, fallback: number, most: number) => {
    const value = Number(query.get(name) ?? fallback)
    if (!Number.isInteger(value) || value < 1) throw boom(400, `\`${name}\` is a whole number, 1 or more`)
    return Math.min(value, most)
  }
  const place = (name: string) => {
    const value = query.get(name) ?? undefined
    if (value !== undefined && !/^\d{1,15}-\d{1,6}$/.test(value)) throw boom(400, `\`${name}\` is the \`id\` of a line, or what an earlier answer called newer or older`)
    return value
  }
  const kinds = query.get('kind')?.split(',') as Kind[] | undefined
  if (kinds && !kinds.every((kind) => KINDS.includes(kind))) throw boom(400, `\`kind\` is one or more of ${KINDS.join(', ')}`)
  const ask: Ask = {
    before: place('before'), after: place('after'), kinds, failed: call.flag('failed') || call.flag('blocked'), blocked: call.flag('blocked'),
    slow: query.has('slow') ? number('slow', 0, 1e9) : undefined,
    from: query.get('from') ?? undefined, text: query.get('text')?.toLowerCase() || undefined, limit: number('limit', 100, 1_000),
  }
  if (ask.before && ask.after) throw boom(400, 'Give `before` or `after`, not both')
  return Response.json(await logStub(call.env, call.project.id).read(ask), {headers: PRIVATE})
}

/** The last 24 hours, for the overview. */
export interface Summary {
  hours: {time: string; count: number; failed: number; cached: number}[]
  /** How long half of the requests took at most, and 95 of 100, in ms. Nothing when no request was timed. */
  median: number | null
  p95: number | null
}

export async function summary(call: Call): Promise<Response> {
  await call.need('administrator')
  return Response.json(await logStub(call.env, call.project.id).summary(), {headers: PRIVATE})
}

/** Every Studio asks first who is signed in, and for nobody the answer is a 401. That is no failure. */
const nobodyYet = ({status, path}: Line) => status === 401 && /\/users\/me$/.test(path ?? '')
export const isFailure = (line: Line) => !nobodyYet(line) && wentWrong(line)
const wentWrong = ({status, blocked, error}: Line) => status === null || status >= 400 || Boolean(blocked) || Boolean(error)

function matches(line: Line, {kinds, failed, blocked, slow, from, text}: Ask): boolean {
  if (kinds && !kinds.includes(line.kind)) return false
  if (failed && !isFailure(line)) return false
  if (blocked && !line.blocked) return false
  if (slow && line.ms < slow) return false
  if (from && line.from !== from) return false
  if (!text) return true
  const {path, query, params, who, from: site, program, tag, dataset, documents, webhook, error, status} = line
  return [path, query, params && JSON.stringify(params), who?.name, who?.id, site, program, tag, dataset, documents?.join(' '), webhook?.name, webhook?.host, error, status]
    .some((one) => one !== undefined && String(one).toLowerCase().includes(text))
}

/** The log of one project. A row is a batch: a write is paid for by the row. */
export class Log extends DurableObject<Env> {
  #sql: SqlStorage
  /** What the overview shows, by the hour. Read from the rows once, and kept up to date from then on. */
  #day?: Map<number, Tally>

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.#sql = ctx.storage.sql
    // `upto`: all the bytes ever written, so that the size needs no counting.
    // The numbers go on from the newest row, so that one is never deleted.
    // The lines come last: what stands before them is read without them.
    this.#sql.exec(`CREATE TABLE IF NOT EXISTS log (
      n INTEGER PRIMARY KEY, last INTEGER NOT NULL, upto INTEGER NOT NULL,
      failed INTEGER NOT NULL, slowest INTEGER NOT NULL, tally TEXT NOT NULL, lines TEXT NOT NULL)`)
  }

  async append({text, failed, slowest, tally}: Batch): Promise<void> {
    const upto = (this.#newest()?.upto ?? 0) + Buffer.byteLength(text)
    const now = Date.now()
    if (this.#day) count(this.#day, now, tally)
    this.#sql.exec('INSERT INTO log (last, upto, failed, slowest, tally, lines) VALUES (?, ?, ?, ?, ?, ?)', now, upto, Number(failed), slowest, JSON.stringify(tally), text)
    const [oldest] = this.#sql.exec<{upto: number}>('SELECT upto FROM log ORDER BY n LIMIT 1').toArray()
    // A tenth more, so that not every batch has to make room.
    if (upto - oldest!.upto > KEEP_BYTES * 1.1) this.#trim()
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + TRIM_MS)
  }

  async alarm() {
    if (this.#trim()) await this.ctx.storage.setAlarm(Date.now() + TRIM_MS)
  }

  #newest() {
    return this.#sql.exec<{n: number; upto: number}>('SELECT n, upto FROM log ORDER BY n DESC LIMIT 1').toArray()[0]
  }

  /** Forgets what is a week old, and the oldest when there is too much. False when nothing is left. */
  #trim(): boolean {
    const newest = this.#newest()
    if (!newest) return false
    // Oldest first, so it reads little more than what goes.
    const [first] = this.#sql
      .exec<{n: number}>('SELECT n FROM log WHERE last >= ? AND upto >= ? ORDER BY n LIMIT 1', Date.now() - KEEP_MS, newest.upto - KEEP_BYTES)
      .toArray()
    this.#sql.exec('DELETE FROM log WHERE n < ?', first?.n ?? newest.n)
    if (!first) this.#sql.exec("UPDATE log SET failed = 0, slowest = 0, lines = '[]' WHERE n = ?", newest.n)
    return Boolean(first)
  }

  async read(ask: Ask): Promise<Page> {
    const forward = ask.after !== undefined
    const [n, at] = (ask.after ?? ask.before ?? `${Number.MAX_SAFE_INTEGER}-0`).split('-').map(Number) as [number, number]
    const rows = this.#sql.exec<{n: number; lines: string}>(
      `SELECT n, lines FROM log WHERE n ${forward ? '>=' : '<='} ? AND last >= ? AND (? OR failed) AND slowest >= ?
       ORDER BY n ${forward ? 'ASC' : 'DESC'}`,
      n, Date.now() - KEEP_MS, Number(!ask.failed), ask.slow ?? 0,
    )
    const found: Page['lines'] = []
    let last: string | undefined
    let since: string | null = null
    let more = false
    let scanned = 0
    scan: for (const row of rows) {
      const lines = JSON.parse(row.lines) as Line[]
      scanned += row.lines.length
      const places = lines.map((_, index) => index)
      for (const index of forward ? places : places.reverse()) {
        if (row.n === n && (forward ? index <= at : index >= at)) continue
        const id = `${row.n}-${index}`
        if (found.length === ask.limit) {
          more = true
          break scan
        }
        last = id
        since = lines[index]!.time
        if (matches(lines[index]!, ask)) found.push({...lines[index]!, id})
      }
      if (scanned > SCAN_CHARS) {
        more = true
        break
      }
    }
    return {
      lines: found.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0)),
      newer: forward && more ? last ?? ask.after! : this.#end(),
      older: !forward && more ? last ?? ask.before! : null,
      since,
    }
  }

  async summary(): Promise<Summary> {
    const first = Math.floor(Date.now() / HOUR_MS) - 23
    if (!this.#day) {
      this.#day = new Map()
      // By `n`, newest first, as there is no index on the time.
      for (const {last, tally} of this.#sql.exec<{last: number; tally: string}>('SELECT last, tally FROM log ORDER BY n DESC')) {
        if (last < first * HOUR_MS) break
        count(this.#day, last, JSON.parse(tally) as Tally)
      }
    }
    for (const hour of this.#day.keys()) if (hour < first) this.#day.delete(hour)
    const all = [...this.#day.values()].reduce(sum, noTally())
    const steps = Object.entries(all.took).map(([step, times]) => [Number(step), times] as const).sort(([a], [b]) => a - b)
    const timed = steps.reduce((total, [, times]) => total + times, 0)
    const within = (share: number) => {
      let seen = 0
      const found = steps.find(([, times]) => (seen += times) >= timed * share)
      return found ? msOf(found[0]) : null
    }
    const hours = Array.from({length: 24}, (_, n) => {
      const {count = 0, failed = 0, cached = 0} = this.#day!.get(first + n) ?? {}
      return {time: new Date((first + n) * HOUR_MS).toISOString(), count, failed, cached}
    })
    return {hours, median: within(0.5), p95: within(0.95)}
  }

  /** The newest place there is, also when nothing matched or all is forgotten. */
  #end() {
    const [row] = this.#sql.exec<{n: number; size: number}>('SELECT n, json_array_length(lines) AS size FROM log ORDER BY n DESC LIMIT 1').toArray()
    return row ? `${row.n}-${Math.max(row.size - 1, 0)}` : '0-0'
  }
}
