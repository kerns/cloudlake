// What a dataset still has to tell its webhooks. A message is written in the
// same transaction as the edit it is about, so neither exists without the
// other. Sending comes after, and never holds up an editor.
//
// As Sanity documents it: one request at a time for a webhook, 30 seconds for
// an answer, and two more tries 30 seconds apart after a 429, a 5xx or no
// answer at all. A message can arrive twice, with the same idempotency-key.
import {VERSION_MS} from './cache'
import {withEngine} from './engine'
import type {Env} from './env'
import type {HookRow, HookRule} from './hooks'
import {tagOf} from './live'
import {record} from './log'

const TIMEOUT_MS = 30_000
const RETRY_MS = 30_000
/**
 * A website reads again when it hears of a change, and may keep the answer for
 * a year. So it hears only when no cache can still give the old one.
 */
const SETTLE_MS = VERSION_MS + 500
const TRIES = 3
/** After this, a message that was being sent when the object stopped is tried again. */
const LEASE_MS = 45_000
/** Webhooks served at once. A Worker may have six connections waiting. */
const LANES = 4
const KEEP_MS = 7 * 24 * 3600_000
const KEEP_MOST = 500
const ANSWER_BYTES = 1024

export interface Message {
  id: string
  dataset: string
  documentId: string
  createdAt: string
  status: string
  failureCount: number
  resultCode: number | null
  payload: string
}

export interface Attempt {
  id: string
  hookId: string
  messageId: string
  createdAt: string
  updatedAt: string
  inProgress: false
  isFailure: boolean
  failureReason: string | null
  resultCode: number | null
  resultBody: string | null
  duration: number
}

export interface LogRequest {
  kind: 'messages' | 'attempts'
  hook?: string
  message?: string
  attempt?: string
  state?: 'success' | 'failure'
  limit: number
}

type Row = {
  id: string; hook: string; project: string; dataset: string; document: string; operation: string
  txid: string; tx_time: string; payload: string; failures: number
}

const REASON = {http: 'The other side did not accept it', timeout: `No answer within ${TIMEOUT_MS / 1000} seconds`, network: 'The other side could not be reached'}

const WAITING = "status IN ('queued', 'sending', 'transientFailure')"

/** Its tables. Released, so they stay as they are: see STEPS in dataset.ts. */
export function outboxTables(sql: SqlStorage) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hook_messages (
    n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, hook TEXT NOT NULL, project TEXT NOT NULL, dataset TEXT NOT NULL,
    document TEXT NOT NULL, operation TEXT NOT NULL, txid TEXT NOT NULL, tx_time TEXT NOT NULL, payload TEXT NOT NULL,
    status TEXT NOT NULL, failures INTEGER NOT NULL DEFAULT 0, code INTEGER, created INTEGER NOT NULL, due INTEGER NOT NULL)`)
  sql.exec(`CREATE INDEX IF NOT EXISTS hook_messages_waiting ON hook_messages(hook, due) WHERE ${WAITING}`)
  sql.exec('CREATE INDEX IF NOT EXISTS hook_messages_hook ON hook_messages(hook, n)')
  sql.exec(`CREATE TABLE IF NOT EXISTS hook_attempts (
    n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, message TEXT NOT NULL, hook TEXT NOT NULL,
    started INTEGER NOT NULL, took INTEGER NOT NULL, code INTEGER, body TEXT, reason TEXT)`)
  sql.exec('CREATE INDEX IF NOT EXISTS hook_attempts_hook ON hook_attempts(hook, n)')
  sql.exec('CREATE INDEX IF NOT EXISTS hook_attempts_message ON hook_attempts(message)')
}

export class Outbox {
  #sql: SqlStorage
  #handingOut = false
  /** Something changed while it was handing out. */
  #again = false
  /** The webhooks being served now. */
  #busy = new Set<string>()
  /** When each was served last. */
  #served = new Map<string, number>()
  #stopped = false

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
    /** Asks for an alarm, no later than this. */
    private readonly wakeBy: (time: number) => Promise<void>,
  ) {
    this.#sql = ctx.storage.sql
  }

  /** Writes down what the last commit has to tell. Inside its transaction. */
  add(hooks: HookRule[], where: {project: string; dataset: string}): boolean {
    if (hooks.length === 0) return false
    const now = Date.now()
    let found: {hook: string; document: string; operation: string; transaction: string; time: string; payload?: string; error?: {error?: {description?: string}}}[]
    try {
      const {project, dataset} = where
      found = JSON.parse(
        withEngine(this.#sql, (engine) => engine.hook_messages(JSON.stringify(hooks.map((hook) => ({...hook, project, dataset, now}))))),
      )
    } catch (error) {
      // An edit is worth more than the news of it.
      console.error('deciding which webhooks to call failed', error)
      return false
    }
    for (const one of found) {
      const id = crypto.randomUUID()
      this.#sql.exec(
        `INSERT INTO hook_messages (id, hook, project, dataset, document, operation, txid, tx_time, payload, status, created, due)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, one.hook, where.project, where.dataset, one.document, one.operation, one.transaction, one.time,
        one.payload ?? '', one.payload === undefined ? 'failure' : 'queued', now, now + SETTLE_MS,
      )
      if (one.error) this.#record(id, one.hook, now, 0, null, one.error.error?.description ?? 'The filter or projection failed', 'other')
    }
    return found.length > 0
  }

  /** When the next message can be sent; none: nothing waits. */
  next(): number | null {
    if (this.#stopped) return null
    return this.#sql.exec<{due: number | null}>(`SELECT MIN(due) AS due FROM hook_messages WHERE ${WAITING}`).one().due
  }

  cancel(hook: string) {
    this.#sql.exec(`UPDATE hook_messages SET status = 'canceled' WHERE hook = ? AND ${WAITING}`, hook)
  }

  /** The dataset is going away. */
  stop() {
    this.#stopped = true
  }

  /**
   * Sends what is due, and answers at once. Each webhook is served by itself,
   * so a website that takes its time holds up no other.
   */
  start() {
    if (this.#stopped) return
    this.ctx.waitUntil(
      this.#handOut().catch((error: unknown) => {
        if (this.#stopped) return
        console.error('sending webhooks failed', error)
        return this.wakeBy(Date.now() + RETRY_MS)
      }),
    )
  }

  /** Gives every free lane a webhook that has something due. */
  async #handOut() {
    if (this.#handingOut) {
      this.#again = true
      return
    }
    this.#handingOut = true
    try {
      // Should the object stop half-way, the alarm goes on from there.
      if (this.next() !== null) await this.wakeBy(Date.now() + LEASE_MS)
      do {
        this.#again = false
        const due = this.#due()
        if (due.length === 0) break
        const {results} = await this.env.DB.prepare('SELECT * FROM hooks WHERE disabled = 0 AND id IN (SELECT value FROM json_each(?))')
          .bind(JSON.stringify(due))
          .all<HookRow>()
        if (this.#stopped) return
        for (const id of due) {
          const hook = results.find((one) => one.id === id)
          if (!hook) this.cancel(id)
          else if (this.#busy.size < LANES) this.#open(hook)
        }
      } while (this.#again)
    } finally {
      this.#handingOut = false
    }
    if (this.#stopped) return
    if (this.#busy.size === 0) this.#tidy()
    // A webhook being served comes back here by itself; so does one that waits
    // for a free lane.
    const next = this.#sql
      .exec<{due: number | null}>(
        `SELECT MIN(due) AS due FROM hook_messages WHERE ${WAITING} AND hook NOT IN (SELECT value FROM json_each(?)) AND (due > ? OR ?)`,
        JSON.stringify([...this.#busy]), Date.now(), Number(this.#busy.size === 0),
      )
      .one().due
    if (next !== null) await this.wakeBy(Math.max(next, Date.now() + 50))
  }

  /** The webhooks with something due that nobody serves yet, the one that waited longest first. */
  #due(): string[] {
    return this.#sql
      .exec<{hook: string}>(`SELECT DISTINCT hook FROM hook_messages WHERE ${WAITING} AND due <= ?`, Date.now())
      .toArray()
      .map(({hook}) => hook)
      .filter((hook) => !this.#busy.has(hook))
      .sort((a, b) => (this.#served.get(a) ?? 0) - (this.#served.get(b) ?? 0))
      .slice(0, LANES)
  }

  #open(hook: HookRow) {
    this.#busy.add(hook.id)
    this.ctx.waitUntil(
      this.#serve(hook)
        .catch((error: unknown) => this.#stopped || console.error(`webhook ${hook.id}`, error))
        .then(() => {
          this.#busy.delete(hook.id)
          this.#served.set(hook.id, Date.now())
          this.start()
        }),
    )
  }

  /** What is due for one webhook, oldest first, for as long as its settings are fresh. */
  async #serve(hook: HookRow) {
    const end = Date.now() + 5_000
    do {
      const [message] = this.#sql
        .exec<Row>(`SELECT * FROM hook_messages WHERE hook = ? AND ${WAITING} AND due <= ? ORDER BY due, n LIMIT 1`, hook.id, Date.now())
        .toArray()
      if (!message) return
      await this.#send(hook, message)
    } while (Date.now() < end && !this.#stopped)
  }

  async #send(hook: HookRow, message: Row) {
    const started = Date.now()
    this.#sql.exec("UPDATE hook_messages SET status = 'sending', due = ? WHERE id = ?", started + LEASE_MS, message.id)
    let [code, body, reason]: [number | null, string | null, string | null] = [null, null, null]
    try {
      const answer = await fetch(...(await request(hook, message, started)))
      code = answer.status
      if (!answer.ok) reason = 'http'
      body = await beginning(answer)
    } catch (error) {
      // An answer that broke off is an answer all the same.
      if (code === null) {
        reason = (error as Error)?.name === 'TimeoutError' ? 'timeout' : 'network'
        body = String((error as Error)?.message ?? error).slice(0, 200)
      }
    }
    const failures = message.failures + (reason ? 1 : 0)
    const again = reason !== null && (code === null || code === 429 || code >= 500) && failures < TRIES
    const status = reason === null ? 'success' : again ? 'transientFailure' : 'failure'
    const ended = Date.now()
    // The body may be anything, so only its status goes into the log.
    record(this.env, this.ctx, message.project, {
      time: new Date(started).toISOString(), kind: 'webhook', method: hook.method, dataset: message.dataset, status: code, ms: ended - started,
      ...(reason && {error: REASON[reason as keyof typeof REASON]}), documents: [message.document], webhook: {id: hook.id, name: hook.name, host: new URL(hook.url).host},
    })
    this.ctx.storage.transactionSync(() => {
      // One that was cancelled in the meantime stays that way.
      this.#sql.exec(
        `UPDATE hook_messages SET status = CASE WHEN status = 'canceled' AND ?2 <> 'success' THEN status ELSE ?2 END, failures = ?3, code = ?4, due = ?5 WHERE id = ?1`,
        message.id, status, failures, code, ended + RETRY_MS,
      )
      this.#record(message.id, hook.id, started, ended - started, code, body, reason)
    })
  }

  #record(message: string, hook: string, started: number, took: number, code: number | null, body: string | null, reason: string | null) {
    this.#sql.exec(
      'INSERT INTO hook_attempts (id, message, hook, started, took, code, body, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      crypto.randomUUID(), message, hook, started, took, code, body, reason,
    )
  }

  /** Forgets what was settled a week ago, and all but the newest of each webhook. */
  #tidy() {
    this.#sql.exec(`DELETE FROM hook_messages WHERE created < ? AND NOT ${WAITING}`, Date.now() - KEEP_MS)
    for (const {hook} of this.#sql.exec<{hook: string}>('SELECT hook FROM hook_messages GROUP BY hook HAVING COUNT(*) > ?', KEEP_MOST).toArray()) {
      this.#sql.exec(
        `DELETE FROM hook_messages WHERE hook = ?1 AND NOT ${WAITING}
         AND n <= (SELECT n FROM hook_messages WHERE hook = ?1 ORDER BY n DESC LIMIT 1 OFFSET ?2)`,
        hook, KEEP_MOST,
      )
    }
    this.#sql.exec('DELETE FROM hook_attempts WHERE NOT EXISTS (SELECT 1 FROM hook_messages m WHERE m.id = hook_attempts.message)')
  }

  log({kind, hook, message, attempt, state, limit}: LogRequest): Message[] | Attempt[] {
    const iso = (time: number) => new Date(time).toISOString()
    if (kind === 'messages') {
      return this.#sql
        .exec<Row & {status: string; code: number | null; created: number}>('SELECT * FROM hook_messages WHERE hook = ? ORDER BY n DESC LIMIT ?', hook, limit)
        .toArray()
        .map((row) => ({
          id: row.id, dataset: row.dataset, documentId: row.document, createdAt: iso(row.created), status: row.status,
          failureCount: row.failures, resultCode: row.code, payload: row.payload,
        }))
    }
    return this.#sql
      .exec<{id: string; message: string; hook: string; started: number; took: number; code: number | null; body: string | null; reason: string | null}>(
        `SELECT * FROM hook_attempts WHERE (?1 IS NULL OR hook = ?1) AND (?2 IS NULL OR message = ?2) AND (?3 IS NULL OR id = ?3)
         AND (?4 IS NULL OR (reason IS NOT NULL) = (?4 = 'failure')) ORDER BY n DESC LIMIT ?5`,
        hook ?? null, message ?? null, attempt ?? null, state ?? null, limit,
      )
      .toArray()
      .map((row) => ({
        id: row.id, hookId: row.hook, messageId: row.message, createdAt: iso(row.started), updatedAt: iso(row.started + row.took), inProgress: false,
        isFailure: row.reason !== null, failureReason: row.reason, resultCode: row.code, resultBody: row.body, duration: row.took,
      }))
  }
}

async function request(hook: HookRow, message: Row, now: number): Promise<[string, RequestInit]> {
  const headers = new Headers(JSON.parse(hook.headers) as Record<string, string>)
  const url = new URL(hook.url)
  if (url.username || url.password) {
    // `fetch` takes no login in the address.
    if (!headers.has('authorization')) headers.set('authorization', `Basic ${btoa(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`)}`)
    url.username = url.password = ''
  }
  const withBody = hook.method !== 'GET'
  // Sanity's names, so code written for its webhooks works unchanged.
  const own: Record<string, string> = {
    'user-agent': 'cloudlake webhook delivery',
    'idempotency-key': message.id,
    'sanity-transaction-id': message.txid,
    'sanity-transaction-time': message.tx_time,
    'sanity-dataset': message.dataset,
    'sanity-document-id': message.document,
    'sanity-project-id': message.project,
    'sanity-webhook-id': hook.id,
    'sanity-operation': message.operation,
    // The tag of every cached answer this change made old, as in `syncTags`.
    'cloudlake-sync-tags': tagOf(message.project, message.dataset, message.document),
    ...(withBody && {'content-type': 'application/json'}),
    ...(withBody && hook.secret && {'sanity-webhook-signature': await sign(message.payload, now, hook.secret)}),
  }
  for (const [name, value] of Object.entries(own)) headers.set(name, value)
  return [
    url.href,
    {method: hook.method, headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), ...(withBody && {body: message.payload})},
  ]
}

const encoder = new TextEncoder()

/** The signature @sanity/webhook checks: HMAC-SHA256 of `<time>.<body>`. */
export async function sign(payload: string, time: number, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${time}.${payload}`))
  return `t=${time},v1=${Buffer.from(signature).toString('base64url')}`
}

/** The first kilobyte of an answer, for the log. */
async function beginning(answer: Response): Promise<string | null> {
  const reader = answer.body?.getReader()
  if (!reader) return null
  const parts: Uint8Array[] = []
  let size = 0
  while (size < ANSWER_BYTES) {
    const {done, value} = await reader.read()
    if (done) break
    parts.push(value)
    size += value.length
  }
  await reader.cancel().catch(() => {})
  return new TextDecoder().decode(Buffer.concat(parts).subarray(0, ANSWER_BYTES)) || null
}
