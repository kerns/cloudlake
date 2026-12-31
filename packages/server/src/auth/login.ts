// Signing in. Studio sends people to `/auth/login`, which sends them back
// with a one-time code; Studio swaps the code for a session token. The API takes
// no cookies, so another website cannot act for someone who is signed in. This
// page has one, to know a browser again: see browser.ts.
import type {Call} from '../call'
import {boom} from '../errors'
import {SESSION_PREFIX, originAllowed} from '../directory'
import {type Known, SESSION_MS, known, remember} from './browser'
import {NO_PASSWORD, secret, sha256, verifyPassword} from './crypto'
import {type LoginFields, PRIVATE, continuePage, loginPage, problemPage} from './pages'

const CODE_MS = 60_000
const INVITATION_MS = 3 * 86_400_000
const WINDOW_MS = 15 * 60_000

export function providers(call: Call): Response {
  const url = `${call.url.origin}/v1/auth/login`
  return Response.json({providers: [{name: 'password', title: 'Email and password', url}]})
}

/** Where to go after signing in. Only an address the project trusts gets a code. */
async function destination(call: Call, fields: LoginFields): Promise<URL | Response> {
  let url: URL
  try {
    url = new URL(fields.origin)
  } catch {
    return problemPage('The `origin` parameter is missing or not a URL. Start from your Studio.', 400)
  }
  const own = url.origin === call.url.origin
  const web = url.protocol === 'https:' || url.protocol === 'http:'
  if (!web || !(own || (await originAllowed(call.env, call.project.id, url.origin)).withCredentials)) {
    return problemPage(
      `${url.origin} is not a CORS origin with credentials allowed. An admin can add it under CORS origins at ${call.url.origin}/admin`,
      403,
    )
  }
  return url
}

const text = (form: FormData | URLSearchParams, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}
const fieldsOf = (form: FormData | URLSearchParams): LoginFields => ({
  origin: text(form, 'origin'),
  projectId: text(form, 'projectId'),
  type: text(form, 'type'),
})

export async function loginForm(call: Call): Promise<Response> {
  const fields = fieldsOf(call.query)
  const to = await destination(call, fields)
  if (to instanceof Response) return to
  const here = call.query.has('other') ? undefined : await known(call)
  if (!here) return loginPage(call.project.name, fields)
  // Straight on only to this server's own dashboard. Another website, also one that is allowed, gets nobody without a click.
  if (to.origin === call.url.origin && to.pathname === '/admin') return sendBack(call, to, here)
  return continuePage(call.project.name, fields, here)
}

/** Back to where somebody came from, with a code that works once, within a minute. */
async function sendBack(call: Call, to: URL, {id, name, browser}: Omit<Known, 'email'>, make: D1PreparedStatement[] = [], cookie?: string): Promise<Response> {
  call.line.who = {type: 'user', id, name}
  const code = secret()
  await call.env.DB.batch([
    ...make,
    call.env.DB.prepare('INSERT INTO login_codes (hash, user_id, project_id, expires_at, browser) VALUES (?, ?, ?, ?, ?)').bind(
      await sha256(code), id, call.project.id, Date.now() + CODE_MS, browser,
    ),
  ])
  to.hash = `sid=${code}`
  return new Response(null, {status: 303, headers: {...PRIVATE, location: to.href, ...(cookie && {'set-cookie': cookie})}})
}

/** Refuses a form another website submits. */
export function sameOrigin(call: {request: Request; url: URL}) {
  const origin = call.request.headers.get('origin')
  if (origin !== null && origin !== call.url.origin) throw boom(403, 'This form was submitted from another origin')
}

export async function login(call: Call): Promise<Response> {
  sameOrigin(call)
  const form = await call.request.formData()
  const fields = fieldsOf(form)
  const back = await destination(call, fields)
  if (back instanceof Response) return back
  if (form.has('continue')) {
    const here = await known(call)
    return here ? sendBack(call, back, here) : loginPage(call.project.name, fields)
  }
  const email = text(form, 'email').trim()
  const address = call.request.headers.get('cf-connecting-ip') ?? 'local'
  const limits = await limitsFor(call, email, address)
  if (await blocked(call, limits)) {
    call.line.error = 'Too many attempts'
    return loginPage(call.project.name, fields, email, 'Too many attempts. Try again in 15 minutes.', 429)
  }
  const user = await call.env.DB.prepare('SELECT id, name, password FROM users WHERE email = ?')
    .bind(email)
    .first<{id: string; name: string; password: string}>()
  const right = await verifyPassword(text(form, 'password'), user?.password || NO_PASSWORD)
  if (!user || !right) {
    call.line.error = 'The email or password is wrong'
    await countFailure(call, limits)
    return loginPage(call.project.name, fields, email, 'The email or password is wrong', 401)
  }
  const now = Date.now()
  const {browser, cookie, make} = await remember(call, user.id)
  return sendBack(call, back, {id: user.id, name: user.name, browser}, [
    call.env.DB.prepare('DELETE FROM login_failures WHERE subject = ? OR resets_at < ?').bind(limits[0]!.subject, now),
    call.env.DB.prepare('DELETE FROM login_codes WHERE expires_at < ?').bind(now),
    call.env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    ...make,
  ], cookie)
}

/**
 * A code that signs `user` in once, for a link: `/admin#sid=<code>`. What is
 * behind the # reaches no server and no log. The command line makes the same
 * kind of code (packages/cli/src/lakes.mjs).
 */
export async function invitation(call: Call, user: string): Promise<{code: string; make: D1PreparedStatement[]}> {
  const code = secret()
  return {
    code,
    make: [
      // An older link of theirs stops working.
      call.env.DB.prepare('DELETE FROM login_codes WHERE user_id = ? AND project_id = ?').bind(user, call.project.id),
      call.env.DB.prepare('INSERT INTO login_codes (hash, user_id, project_id, expires_at) VALUES (?, ?, ?, ?)').bind(
        await sha256(code), user, call.project.id, Date.now() + INVITATION_MS,
      ),
    ],
  }
}

/** Whom a code would sign in. It stays usable: opening a link is not using it. */
export async function whoseCode(call: Call): Promise<Response> {
  const found = await call.env.DB.prepare(
    `SELECT users.name, users.email, users.password = '' AS fresh FROM login_codes JOIN users ON users.id = user_id
     WHERE hash = ? AND project_id = ? AND expires_at > ?`,
  )
    .bind(await sha256(call.query.get('sid') ?? ''), call.project.id, Date.now())
    .first<{name: string; email: string; fresh: number}>()
  if (!found) throw boom(404, 'This link was used already, or is too old')
  return Response.json({name: found.name, email: found.email, needsPassword: Boolean(found.fresh), project: call.project.name}, {headers: PRIVATE})
}

/** Swaps a login code, once, for a session. */
export async function fetchSession(call: Call): Promise<Response> {
  const sid = call.query.get('sid')
  if (!sid) throw boom(400, '`sid` is required')
  const now = Date.now()
  const found = await call.env.DB.prepare(
    'DELETE FROM login_codes WHERE hash = ? AND project_id = ? AND expires_at > ? RETURNING user_id, browser',
  )
    .bind(await sha256(sid), call.project.id, now)
    .first<{user_id: string; browser: string | null}>()
  if (!found) throw boom(401, 'Session not found', {errorCode: 'SIO-401-ANF'})
  const token = secret(SESSION_PREFIX)
  // Not for longer than the browser is known, and not at all when somebody signed out in the meantime.
  const made = await call.env.DB.prepare(
    `INSERT INTO sessions (hash, user_id, project_id, created_at, expires_at, browser)
     SELECT ?1, ?2, ?3, ?4, IFNULL((SELECT expires_at FROM browsers WHERE hash = ?6), ?5), ?6 WHERE ?6 IS NULL OR EXISTS (SELECT 1 FROM browsers WHERE hash = ?6)`,
  )
    .bind(await sha256(token), found.user_id, call.project.id, now, now + SESSION_MS, found.browser)
    .run()
  if (made.meta.changes === 0) throw boom(401, 'Session not found', {errorCode: 'SIO-401-ANF'})
  return Response.json({token}, {headers: PRIVATE})
}

// --- Slowing down guessing

interface Limit {
  subject: string
  max: number
}

async function limitsFor(_call: Call, email: string, address: string): Promise<Limit[]> {
  const who = email.toLowerCase()
  return [
    {subject: await sha256(`pair ${who} ${address}`), max: 10},
    {subject: await sha256(`address ${address}`), max: 50},
    {subject: await sha256(`email ${who}`), max: 200},
  ]
}

async function blocked(call: Call, limits: Limit[]): Promise<boolean> {
  const rows = await call.env.DB.prepare(
    'SELECT subject, failures FROM login_failures WHERE subject IN (SELECT value FROM json_each(?)) AND resets_at > ?',
  )
    .bind(JSON.stringify(limits.map(({subject}) => subject)), Date.now())
    .all<{subject: string; failures: number}>()
  return rows.results.some((row) => row.failures >= limits.find(({subject}) => subject === row.subject)!.max)
}

async function countFailure(call: Call, limits: Limit[]) {
  const now = Date.now()
  await call.env.DB.batch(
    limits.map(({subject}) =>
      call.env.DB.prepare(
        `INSERT INTO login_failures (subject, failures, resets_at) VALUES (?1, 1, ?2)
         ON CONFLICT (subject) DO UPDATE SET
           failures = CASE WHEN resets_at < ?3 THEN 1 ELSE failures + 1 END,
           resets_at = CASE WHEN resets_at < ?3 THEN ?2 ELSE resets_at END`,
      ).bind(subject, now + WINDOW_MS, now),
    ),
  )
}
