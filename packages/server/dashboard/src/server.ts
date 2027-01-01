// Talking to the Cloudlake this page came from. It uses the same API as
// everything else, with a session of its own that is kept in this tab only,
// not in a cookie.
import {useCallback, useEffect, useRef, useState} from 'react'
import {toast} from 'sonner'

const root = document.getElementById('root')!
export const PROJECT = root.dataset.project!
/** `eu` or `us` when Cloudflare guarantees that the content stays there. */
export const REGION = root.dataset.region ?? ''
export const VERSION = root.dataset.version ?? ''
export const here = () => location.hash.replace(/^#\/?|\?.*$/g, '')

const SESSION = `session ${PROJECT}`
const PLACE = `place ${PROJECT}`
const ASKED = `asked ${PROJECT}`
export const part = (value: string | number) => encodeURIComponent(value)
export const base = `/v1/projects/${part(PROJECT)}`
export const hooksBase = `/v2025-02-19/hooks/projects/${part(PROJECT)}`

/** What this browser remembers. It may refuse to, or be full: then it is as if nobody had chosen. */
export function remembered(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // It lasts as long as the page.
  }
}

export type Role = 'administrator' | 'editor' | 'viewer'
/** Of people and of tokens. */
export const ROLES: Record<Role, {title: string; does: string}> = {
  administrator: {title: 'Admin', does: 'Can do everything, including managing people, tokens and datasets'},
  editor: {title: 'Editor', does: 'Can read, write, publish and delete documents'},
  viewer: {title: 'Viewer', does: 'Can read all documents, including drafts'},
}
export const roles = (Object.entries(ROLES) as [Role, {title: string; does: string}][]).map(([role, {title, does}]): [Role, string, string] => [role, title, does])

export interface Me { id: string; name: string; email: string; role: Role }
export interface Person extends Me { createdAt: string }
/** Another Cloudlake of the same account that this admin manages too. */
export interface Other { name: string; url: string }
export interface Site { id: number; origin: string; allowCredentials: boolean; createdAt: string }
export interface Key { id: string; label: string; createdAt: string; roles: {name: Role}[] }
export interface Dataset { name: string; aclMode: 'public' | 'private'; createdAt: string; addonFor: string | null }
export type Operation = 'create' | 'update' | 'delete'
export interface Hook {
  id: string
  name: string
  dataset: string
  url: string
  httpMethod: string
  rule: {on: Operation[]; filter?: string; projection?: string}
  includeDrafts: boolean
  includeAllVersions: boolean
  headers: Record<string, string>
  hasSecret: boolean
  isDisabled: boolean
  /** The newest messages; left out when they could not be fetched. */
  last?: Message[]
}
export interface Message {
  id: string
  dataset: string
  documentId: string
  createdAt: string
  status: 'queued' | 'sending' | 'transientFailure' | 'success' | 'failure' | 'canceled'
  resultCode: number | null
  failureCount: number
  payload: string
}
export interface Attempt {
  id: string
  messageId: string
  createdAt: string
  isFailure: boolean
  failureReason: string | null
  resultCode: number | null
  resultBody: string | null
  duration: number
}

export type Kind = 'read' | 'change' | 'file' | 'live' | 'signin' | 'webhook' | 'other'
/** One line of the log, see src/log.ts. */
export interface Line {
  id: string
  time: string
  kind: Kind
  method?: string
  path?: string
  dataset?: string
  status: number | null
  ms: number
  cached?: boolean
  blocked?: boolean
  error?: string
  who?: {type: 'user' | 'token' | 'system'; name: string}
  from?: string
  program?: string
  tag?: string
  query?: string
  params?: Record<string, unknown> | string
  perspective?: string
  documents?: string[]
  changed?: number
  webhook?: {id: string; name: string; host: string}
}
/** As the log's filter for it does, see `isFailure` in src/log.ts. */
export const wentWrong = ({status, blocked, error}: Line) => status === null || status >= 400 || Boolean(blocked) || Boolean(error)
/** The last 24 hours, for the overview. */
export interface Summary { hours: {time: string; count: number; failed: number; cached: number}[]; /** Nothing when no request was timed. */ median: number | null; p95: number | null }
export interface LogPage { lines: Line[]; newer: string; older: string | null; since: string | null }

export class SignedOut extends Error {}
/** Whether somebody got in on this page. */
let started = false
const OVER = 'Your session has expired. Sign in again.'

async function request(path: string, method = 'GET', body?: unknown, seconds = 60): Promise<Response> {
  const session = sessionStorage.getItem(SESSION)
  // Without one the server would answer as it answers strangers.
  if (started && !session) throw new SignedOut(OVER)
  const send = () => fetch(path, {
    method,
    headers: {...(session && {authorization: `Bearer ${session}`}), ...(body !== undefined && {'content-type': 'application/json'})},
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(seconds * 1000),
  }).catch(() => {
    throw new Error('The server could not be reached. Check your connection and try again.')
  })
  let answer = await send()
  // For a minute, a new address is not known everywhere at Cloudflare, and gets a page that
  // is not ours: this server says in JSON what it does not have. It never saw the request.
  for (let n = 0; n < 30 && answer.status === 404 && !answer.headers.get('content-type')?.startsWith('application/json'); n++) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    answer = await send()
  }
  if (answer.ok) return answer
  const json = await answer.json().catch(() => undefined)
  if (answer.status === 401) {
    sessionStorage.removeItem(SESSION)
    if (session && started) ended()
    throw new SignedOut(OVER)
  }
  throw new Error(json?.message ?? `The server returned ${answer.status}`)
}

export async function api<T = unknown>(path: string, method = 'GET', body?: unknown, seconds = 60): Promise<T> {
  const answer = await request(path, method, body, seconds)
  return answer.json().catch(() => undefined) as Promise<T>
}

export async function documentDownload(name: string) {
  const answer = await request(`/v2025-02-19/data/export/${part(name)}`, 'GET', undefined, 300)
  if (!answer.headers.get('content-type')?.includes('application/x-ndjson')) throw new Error('Expected a dataset export.')
  const href = URL.createObjectURL(await answer.blob())
  const link = document.createElement('a')
  link.download = `${PROJECT}-${name}.ndjson`
  link.href = href
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 60000)
}

/** Off to the sign-in page, which sends people back with a one-time code. */
export function signIn() {
  sessionStorage.setItem(PLACE, location.hash)
  const asked = crypto.randomUUID()
  sessionStorage.setItem(ASKED, asked)
  const to = new URL('/v1/auth/login', location.origin)
  to.search = String(new URLSearchParams({origin: `${location.origin}${location.pathname}?asked=${asked}`, projectId: PROJECT, type: 'dual'}))
  location.replace(to)
}

/** Says so, and leaves what somebody was filling in on the screen. */
const ended = () => toast.error('Your session has expired', {id: 'ended', duration: Infinity, action: {label: 'Sign in', onClick: signIn}})

/** Somebody with a link from an admin or the command line. */
export interface Guest { name: string; email: string; needsPassword: boolean; project: string; enter: (password?: string) => Promise<Me> }

const use = async (code: string) => {
  const {token} = await api<{token: string}>(`/v1/auth/fetch?sid=${part(code)}`)
  sessionStorage.setItem(SESSION, token)
}

/** Who is here, or nothing when the browser is on its way to the sign-in page. */
export async function arrive(): Promise<Me | Guest | undefined> {
  const code = /[#&]sid=([^&]+)/.exec(location.hash)?.[1]
  if (code) {
    // From the sign-in page this tab was sent to? Then go on. From anywhere else
    // it is a link, and a stranger's link must not sign anybody in unasked.
    const from = sessionStorage.getItem(ASKED)
    sessionStorage.removeItem(ASKED)
    const asked = from !== null && new URLSearchParams(location.search).get('asked') === from
    const tidy = () => history.replaceState(null, '', location.pathname + (asked ? sessionStorage.getItem(PLACE) ?? '' : ''))
    if (asked) {
      tidy()
      await use(code)
    } else {
      sessionStorage.removeItem(SESSION)
      const who = await api<Omit<Guest, 'enter'>>(`/v1/auth/code?sid=${part(code)}`).catch((error) => {
        // Trying again then leads to the sign-in page.
        tidy()
        throw error
      })
      let used = false
      return {
        ...who,
        enter: async (password) => {
          if (!used) await use(code)
          used = true
          // Until now, so that loading the page again shows it again.
          tidy()
          const me = await api<Me>('/v1/users/me')
          if (password !== undefined) await api(`${base}/members/${part(me.id)}/password`, 'PUT', {password})
          return me
        },
      }
    }
  }
  if (!sessionStorage.getItem(SESSION)) return signIn() as undefined
  try {
    const me = await api<Me>('/v1/users/me')
    started = true
    return me
  } catch (error) {
    if (error instanceof SignedOut) return signIn() as undefined
    throw error
  }
}

/** False when the server did not hear of it; the session then still exists. */
export async function leave(): Promise<boolean> {
  try {
    await api('/v1/auth/logout', 'POST', undefined, 10)
  } catch (error) {
    if (!(error instanceof SignedOut)) return false
  }
  started = false
  sessionStorage.removeItem(SESSION)
  return true
}

export interface List<T> {
  rows?: T[]
  trouble?: string
  reload: () => Promise<void>
  /** What was just saved shows at once, also when the list cannot be fetched again. */
  set: (one: T, change: Partial<T>) => void
}

/** A list of the server's, fetched when a page asks for it with `reload`. What it had stays when that fails. */
export function useList<T>(load: () => Promise<T[]>): List<T> {
  const [state, setState] = useState<{rows?: T[]; trouble?: string}>({})
  const turn = useRef(0)
  const latest = useRef(load)
  const reload = useCallback(async () => {
    const mine = ++turn.current
    setState((old) => (old.trouble ? {rows: old.rows} : old))
    const next = await latest.current().then((rows) => ({rows, trouble: undefined}), (error: Error) => ({trouble: error.message}))
    if (mine === turn.current) setState((old) => ({...old, ...next}))
  }, [])
  const set = useCallback((one: T, change: Partial<T>) => setState((old) => ({...old, rows: old.rows?.map((row) => (row === one ? {...row, ...change} : row))})), [])
  return {...state, reload, set}
}

/** Gets these lists again each time a page opens. */
export function useFresh(...lists: Pick<List<unknown>, 'reload'>[]) {
  useEffect(() => {
    for (const list of lists) void list.reload()
    // Once for each time the page opens.
  }, [])
}

const random = (length: number, letters: string) =>
  // 256 is not a multiple of every length: draw again rather than favour some.
  Array.from({length}, () => {
    for (;;) {
      const [byte] = crypto.getRandomValues(new Uint8Array(1))
      if (byte! < 256 - (256 % letters.length)) return letters[byte! % letters.length]
    }
  }).join('')

/** What comes after the # is sent to no server. */
export const invitationLink = (code: string) => `${location.origin}/admin#sid=${code}`
export const newSecret = () => random(43, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789')

export const date = (text: string) => new Date(text).toLocaleDateString(undefined, {day: 'numeric', month: 'long', year: 'numeric'})
export function moment(text: string) {
  const at = new Date(text)
  const time = at.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})
  return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString(undefined, {day: 'numeric', month: 'short'})}, ${time}`
}
/** To the second; with the day when that was not today. */
export function exactly(text: string, dated = false) {
  const at = new Date(text)
  const time = at.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit', second: '2-digit'})
  return dated && at.toDateString() !== new Date().toDateString() ? `${at.toLocaleDateString(undefined, {day: 'numeric', month: 'short'})}, ${time}` : time
}
/** In milliseconds, as they are compared; a listener stays for minutes. */
export const lasted = (ms: number) => (ms < 60_000 ? `${ms.toLocaleString()} ms` : `${Math.round(ms / 60_000).toLocaleString()} min`)
export const bare = (url: string) => url.replace(/^https:\/\//, '')
