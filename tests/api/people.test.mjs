// People get in with a link: made for somebody new, and for a forgotten password.
import {afterAll, expect, it} from 'vitest'
import {adminToken, call, own, project, signIn} from '../support/api.mjs'
import {sql} from '../support/second-project.mjs'

const base = `/v1/projects/${project}/members`
const token = await adminToken()
const made = []
const person = async () => {
  const mark = crypto.randomUUID().slice(0, 8)
  const {status, json} = await call(base, {method: 'POST', token, body: {name: `Test ${mark}`, email: `test-${mark}@example.com`, role: 'viewer'}})
  expect(status).toBe(201)
  made.push(json.id)
  return json
}
const whose = (code) => call(`/v1/auth/code?sid=${code}`)
const use = async (code) => (await call(`/v1/auth/fetch?sid=${code}`)).json.token
const password = () => `new ${crypto.randomUUID()}`
afterAll(async () => {
  for (const id of made) await call(`${base}/${id}`, {method: 'DELETE', token})
})

it('somebody new chooses a password with a link that works once', async () => {
  const {id, email, name, invitation} = await person()
  // Without a password there is no signing in, not even with an empty one.
  for (const nothing of ['', ' ', 'undefined']) await expect(signIn({email, password: nothing})).rejects.toMatchObject({status: 401})
  // Looking does not use it up.
  for (let n = 0; n < 2; n++) expect((await whose(invitation)).json).toEqual({name, email, needsPassword: true, project: expect.any(String)})
  const theirs = await use(invitation)
  expect((await whose(invitation)).status).toBe(404)
  expect((await call(`/v1/auth/fetch?sid=${invitation}`)).status).not.toBe(200)
  const chosen = password()
  expect((await call(`${base}/${id}/password`, {method: 'PUT', token: theirs, body: {}})).status).toBe(400)
  expect((await call(`${base}/${id}/password`, {method: 'PUT', token: theirs, body: {password: chosen}})).status).toBe(204)
  expect(await signIn({email, password: chosen})).toMatch(/^\w+/)
  // From now on it takes the present one.
  expect((await call(`${base}/${id}/password`, {method: 'PUT', token: theirs, body: {password: password()}})).status).toBe(403)
})

it('a reset ends the old password and sessions, and a newer link the older one', async () => {
  const {id, email, invitation} = await person()
  const theirs = await use(invitation)
  const old = password()
  await call(`${base}/${id}/password`, {method: 'PUT', token: theirs, body: {password: old}})
  const links = []
  for (let n = 0; n < 2; n++) {
    const {status, json} = await call(`${base}/${id}/password`, {method: 'PUT', token, body: {}})
    expect(status).toBe(200)
    links.push(json.invitation)
  }
  await expect(signIn({email, password: old})).rejects.toMatchObject({status: 401})
  expect((await call('/v1/users/me', {token: theirs})).status).toBe(401)
  expect((await whose(links[0])).status).toBe(404)
  expect((await whose(links[1])).json).toMatchObject({email, needsPassword: true})
  // Setting one for them makes the link useless too.
  expect((await call(`${base}/${id}/password`, {method: 'PUT', token, body: {password: password()}})).status).toBe(204)
  expect((await whose(links[1])).status).toBe(404)
})

it('only admins make links, and only for people who are here', async () => {
  const [one, other] = [await person(), await person()]
  const theirs = await use(one.invitation)
  expect((await call(`${base}/${other.id}/password`, {method: 'PUT', token: theirs, body: {}})).status).toBe(403)
  expect((await call(base, {method: 'POST', token: theirs, body: {name: 'x', email: 'x@example.com', role: 'viewer'}})).status).toBe(403)
  expect((await call(`${base}/u-nobody/password`, {method: 'PUT', token, body: {}})).status).toBe(404)
  expect((await whose('')).status).toBe(404)
})

it.skipIf(!own)('the first part of its own address is another name for the project, and nothing else is', async () => {
  const ask = (name) => call(`${own}/v1/projects/${name}/datasets`, {token})
  expect((await ask(new URL(own).hostname.split('.')[0])).status).toBe(200)
  expect((await ask(project)).status).toBe(200)
  expect((await ask('other')).status).toBe(404)
})

it('an admin sees the other Cloudlakes they manage, and nobody sees a name that is not theirs', async () => {
  const [{email: mine}, other] = [(await call('/v1/users/me', {token})).json, await person()]
  const path = `/v1/projects/${project}/others`
  sql(`DELETE FROM others; INSERT INTO others VALUES ('${mine.toUpperCase()}', 'Beta', 'https://beta.example.com'), ('${mine}', 'Acme', 'https://acme.example.com'), ('${other.email}', 'Secret', 'https://secret.example.com');`)
  try {
    expect((await call(path, {token})).json).toEqual([{name: 'Acme', url: 'https://acme.example.com'}, {name: 'Beta', url: 'https://beta.example.com'}])
    expect((await call(path)).status).toBe(401)
    expect((await call(path, {token: await use(other.invitation)})).status).toBe(403)
  } finally {
    sql('DELETE FROM others')
  }
})
