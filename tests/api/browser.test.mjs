// The sign-in page knows a browser again. Nothing else on the server may.
import {afterAll, beforeAll, expect, it} from 'vitest'
import {V, adminToken, api, call, project, studio} from '../support/api.mjs'

const members = `/v1/projects/${project}/members`
const dashboard = `${api}/admin?asked=1`
const token = await adminToken()
const mark = crypto.randomUUID().slice(0, 8)
const person = {name: `Test ${mark}`, email: `test-${mark}@example.com`, password: `first ${mark}`, role: 'viewer'}
let id
beforeAll(async () => { id = (await call(members, {method: 'POST', token, body: person})).json.id })
afterAll(() => call(`${members}/${id}`, {method: 'DELETE', token}))

const sent = (answer) => new URL(answer.headers.get('location')).hash.replace('#sid=', '')
const swap = (code) => call(`/v1/auth/fetch?sid=${code}`)
const post = (fields, cookie, origin = api) => fetch(`${api}/v1/auth/login`, {
  method: 'POST', redirect: 'manual', headers: {origin, ...(cookie && {cookie}), 'content-type': 'application/x-www-form-urlencoded'},
  body: new URLSearchParams({projectId: project, type: 'dual', ...fields}),
})
const visit = (origin, cookie, more = '') => fetch(`${api}/v1/auth/login?projectId=${project}&type=dual&origin=${encodeURIComponent(origin)}${more}`, {redirect: 'manual', headers: {cookie}})
/** A browser that signed in to the Studio with a password: its cookie and the Studio's session. */
async function browser(password = person.password) {
  const answer = await post({origin: studio, email: person.email, password})
  expect(answer.status).toBe(303)
  const set = answer.headers.get('set-cookie')
  const session = (await swap(sent(answer))).json.token
  return {set, cookie: set.split(';')[0], session}
}
const works = async (session) => (await call('/v1/users/me', {token: session})).status === 200
const isKnown = async (cookie) => (await visit(dashboard, cookie)).status === 303

it('goes straight on to the dashboard, and asks before another website', async () => {
  const {set, cookie} = await browser()
  expect(set).toMatch(/^__Host-cloudlake=[\w-]{43}; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Lax$/)
  const on = await visit(dashboard, cookie)
  expect(on.status).toBe(303)
  expect(on.headers.get('location')).toMatch(`${dashboard}#sid=`)
  expect((await call('/v1/users/me', {token: (await swap(sent(on))).json.token})).json).toMatchObject({id, email: person.email})

  // The Studio, and any other page of this server, get nobody without a click.
  for (const place of [studio, `${api}/`, `${api}/files/x.html`]) {
    const page = await visit(place, cookie)
    expect(page.status, place).toBe(200)
    expect(await page.text()).toContain(`Continue as ${person.name}`)
  }
  expect(await (await visit(studio, cookie, '&other=1')).text()).toContain('type="password"')
  const clicked = await post({origin: studio, continue: '1'}, cookie)
  expect(clicked.headers.get('location')).toMatch(`${studio}/#sid=`)
  expect(await works((await swap(sent(clicked))).json.token)).toBe(true)
  // An address that is not on the list gets nothing, known or not.
  expect((await visit('https://evil.example', cookie)).status).toBe(403)
  expect((await post({origin: 'https://evil.example', continue: '1'}, cookie)).status).toBe(403)
  expect((await post({origin: studio, continue: '1'}, cookie, 'https://evil.example')).status).toBe(403)
  expect((await post({origin: studio, continue: '1'}, '__Host-cloudlake=guess')).status).toBe(200)
})

it('is no key to the API', async () => {
  const {cookie} = await browser()
  const value = cookie.split('=')[1]
  for (const headers of [{cookie}, {authorization: `Bearer ${value}`}]) {
    expect((await fetch(`${api}${members}`, {headers})).status).toBe(401)
    expect((await fetch(`${api}/${V}/data/mutate/production`, {method: 'POST', headers: {...headers, 'content-type': 'application/json'}, body: '{"mutations":[]}'})).status).toBeGreaterThanOrEqual(401)
    expect((await (await fetch(`${api}/v1/users/me`, {headers})).json()).id).toBeUndefined()
  }
})

it('signing out anywhere ends all of that browser, and no other', async () => {
  const [one, other] = [await browser(), await browser()]
  const inDashboard = (await swap(sent(await visit(dashboard, one.cookie)))).json.token
  const late = sent(await visit(dashboard, one.cookie))
  // From the Studio, which has no cookie to send.
  await call('/v1/auth/logout', {method: 'POST', token: one.session})
  expect(await isKnown(one.cookie)).toBe(false)
  expect([await works(one.session), await works(inDashboard)]).toEqual([false, false])
  // A code from just before is worth nothing any more.
  expect((await swap(late)).status).toBe(401)
  expect([await works(other.session), await isKnown(other.cookie)]).toEqual([true, true])
  // From the dashboard, with the cookie and without a session.
  const out = await fetch(`${api}/v1/auth/logout`, {method: 'POST', headers: {cookie: other.cookie}})
  expect(out.headers.get('set-cookie')).toMatch(/^__Host-cloudlake=; .*Max-Age=0/)
  expect([await works(other.session), await isKnown(other.cookie)]).toEqual([false, false])
})

it('a new password or a removal makes it forget', async () => {
  const [one, other] = [await browser(), await browser()]
  const next = `second ${mark}`
  const changed = await fetch(`${api}${members}/${id}/password`, {
    method: 'PUT', headers: {authorization: `Bearer ${one.session}`, cookie: one.cookie, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin'},
    body: JSON.stringify({current: person.password, password: next}),
  })
  expect(changed.status).toBe(204)
  expect([await isKnown(one.cookie), await isKnown(other.cookie)]).toEqual([false, false])
  // Only where the new one was typed, under a new name.
  expect(await isKnown(changed.headers.get('set-cookie').split(';')[0])).toBe(true)

  const third = await browser(next)
  await call(`${members}/${id}/password`, {method: 'PUT', token, body: {password: `third ${mark}`}})
  expect(await isKnown(third.cookie)).toBe(false)
  const fourth = await browser(`third ${mark}`)
  expect((await call(`${members}/${id}`, {method: 'DELETE', token})).status).toBe(204)
  expect(await isKnown(fourth.cookie)).toBe(false)
})
