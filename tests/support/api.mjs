// Talks to a running server: the local one, or the one at API_URL.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

export const root = fileURLToPath(new URL('../..', import.meta.url))
export const api = process.env.API_URL ?? 'https://cloudlake-demo.localhost:8443'
/** The same server under an address of its own, where its first part stands for the project. */
export const own = process.env.OWN_URL ?? (process.env.API_URL ? undefined : 'https://cms.localhost:8443')
export const studio = process.env.STUDIO_URL ?? 'https://studio.localhost:8443'
export const project = process.env.PROJECT_ID ?? 'cloudlake-demo'
export const deployed = Boolean(process.env.API_URL)
export const V = 'v2025-02-19'

// The administrator of the server under test. For a deployed server the file
// has {email, password}; it is never committed.
const file = join(root, '.cloudlake', deployed ? 'deployed-login.json' : 'local-login.json')

export async function call(path, {method = 'GET', body, token, headers = {}, ...rest} = {}) {
  const response = await fetch(path.startsWith('http') ? path : api + path, {
    method,
    headers: {
      ...(token && {authorization: `Bearer ${token}`}),
      ...(body !== undefined && !(body instanceof Uint8Array) && {'content-type': 'application/json'}),
      ...headers,
    },
    ...(body !== undefined && {body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)}),
    ...rest,
  })
  const text = await response.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = undefined
  }
  return {status: response.status, headers: response.headers, text, json}
}

/** The administrator, created through /setup when the server is new. */
export async function administrator() {
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  if (deployed) throw new Error(`Set the server up first: ${file} is missing`)
  const code = /^SETUP_CODE=(.*)$/m.exec(readFileSync(join(root, 'packages/server/.dev.vars'), 'utf8'))[1]
  const login = {email: 'admin@example.com', password: '123456789012', name: 'Admin'}
  const made = await call('/setup', {method: 'POST', body: {code, ...login, studio}})
  if (made.status !== 201) throw new Error(`setup: ${made.status} ${made.text}`)
  mkdirSync(dirname(file), {recursive: true})
  writeFileSync(file, JSON.stringify(login), {mode: 0o600})
  return login
}

/** Signs in the way a browser does: form, one-time code, session. */
export async function signIn({email, password}, to = studio) {
  const form = await fetch(`${api}/v1/auth/login`, {
    method: 'POST', redirect: 'manual',
    headers: {'content-type': 'application/x-www-form-urlencoded', origin: api},
    body: new URLSearchParams({origin: to, projectId: project, type: 'dual', email, password}),
  })
  if (form.status !== 303) throw Object.assign(new Error(`login: ${form.status}`), {status: form.status})
  const sid = new URL(form.headers.get('location')).hash.replace('#sid=', '')
  const {json} = await call(`/v1/auth/fetch?sid=${sid}`)
  return json.token
}

let admin
export const adminToken = () => (admin ??= administrator().then((login) => signIn(login)))

/** A dataset of its own for one test file, deleted again by `drop`. */
export async function freshDataset(aclMode = 'public') {
  const token = await adminToken()
  const name = `test-${crypto.randomUUID().slice(0, 8)}`
  const made = await call(`/v1/datasets/${name}`, {method: 'PUT', token, body: {aclMode}})
  if (made.status !== 200) throw new Error(`dataset: ${made.status} ${made.text}`)
  return {name, token, drop: () => call(`/v1/datasets/${name}`, {method: 'DELETE', token})}
}

export const mutate = (dataset, token, mutations, search = '') =>
  call(`/${V}/data/mutate/${dataset}?returnDocuments=true${search}`, {method: 'POST', token, body: {mutations}})

export const act = (dataset, token, ...actions) =>
  call(`/${V}/data/actions/${dataset}`, {method: 'POST', token, body: {actions}})

export const query = (dataset, text, {token, search = '', params = {}} = {}) => {
  const values = Object.entries(params).map(([k, v]) => `&${encodeURIComponent(`$${k}`)}=${encodeURIComponent(JSON.stringify(v))}`)
  return call(`/${V}/data/query/${dataset}?query=${encodeURIComponent(text)}${values.join('')}${search}`, {token})
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function until(check, ms = 10_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`nothing after ${ms} ms`)
    await sleep(100)
  }
}

/** Reads a live-update stream; `events` grows as they arrive. */
export function listen(dataset, text, {token, last, search = ''} = {}) {
  const stop = new AbortController()
  const events = []
  const opened = fetch(`${api}/${V}/data/listen/${dataset}?query=${encodeURIComponent(text)}${search}`, {
    signal: stop.signal,
    headers: {...(token && {authorization: `Bearer ${token}`}), ...(last && {'last-event-id': last})},
  })
  const ended = (async () => {
    const response = await opened
    let buffer = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk
      const frames = buffer.split('\n\n')
      buffer = frames.pop()
      for (const frame of frames) {
        const field = (name) => new RegExp(`^${name}: (.*)$`, 'm').exec(frame)?.[1]
        if (field('event')) events.push({event: field('event'), id: field('id'), data: JSON.parse(field('data'))})
      }
    }
  })().catch(() => {})
  return {events, opened, ended, close: () => stop.abort()}
}
