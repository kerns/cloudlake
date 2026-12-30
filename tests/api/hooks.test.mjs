// Webhooks, as a website receives them: the signature is checked with Sanity's
// own @sanity/webhook. The receiver runs on this computer, so a deployed
// server cannot reach it; there only the settings are tested.
import {createServer} from 'node:http'
import {createClient} from '@sanity/client'
import {isValidSignature} from '@sanity/webhook'
import {afterAll, afterEach, beforeAll, describe, expect, it} from 'vitest'
import {V, adminToken, api, call, deployed, freshDataset, mutate, project, sleep, until} from '../support/api.mjs'

const SECRET = 'a secret of the website'
const got = []
let reply = () => 200
const receiver = createServer((request, response) => {
  let body = ''
  request.on('data', (part) => (body += part)).on('end', async () => {
    const one = {method: request.method, url: request.url, headers: request.headers, body, at: Date.now()}
    got.push(one)
    const status = await reply(one)
    if (status) response.writeHead(status, {'content-type': 'text/plain'}).end(`said ${status}`)
  })
})

let ds
let token
let url
const made = []
const hooks = (path = '', options = {}) => call(`/v2021-10-04/hooks/projects/${project}${path}`, {token, ...options})
const make = async (settings = {}) => {
  const answer = await hooks('', {
    method: 'POST',
    body: {
      type: 'document', name: `test ${crypto.randomUUID()}`, dataset: ds.name, url: deployed ? 'https://example.com/hook' : url, apiVersion: 'v2025-02-19',
      rule: {on: ['create', 'update', 'delete']}, ...settings,
    },
  })
  if (answer.json?.id) made.push(answer.json.id)
  return answer
}
const edit = async (...mutations) => {
  const answer = await mutate(ds.name, ds.token, mutations)
  expect(answer.status, answer.text).toBe(200)
  return answer.json
}
const arrived = (n) => until(() => got.length >= n && got)

beforeAll(async () => {
  ds = await freshDataset()
  token = await adminToken()
  await new Promise((done) => receiver.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${receiver.address().port}/hook`
})
afterEach(async () => {
  await Promise.all(made.splice(0).map((id) => hooks(`/${id}`, {method: 'DELETE'})))
  got.length = 0
  reply = () => 200
})
afterAll(async () => {
  receiver.close()
  await ds.drop()
})

describe('settings', () => {
  it('are made, read, changed and removed at the addresses Sanity uses', async () => {
    const settings = {name: 'Website', description: 'Refreshes pages', secret: SECRET, headers: {'X-Site': 'one'}, rule: {on: ['create'], filter: '_type == "post"', projection: '{_id}'}}
    const {status, json} = await make(settings)
    expect(status).toBe(201)
    expect(json).toMatchObject({
      ...settings, type: 'document', projectId: project, dataset: ds.name, httpMethod: 'POST', apiVersion: 'v2025-02-19',
      includeDrafts: false, includeAllVersions: false, isDisabled: false, isDisabledByUser: false, deletedAt: null,
    })
    const {id} = json
    // The secret was shown once.
    expect((await hooks(`/${id}`)).json).toMatchObject({id, name: 'Website', secret: null, hasSecret: true})
    expect((await hooks()).json.find((one) => one.id === id)).toMatchObject({name: 'Website'})
    expect((await make({name: 'website'})).status).toBe(409)
    const changed = await hooks(`/${id}`, {method: 'PATCH', body: {name: 'Site', rule: {on: ['delete']}, isDisabledByUser: true}})
    expect(changed.json).toMatchObject({name: 'Site', description: 'Refreshes pages', hasSecret: true, isDisabled: true, headers: {'X-Site': 'one'}, rule: {on: ['delete']}})
    expect((await hooks(`/${id}`, {method: 'PATCH', body: {secret: null}})).json.hasSecret).toBe(false)
    expect(await hooks(`/${id}`, {method: 'DELETE'})).toMatchObject({status: 200, json: {id, deleted: 1}})
    expect((await hooks(`/${id}`)).status).toBe(404)
  })

  it('that cannot work are refused', async () => {
    for (const [wrong, why] of [
      [{name: ''}, 'name'], [{url: 'example.com'}, 'url'], [{url: 'ftp://example.com'}, 'https://'], [{dataset: 'No!'}, 'dataset'],
      [{rule: {on: []}}, 'rule.on'], [{rule: {on: ['publish']}}, 'rule.on'], [{httpMethod: 'HEAD'}, 'httpMethod'], [{apiVersion: 'new'}, 'apiVersion'],
      [{rule: {on: ['create'], filter: '_type == '}}, 'filter or projection'], [{rule: {on: ['create'], projection: '{'}}, 'filter or projection'],
      [{headers: {Host: 'x'}}, 'cannot be set'], [{headers: {'X-A': 'a\nb'}}, 'line breaks'], [{headers: {'X-A': 'a'.repeat(2050)}}, '2 kB'],
      [{type: 'transaction'}, 'transaction'],
    ]) {
      const {status, json} = await make(wrong)
      expect([status, json.message], JSON.stringify(wrong)).toEqual([400, expect.stringContaining(why)])
    }
  })

  it('are for administrators', async () => {
    const editor = (await call(`/v1/projects/${project}/tokens`, {method: 'POST', token, body: {label: 'hooks test', roleName: 'editor'}})).json
    try {
      expect((await hooks('', {token: editor.key})).status).toBe(403)
      expect((await hooks('', {token: undefined})).status).toBe(401)
    } finally {
      await call(`/v1/projects/${project}/tokens/${editor.id}`, {method: 'DELETE', token})
    }
  })
})

describe.skipIf(deployed)('a message', () => {
  it('has the headers and a signature that Sanity\'s own library accepts', async () => {
    const {json: hook} = await make({secret: SECRET, headers: {Authorization: 'Bearer site', 'Sanity-Dataset': 'other'}, rule: {on: ['create'], filter: '_type == "post"', projection: '{_id, _type, "slug": slug.current}'}})
    await edit({create: {_id: 'nobody', _type: 'author'}}, {create: {_id: 'hello', _type: 'post', title: 'Hellø', slug: {current: 'hello'}}})
    const {results: [{document}]} = await edit({patch: {id: 'hello', set: {title: 'Bye'}}})
    const [one] = await arrived(1)
    await sleep(500)
    expect(got).toHaveLength(1)
    expect(one.method).toBe('POST')
    expect(JSON.parse(one.body)).toEqual({_id: 'hello', _type: 'post', slug: 'hello'})
    expect(one.headers).toMatchObject({
      'content-type': 'application/json', authorization: 'Bearer site', 'sanity-dataset': ds.name, 'sanity-project-id': project,
      'sanity-document-id': 'hello', 'sanity-operation': 'create', 'sanity-webhook-id': hook.id,
      'sanity-transaction-id': expect.stringMatching(/./), 'idempotency-key': expect.stringMatching(/./),
    })
    expect(Math.floor(Date.parse(one.headers['sanity-transaction-time']) / 1000)).toBe(Math.floor(Date.parse(document._createdAt) / 1000))
    const signature = one.headers['sanity-webhook-signature']
    expect(await isValidSignature(one.body, signature, SECRET)).toBe(true)
    expect(await isValidSignature(`${one.body} `, signature, SECRET)).toBe(false)
    expect(await isValidSignature(one.body, signature, 'another')).toBe(false)
  })

  it('comes when every cached answer is the new one, and names what to refresh', async () => {
    const ask = () => call(`/${V}/data/query/${ds.name}?query=${encodeURIComponent('*[_id == "fresh"][0]{title}')}`)
    let answers
    reply = async () => ((answers = await ask()), 200)
    await edit({create: {_id: 'fresh', _type: 'post', title: 'First'}})
    await make({rule: {on: ['update']}})
    for (const title of ['Second', 'Third']) {
      // Somebody reads just before, so the old answer is kept.
      await until(async () => (await ask()).json.result)
      answers = undefined
      await edit({patch: {id: 'fresh', set: {title}}})
      const {json} = await until(() => answers)
      expect(json.result.title).toBe(title)
      expect(got.at(-1).headers['cloudlake-sync-tags']).toBe(json.syncTags.join())
    }
  })

  it('holds the whole document without a projection, also when it was deleted', async () => {
    await make()
    await edit({create: {_id: 'whole', _type: 'post', title: 'One'}})
    await edit({patch: {id: 'whole', set: {title: 'Two'}}})
    await edit({delete: {id: 'whole'}})
    await arrived(3)
    expect(got.map(({headers, body}) => [headers['sanity-operation'], JSON.parse(body).title])).toEqual([['create', 'One'], ['update', 'Two'], ['delete', 'Two']])
  })

  it('knows before(), after() and delta::', async () => {
    await make({rule: {
      on: ['update'], filter: 'delta::changedAny(slug.current) && before().title == after().title',
      projection: '{"was": before().slug.current, "is": slug.current, "how": delta::operation(), "in": sanity::dataset()}',
    }})
    await edit({create: {_id: 'moved', _type: 'page', title: 'A', slug: {current: 'old'}}})
    await edit({patch: {id: 'moved', set: {title: 'B'}}})
    await edit({patch: {id: 'moved', set: {title: 'C', 'slug.current': 'both'}}})
    await edit({patch: {id: 'moved', set: {'slug.current': 'new'}}})
    await arrived(1)
    await sleep(500)
    expect(got.map(({body}) => JSON.parse(body))).toEqual([{was: 'both', is: 'new', how: 'update', in: ds.name}])
  })

  it('is about published documents, and about drafts and versions when asked', async () => {
    const client = createClient({projectId: project, dataset: ds.name, apiVersion: V.slice(1), token: ds.token, useCdn: false, apiHost: api, useProjectHostname: false})
    const seen = (path) => got.filter((one) => one.url === path).map(({headers}) => `${headers['sanity-operation']} ${headers['sanity-document-id']}`)
    await make({url: `${url}/published`})
    await make({url: `${url}/drafts`, includeDrafts: true})
    await make({url: `${url}/all`, includeDrafts: true, includeAllVersions: true})
    await edit({create: {_id: 'drafts.p', _type: 'post', title: 'Draft'}})
    await client.releases.create({releaseId: 'hooked', metadata: {title: 'Hooked', releaseType: 'asap'}})
    await client.createVersion({document: {_id: 'versions.hooked.q', _type: 'post', title: 'Q'}, releaseId: 'hooked', publishedId: 'q'})
    await client.action({actionType: 'sanity.action.document.publish', draftId: 'drafts.p', publishedId: 'p'})
    await client.action({actionType: 'sanity.action.document.unpublish', draftId: 'drafts.p', publishedId: 'p'})
    await until(() => seen('/hook/all').length >= 6)
    await sleep(500)
    expect(seen('/hook/published')).toEqual(['create p', 'delete p'])
    expect(seen('/hook/drafts').sort()).toEqual(['create drafts.p', 'create drafts.p', 'create p', 'delete drafts.p', 'delete p'])
    expect(seen('/hook/all').sort()).toEqual(['create drafts.p', 'create drafts.p', 'create p', 'create versions.hooked.q', 'delete drafts.p', 'delete p'])
  })

  it('is also sent for a scheduled publication, which nobody is there for', async () => {
    const client = createClient({projectId: project, dataset: ds.name, apiVersion: V.slice(1), token: ds.token, useCdn: false, apiHost: api, useProjectHostname: false})
    const publishAt = new Date(Date.now() + 2_500).toISOString()
    await client.releases.create({releaseId: 'later', metadata: {title: 'Later', releaseType: 'scheduled', intendedPublishAt: publishAt}})
    await client.createVersion({document: {_id: 'versions.later.timed', _type: 'post', title: 'Timed'}, releaseId: 'later', publishedId: 'timed'})
    await client.releases.schedule({releaseId: 'later', publishAt})
    await make({dataset: '*'})
    const [one] = await arrived(1)
    expect(one.headers).toMatchObject({'sanity-document-id': 'timed', 'sanity-operation': 'create', 'sanity-dataset': ds.name})
  })

  it('goes with the method that was asked for', async () => {
    await make({httpMethod: 'PUT', url: url.replace('//', '//user:p%40ss@')})
    await make({httpMethod: 'GET', secret: SECRET})
    await edit({create: {_id: 'method', _type: 'post'}})
    await arrived(2)
    const [get, put] = [...got].sort((a, b) => (a.method < b.method ? -1 : 1))
    expect([get.method, get.body, put.method, JSON.parse(put.body)._id]).toEqual(['GET', '', 'PUT', 'method'])
    expect(put.headers.authorization).toBe(`Basic ${btoa('user:p@ss')}`)
  })

  it('does not hold up an edit, and one slow website does not hold up another', async () => {
    let release
    reply = ({url: path}) => (path === '/hook/slow' ? new Promise((done) => (release = () => done(200))) : 200)
    await make({url: `${url}/slow`})
    await make({url: `${url}/quick`})
    const began = Date.now()
    for (const n of [1, 2, 3]) await edit({create: {_id: `quick${n}`, _type: 'post'}})
    const took = Date.now() - began
    await until(() => got.filter((one) => one.url === '/hook/quick').length === 3)
    // One at a time for each webhook.
    expect(got.filter((one) => one.url === '/hook/slow')).toHaveLength(1)
    expect(took).toBeLessThan(5_000)
    reply = () => 200
    release()
    await until(() => got.filter((one) => one.url === '/hook/slow').length === 3)
  })

  it('is not lost when a rule fails, and never undoes the edit', async () => {
    const {json: hook} = await make({rule: {on: ['create'], projection: '{"all": *[]{"more": *[]{"again": *[]{"and": *[]{"on": count(*[_id != ^._id])}}}}}'}})
    await edit(...Array.from({length: 60}, (_, n) => ({create: {_id: `many${n}`, _type: 'thing'}})))
    const log = (await hooks(`/${hook.id}/messages?limit=5`)).json
    expect(log).toHaveLength(5)
    expect(log[0]).toMatchObject({status: 'failure', payload: ''})
    expect((await hooks(`/${hook.id}/attempts?limit=1`)).json[0]).toMatchObject({messageId: log[0].id, failureReason: 'other', resultBody: expect.stringContaining('limit')})
    expect((await call(`/${V}/data/doc/${ds.name}/many1`, {token})).json.documents).toHaveLength(1)
  })
})

describe.skipIf(deployed)('a website that does not answer well', () => {
  it('gets the message twice more, 30 seconds apart, and the log says so', async () => {
    let tries = 0
    reply = () => (++tries < 3 ? 503 : 204)
    const {json: hook} = await make({secret: SECRET})
    await edit({create: {_id: 'again', _type: 'post', title: 'Again'}})
    await until(async () => (await hooks(`/${hook.id}/messages`)).json[0]?.status === 'transientFailure')
    await until(() => got.length === 3, 80_000)
    await until(async () => (await hooks(`/${hook.id}/messages`)).json[0]?.status === 'success')
    expect(new Set(got.map(({headers}) => headers['idempotency-key'])).size).toBe(1)
    for (const at of [1, 2]) expect(got[at].at - got[at - 1].at).toBeGreaterThan(29_000)
    const [message] = (await hooks(`/${hook.id}/messages`)).json
    expect(message).toMatchObject({projectId: project, dataset: ds.name, failureCount: 2, resultCode: 204, id: got[0].headers['idempotency-key']})
    expect(JSON.parse(message.payload)._id).toBe('again')
    const attempts = (await hooks(`/${hook.id}/attempts`)).json
    expect(attempts.map(({resultCode, isFailure, failureReason, resultBody}) => [resultCode, isFailure, failureReason, resultBody])).toEqual([
      [204, false, null, null], [503, true, 'http', 'said 503'], [503, true, 'http', 'said 503'],
    ])
    expect((await hooks(`/${hook.id}/attempts?state=failure&limit=1&offset=1`)).json).toEqual([attempts[2]])
    expect((await hooks(`/${hook.id}/messages/${message.id}/attempts`)).json).toHaveLength(3)
    expect((await hooks(`/attempts/${attempts[1].id}`)).json).toEqual(attempts[1])
  }, 120_000)

  it('is left alone after a 4xx or a redirect, and when the webhook is switched off', async () => {
    const statuses = {'/hook/no': 404, '/hook/elsewhere': 302, '/hook/off': 500}
    reply = ({url: path}) => statuses[path]
    const ids = {}
    for (const path of Object.keys(statuses)) ids[path] = (await make({url: url.replace('/hook', path)})).json.id
    await edit({create: {_id: 'left', _type: 'post'}})
    const status = async (path) => (await hooks(`/${ids[path]}/messages`)).json[0]?.status
    await until(async () => (await status('/hook/no')) === 'failure' && (await status('/hook/elsewhere')) === 'failure' && (await status('/hook/off')) === 'transientFailure')
    await hooks(`/${ids['/hook/off']}`, {method: 'PATCH', body: {isDisabledByUser: true}})
    expect(await status('/hook/off')).toBe('canceled')
    await edit({create: {_id: 'left2', _type: 'post'}})
    await until(() => got.filter((one) => one.url === '/hook/no').length === 2)
    expect(got.filter((one) => one.url === '/hook/off')).toHaveLength(1)
  })
})
