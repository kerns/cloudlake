// Comments and tasks, through the official client.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createClient} from '@sanity/client'
import {afterAll, beforeAll, it} from 'vitest'
import {V, adminToken, api, call, freshDataset, own, project, signIn} from '../support/api.mjs'

let ds, admin, viewer, outsider
const people = []
const block = (text, _key = 'b1') => ({_type: 'block', _key, style: 'normal', markDefs: [], children: [{_type: 'span', _key: `${_key}s`, text, marks: []}]})
const clientFor = (token, dataset = ds.name) =>
  createClient({projectId: project, dataset, apiHost: api, useProjectHostname: false, apiVersion: 'vX', useCdn: false, token, collaboration: {organizationId: project}}).collaboration.comments
const status = (code) => (error) => (assert.equal(error.statusCode, code, error.message), true)

beforeAll(async () => {
  ds = await freshDataset()
  admin = clientFor(ds.token)
  const login = {name: 'Vera Viewer', email: `vera-${randomUUID()}@example.com`, password: `test ${randomUUID()}`, role: 'viewer'}
  const made = await call(`/v1/projects/${project}/members`, {method: 'POST', token: ds.token, body: login})
  assert.equal(made.status, 201, made.text)
  people.push(made.json.id)
  viewer = clientFor(await signIn(login))
  outsider = clientFor(undefined)
})
afterAll(async () => {
  for (const id of people) await call(`/v1/projects/${project}/members/${id}`, {method: 'DELETE', token: await adminToken()})
  await ds.drop()
})

const target = (documentId = 'drafts.one') => ({documentId, documentType: 'post', path: 'title'})
const thread = (id) => admin.fetch('*[_id == $id || parentCommentId == $id] | order(_createdAt asc)', {id})

it('a comment and its replies share a thread, and are resolved and deleted together', async () => {
  const first = await admin.create({_id: randomUUID(), message: [block('Is this right?')], context: {tool: 'structure'}, target: target()})
  assert.equal(first._type, 'sanity.comment')
  assert.equal(first.status, 'open')
  assert.deepEqual(first.reactions, [])
  assert.deepEqual(first.target, {
    document: {_type: 'globalDocumentReference', _ref: `dataset:${project}.${ds.name}:one`, _weak: true},
    documentType: 'post', sourceDocumentId: 'drafts.one', path: {field: 'title'},
  })
  assert.equal(first.target.document._ref, admin.getTargetDocumentRef('drafts.one'))
  // Someone who may only read the content can still take part.
  const reply = await viewer.create({message: [block('It is.')], parentCommentId: first._id})
  assert.equal(reply.threadId, first.threadId)
  assert.deepEqual(reply.target, first.target)
  assert.notEqual(reply._system.createdBy, first._system.createdBy)
  await assert.rejects(admin.create({message: [block('Deeper')], parentCommentId: reply._id}), status(400))

  const resolved = await admin.update(first._id, {status: 'resolved'})
  assert.equal(resolved._id, first._id)
  assert.equal(resolved.status, 'resolved')
  assert.deepEqual((await thread(first._id)).map((one) => one.status), ['resolved', 'resolved'])

  const {documentIds} = await admin.delete(first._id)
  assert.deepEqual(documentIds.sort(), [first._id, reply._id].sort())
  assert.deepEqual(await thread(first._id), [])
  await assert.rejects(admin.update(first._id, {status: 'open'}), status(404))
})

it('only its author changes a comment', async () => {
  const one = await admin.create({message: [block('Mine')], target: target()})
  await assert.rejects(viewer.update(one._id, {message: [block('Not yours')]}), status(403))
  await assert.rejects(viewer.delete(one._id), status(403))
  const edited = await admin.update(one._id, {message: [block('Still mine')]}, {transactionId: `t-${one._id}`})
  assert.equal(edited.message[0].children[0].text, 'Still mine')
  assert.equal(edited._rev, `t-${one._id}`)
  assert.ok(edited.lastEditedAt)
  // An administrator may tidy up after others.
  const other = await viewer.create({message: [block('Hello')], target: target()})
  await admin.delete(other._id)
})

it('reactions: one of each kind per person', async () => {
  const one = await admin.create({message: [block('Party?')], target: target()})
  await Promise.all([admin.addReaction(one._id, ':rocket:'), viewer.addReaction(one._id, ':rocket:'), admin.addReaction(one._id, ':eyes:')])
  const twice = await admin.addReaction(one._id, ':rocket:')
  assert.equal(twice.reactions.length, 3)
  const less = await admin.removeReaction(one._id, ':rocket:')
  assert.deepEqual(less.reactions.map((r) => r.shortName).sort(), [':eyes:', ':rocket:'])
  const me = (await call('/v1/users/me', {token: ds.token})).json.id
  assert.notEqual(less.reactions.find((r) => r.shortName === ':rocket:').userId, me)
  await assert.rejects(admin.addReaction(one._id, ':tada:'), status(400))
})

it('a comment on a piece of text remembers which text', async () => {
  const body = [block('The lake is deep', 'a'), block('and very cold', 'b'), block('in March.', 'c')]
  const made = await call(`/${V}/data/mutate/${ds.name}`, {method: 'POST', token: ds.token, body: {mutations: [{create: {_id: 'drafts.lake', _type: 'post', body}}]}})
  assert.equal(made.status, 200, made.text)
  const where = {documentId: 'drafts.lake', documentType: 'post', path: 'body'}
  const anchor = {type: 'portable-text', start: {_key: 'a', offset: 4}, end: {_key: 'a', offset: 8}}
  const one = await admin.create({message: [block('Which?')], target: {...where, anchor}})
  assert.deepEqual(one.target.path, {field: 'body', selection: {type: 'text', value: [{_key: 'a', text: 'The lake is deep'}]}})
  assert.equal(one.contentSnapshot[0].children[0].text, 'lake')

  // Over several blocks, and from the text as it is in the editor right now.
  const moved = await admin.update(one._id, {
    anchor: {type: 'portable-text', start: {_key: 'a', offset: 12}, end: {_key: 'c', offset: 2}, fieldValue: [block('The pond is deep', 'a'), body[1], body[2]]},
  })
  assert.deepEqual(moved.target.path.selection.value.map(({text}) => text), ['The pond is deep', 'and very cold', 'in March.'])
  assert.equal((await admin.update(one._id, {anchor: null})).target.path.selection, undefined)
  await assert.rejects(admin.create({message: [block('?')], target: {...where, anchor: {...anchor, end: {_key: 'gone', offset: 1}}}}), status(400))
})

it('comments arrive live, and only members see them', async () => {
  const seen = []
  const ready = Promise.withResolvers()
  const done = Promise.withResolvers()
  const following = viewer
    .listen('*[_type == "sanity.comment" && string::startsWith(target.document._ref, $prefix)]', {prefix: `dataset:${project}.${ds.name}:`}, {events: ['welcome', 'mutation'], includeResult: true, visibility: 'query'})
    .subscribe({
      next: (event) => {
        if (event.type === 'welcome') return ready.resolve()
        seen.push([event.transition, event.result?.message[0].children[0].text])
        if (event.transition === 'disappear') done.resolve()
      },
      error: done.reject,
    })
  await ready.promise
  const one = await admin.create({message: [block('Hear ye')], target: target()})
  await admin.update(one._id, {message: [block('Hear me')]})
  await admin.delete(one._id)
  await done.promise
  following.unsubscribe()
  assert.deepEqual(seen, [['appear', 'Hear ye'], ['update', 'Hear me'], ['disappear', undefined]])

  await assert.rejects(outsider.fetch('*'), status(401))
  await assert.rejects(outsider.create({message: [block('Spam')], target: target()}), status(401))
  // They are no part of the content.
  const {json} = await call(`/${V}/data/query/${ds.name}?query=${encodeURIComponent('count(*[_type == "sanity.comment"])')}&perspective=raw`, {token: ds.token})
  assert.equal(json.result, 0)
})

it.skipIf(!own)('at an address of its own they are the same comments, under the name it has there', async () => {
  const name = new URL(own).hostname.split('.')[0]
  assert.notEqual(name, project)
  const there = createClient({projectId: name, dataset: ds.name, apiHost: own, useProjectHostname: false, apiVersion: 'vX', useCdn: false, token: ds.token, collaboration: {organizationId: project}}).collaboration.comments
  const [mine, theirs] = [admin.getTargetDocumentRef('drafts.own'), there.getTargetDocumentRef('drafts.own')]
  const seen = Promise.withResolvers()
  const ready = Promise.withResolvers()
  const following = there
    .listen('*[string::startsWith(target.document._ref, $prefix)]', {prefix: `dataset:${name}.${ds.name}:`}, {events: ['welcome', 'mutation'], includeResult: true, visibility: 'query'})
    .subscribe({next: (event) => (event.type === 'welcome' ? ready.resolve() : seen.resolve(event.result)), error: seen.reject})
  await ready.promise
  const one = await admin.create({message: [block('From here')], target: target('drafts.own')})
  assert.equal(one.target.document._ref, mine)
  assert.equal((await seen.promise).target.document._ref, theirs)
  following.unsubscribe()
  const two = await there.create({message: [block('From there')], target: target('drafts.own')})
  assert.equal(two.target.document._ref, theirs)
  // By ID: times are in whole seconds, and both can be from the same one.
  const all = '*[target.document._ref == $ref] | order(_id asc) {_id, "ref": target.document._ref}'
  const ids = [one._id, two._id].sort()
  assert.deepEqual(await admin.fetch(all, {ref: mine}), ids.map((_id) => ({_id, ref: mine})))
  assert.deepEqual(await there.fetch(all, {ref: theirs}), ids.map((_id) => ({_id, ref: theirs})))
  // Not any name will do.
  assert.equal((await call(`/vX/collaboration/comments/query?resourceType=dataset&resourceId=other.${ds.name}&query=1`, {token: ds.token})).status, 400)
})

it('a token that may only read cannot comment', async () => {
  const {json} = await call(`/v1/projects/${project}/tokens`, {method: 'POST', token: ds.token, body: {label: 'Test reader', roleName: 'viewer'}})
  const reader = clientFor(json.key)
  assert.ok(Array.isArray(await reader.fetch('*')))
  await assert.rejects(reader.create({message: [block('Beep')], target: target()}), status(403))
  await call(`/v1/projects/${project}/tokens/${json.id}`, {method: 'DELETE', token: ds.token})
})

it('tasks get a private dataset of their own, once', async () => {
  const list = async (token = ds.token) => (await call(`/v1/projects/${project}/datasets?datasetProfile=comments&addonFor=${ds.name}`, {token})).json
  assert.deepEqual(await list(), [])
  const names = await Promise.all([1, 2, 3].map(async () => (await call(`/vX/comments/${ds.name}/setup`, {method: 'POST', token: ds.token})).json.datasetName))
  assert.equal(new Set(names).size, 1)
  const [addon] = await list()
  assert.equal(addon.name, names[0])
  assert.equal(addon.addonFor, ds.name)
  assert.equal(addon.aclMode, 'private')
  assert.deepEqual(await list(null), [])
  assert.equal((await call(`/v1/datasets/${addon.name}`, {method: 'PATCH', token: ds.token, body: {aclMode: 'public'}})).status, 400)
  const task = await call(`/${V}/data/mutate/${addon.name}`, {method: 'POST', token: ds.token, body: {mutations: [{create: {_type: 'tasks.task', title: 'Write'}}]}})
  assert.equal(task.status, 200, task.text)
})

it('a deleted dataset takes its comments and tasks along', async () => {
  const other = await freshDataset()
  await clientFor(ds.token, other.name).create({message: [block('Gone soon')], target: target()})
  const {json} = await call(`/vX/comments/${other.name}/setup`, {method: 'POST', token: ds.token})
  await other.drop()
  const names = (await call('/v1/datasets', {token: ds.token})).json.map((one) => one.name)
  assert.ok(!names.includes(other.name) && !names.includes(json.datasetName))
})
