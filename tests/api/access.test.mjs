import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {
  V, act, adminToken, administrator, api, call, freshDataset, listen, mutate, project, query, signIn, sleep, studio, until,
} from '../support/api.mjs'
import {secondProject} from '../support/second-project.mjs'

let open
let shut
let admin
const tokens = {}
const manage = (path, options) => call(`/v1/projects/${project}${path}`, {token: admin, ...options})

beforeAll(async () => {
  admin = await adminToken()
  open = await freshDataset('public')
  shut = await freshDataset('private')
  for (const role of ['viewer', 'editor']) {
    const {json} = await manage('/tokens', {method: 'POST', body: {label: `test ${role}`, roleName: role}})
    tokens[role] = json
  }
  for (const {name} of [open, shut]) {
    await mutate(name, admin, [{create: {_id: 'p', _type: 'post'}}, {create: {_id: 'drafts.p', _type: 'post'}}])
  }
})
afterAll(async () => {
  for (const {id} of Object.values(tokens)) await manage(`/tokens/${id}`, {method: 'DELETE'})
  await open.drop()
  await shut.drop()
})

const count = async (dataset, token) => (await query(dataset, 'count(*)', {token, search: '&perspective=raw'})).json?.result

describe('who can read and write', () => {
  it('nobody writes without signing in', async () => {
    expect((await mutate(open.name, undefined, [{create: {_type: 'post'}}])).status).toBe(401)
    expect((await act(open.name, undefined, {actionType: 'sanity.action.document.delete', publishedId: 'p'})).status).toBe(401)
    const upload = await call(`/${V}/assets/files/${open.name}`, {method: 'POST', body: new Uint8Array([1])})
    expect(upload.status).toBe(401)
    expect((await call(`/v1/datasets/nope`, {method: 'PUT', body: {}})).status).toBe(401)
    expect(await count(open.name, admin)).toBe(2)
  })

  it('a private dataset shows nothing to strangers', async () => {
    expect(await count(open.name)).toBe(1)
    expect(await count(shut.name)).toBe(0)
    expect(await count(shut.name, tokens.viewer.key)).toBe(2)
    expect((await call(`/${V}/data/doc/${shut.name}/p`)).json.documents).toEqual([])
    expect((await call(`/${V}/data/export/${shut.name}`)).status).toBe(401)
    const names = (await call('/v1/datasets')).json.map(({name}) => name)
    expect(names).toContain(open.name)
    expect(names).not.toContain(shut.name)
    const stream = listen(shut.name, '*')
    await until(() => stream.events.length === 1)
    await mutate(shut.name, admin, [{patch: {id: 'p', set: {n: 1}}}])
    await sleep(300)
    expect(stream.events).toHaveLength(1)
    stream.close()
  })

  it('a viewer reads and an editor writes', async () => {
    const change = [{patch: {id: 'p', set: {by: 'token'}}}]
    const refused = await mutate(open.name, tokens.viewer.key, change)
    expect(refused.status).toBe(403)
    expect(refused.json.error.items[0].error.type).toBe('insufficientPermissionsError')
    expect((await mutate(open.name, tokens.editor.key, change)).status).toBe(200)
    for (const {key} of Object.values(tokens)) {
      expect((await manage('/tokens', {token: key})).status).toBe(403)
      expect((await call(`/v1/datasets/${open.name}`, {method: 'DELETE', token: key})).status).toBe(403)
    }
  })

  it('a made-up token is refused, even for public content', async () => {
    expect((await query(open.name, '*', {token: 'clt_made-up'})).status).toBe(401)
  })

  it("one project's token does not work in another project", async () => {
    const other = secondProject()
    try {
      const as = (id, token, path, options = {}) => call(path, {token, headers: {'x-sanity-project-id': id}, ...options})
      const read = `/${V}/data/query/production?query=*`
      expect((await as(other.id, other.token, read)).status).toBe(200)
      const own = await as(other.id, other.token, `/${V}/data/mutate/production`, {method: 'POST', body: {mutations: [{create: {_id: 'theirs', _type: 'post'}}]}})
      expect(own.status, own.text).toBe(200)
      // Theirs here, ours there: a token, a session, reading and writing.
      const write = {method: 'POST', body: {mutations: [{create: {_type: 'intruder'}}]}}
      expect((await as(project, other.token, read)).status).toBe(401)
      expect((await as(project, other.token, `/${V}/data/mutate/${open.name}`, write)).status).toBe(401)
      for (const token of [admin, tokens.editor.key]) {
        expect((await as(other.id, token, read)).status).toBe(401)
        expect((await as(other.id, token, `/${V}/data/mutate/production`, write)).status).toBe(401)
        expect((await as(other.id, token, `/v1/projects/${other.id}`)).status).toBe(401)
      }
      // The same dataset name holds different documents.
      const here = await call(`/${V}/data/doc/production/theirs`, {token: admin})
      expect(here.json.documents).toEqual([])
    } finally {
      other.drop()
    }
  })

  it('a deleted token stops working and its live updates end', async () => {
    const {json} = await manage('/tokens', {method: 'POST', body: {label: 'short', roleName: 'viewer'}})
    const stream = listen(open.name, '*', {token: json.key})
    await until(() => stream.events.length === 1)
    await manage(`/tokens/${json.id}`, {method: 'DELETE'})
    await stream.ended
    expect((await query(open.name, '*', {token: json.key})).status).toBe(401)
    const list = await manage('/tokens')
    expect(list.text).not.toContain('clt_')
  })
})

describe('signing in', () => {
  const user = {email: `eva-${Date.now()}@example.com`, password: 'a long password', name: 'Eva Editor', role: 'editor'}
  let id

  it('people sign in with the password they were given', async () => {
    const made = await manage('/members', {method: 'POST', body: user})
    expect(made.status, made.text).toBe(201)
    id = made.json.id
    const token = await signIn(user)
    const me = await call('/v1/users/me', {token})
    expect(me.json).toMatchObject({id, name: user.name, email: user.email, role: 'editor'})
    expect((await mutate(open.name, token, [{create: {_type: 'post'}}])).status).toBe(200)
    expect((await manage('/members', {token})).status).toBe(403)
    await call('/v1/auth/logout', {method: 'POST', token})
    expect((await call('/v1/auth/id', {token})).status).toBe(401)
    expect((await mutate(open.name, token, [{create: {_type: 'post'}}])).status).toBe(401)
  })

  it('a role change and a removal take effect', async () => {
    const token = await signIn(user)
    expect((await manage(`/members/${id}`, {method: 'PATCH', body: {role: 'viewer'}})).status).toBe(200)
    expect((await mutate(open.name, token, [{create: {_type: 'post'}}])).status).toBe(403)
    expect((await manage(`/members/${id}`, {method: 'DELETE'})).status).toBe(204)
    expect((await mutate(open.name, token, [{create: {_type: 'post'}}])).status).toBe(401)
    await expect(signIn(user)).rejects.toMatchObject({status: 401})
  })

  it('the last administrator stays', async () => {
    const {json} = await call('/v1/users/me', {token: admin})
    const administrators = (await manage('/members')).json.filter(({role}) => role === 'administrator')
    expect(administrators).toHaveLength(1)
    expect((await manage(`/members/${json.id}`, {method: 'DELETE'})).status).toBe(409)
    expect((await manage(`/members/${json.id}`, {method: 'PATCH', body: {role: 'viewer'}})).status).toBe(409)
  })

  it('sends the login code only to an allowed address', async () => {
    const form = (origin) => fetch(`${api}/v1/auth/login?origin=${encodeURIComponent(origin)}`)
    expect((await form(studio)).status).toBe(200)
    for (const evil of ['https://evil.example', `${studio}.evil.example`, 'javascript:alert(1)', '']) {
      expect((await form(evil)).status, evil).toBeGreaterThanOrEqual(400)
    }
    const login = await administrator()
    await expect(signIn(login, 'https://evil.example')).rejects.toMatchObject({status: 403})
    const elsewhere = await fetch(`${api}/v1/auth/login`, {
      method: 'POST', headers: {origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({origin: studio, ...login}),
    })
    expect(elsewhere.status).toBe(403)
  })

  it('slows down guessing', async () => {
    const target = {email: `guess-${Date.now()}@example.com`, password: 'wrong'}
    for (let n = 0; n < 10; n++) await expect(signIn(target)).rejects.toMatchObject({status: 401})
    await expect(signIn(target)).rejects.toMatchObject({status: 429})
  })

  it('setup cannot run twice', async () => {
    expect((await call('/setup')).status).toBe(409)
    expect((await call('/setup', {method: 'POST', body: {code: 'x', name: 'x', email: 'x@example.com', password: 'x'.repeat(20)}})).status).toBe(409)
  })
})

describe('other websites', () => {
  const read = `/${V}/data/query/production?query=1`
  it('only allowed ones may read answers', async () => {
    const allowed = await call(read, {headers: {origin: studio}})
    expect(allowed.headers.get('access-control-allow-origin')).toBe(studio)
    expect(allowed.headers.get('access-control-allow-credentials')).toBe('true')
    const denied = await call(read, {headers: {origin: 'https://evil.example'}})
    expect(denied.headers.get('access-control-allow-origin')).toBeNull()
    const checked = await call('/v1/check/cors', {headers: {origin: 'https://evil.example'}})
    expect(checked.json.result).toEqual({allowed: false, withCredentials: false})
    expect(checked.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('an administrator adds and removes one', async () => {
    const add = (body) => manage('/cors', {method: 'POST', body})
    expect((await add({origin: 'https://*.example.org', allowCredentials: false})).status).toBe(201)
    const one = await call(read, {headers: {origin: 'https://site.example.org'}})
    expect(one.headers.get('access-control-allow-origin')).toBe('https://site.example.org')
    expect((await add({origin: '*', allowCredentials: true})).status).toBe(400)
    expect((await add({origin: 'https://site.example.org/path'})).status).toBe(400)
    const {json} = await manage('/cors')
    const {id} = json.find(({origin}) => origin === 'https://*.example.org')
    expect((await manage(`/cors/${id}`, {method: 'DELETE'})).status).toBe(200)
  })
})

describe('services that do not exist here', () => {
  it('says so instead of pretending', async () => {
    expect((await call('/v1/intake/telemetry-status', {token: admin})).json).toEqual({status: 'denied'})
    const saved = `/v1/projects/${project}/users/me/preferences/studio.vision-tool.saved-queries/items`
    expect((await call(saved, {token: admin})).json).toEqual({data: [], nextCursor: null})
    expect((await call(`${saved}/one`, {method: 'PUT', token: admin, body: {value: {}}})).status).toBe(404)
    expect((await call('/v1/schedules/x/production', {method: 'POST', token: admin, body: {}})).status).toBe(501)
    expect((await call('/v1/hooks/projects/x', {method: 'POST', token: admin, body: {}})).status).toBe(404)
    expect((await call(`/v1/graphql/${open.name}/default`, {method: 'POST', token: admin, body: {}})).status).toBe(501)
    expect((await call('/v1/no/such/thing', {token: admin})).status).toBe(404)
    const variant = await act(open.name, admin, {actionType: 'sanity.action.variant.definition.create', variantId: 'v1', metadata: {}})
    expect(variant.status).toBe(400)
  })
})
