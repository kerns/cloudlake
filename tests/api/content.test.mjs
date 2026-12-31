import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {V, act, call, freshDataset, listen, mutate, query, until} from '../support/api.mjs'

let ds
let token
beforeAll(async () => {
  ds = await freshDataset()
  token = ds.token
})
afterAll(() => ds.drop())

describe('documents', () => {
  it('creates, edits and reads back a document', async () => {
    const made = await mutate(ds.name, token, [{create: {_id: 'a', _type: 'post', title: 'One', tags: [{_key: 'x', n: 1}]}}])
    expect(made.status, made.text).toBe(200)
    expect(made.json.results[0].operation).toBe('create')
    const {_rev} = made.json.results[0].document
    const edited = await mutate(ds.name, token, [{patch: {id: 'a', ifRevisionID: _rev, set: {'tags[_key=="x"].n': 2}, inc: {views: 1}, setIfMissing: {views: 0}}}])
    expect(edited.status, edited.text).toBe(200)
    expect(edited.json.results[0].document).toMatchObject({title: 'One', tags: [{_key: 'x', n: 2}], views: 1})
    const stale = await mutate(ds.name, token, [{patch: {id: 'a', ifRevisionID: _rev, set: {title: 'lost'}}}])
    expect(stale.status).toBe(409)
    const doc = await call(`/${V}/data/doc/${ds.name}/a,missing`, {token})
    expect(doc.json.documents[0]).toMatchObject({_id: 'a', title: 'One'})
    expect(doc.json.omitted).toEqual([{id: 'missing', reason: 'existence'}])
  })

  it('applies a transaction as a whole or not at all', async () => {
    const failed = await mutate(ds.name, token, [{create: {_id: 'half', _type: 'post'}}, {create: {_id: 'a', _type: 'post'}}])
    expect(failed.status).toBe(409)
    expect((await query(ds.name, 'count(*[_id == "half"])', {token})).json.result).toBe(0)
  })

  it('refuses to use a transaction ID twice', async () => {
    const body = {transactionId: 'fixed-id', mutations: [{createOrReplace: {_id: 'b', _type: 'post'}}]}
    const send = () => call(`/${V}/data/mutate/${ds.name}`, {method: 'POST', token, body})
    expect((await send()).status).toBe(200)
    expect((await send()).status).toBe(409)
  })

  it('keeps a document that others refer to', async () => {
    await mutate(ds.name, token, [
      {create: {_id: 'writer', _type: 'author'}},
      {create: {_id: 'article', _type: 'post', author: {_type: 'reference', _ref: 'writer'}}},
    ])
    const refused = await mutate(ds.name, token, [{delete: {id: 'writer'}}])
    expect(refused.status).toBe(409)
    const refs = await call(`/${V}/data/references/${ds.name}/documents/writer/to`, {token})
    expect(refs.json).toMatchObject({totalCount: 1, references: [{datasetName: ds.name, documentId: 'article'}]})
  })
})

describe('drafts', () => {
  const draftId = 'drafts.story'
  const publishedId = 'story'
  const anonymous = async () => (await query(ds.name, '*[_id match "*story" || _id == "story"]{_id,title}')).json.result
  const seen = (count) => until(async () => (await anonymous()).length === count)

  it('hides a draft from anonymous readers until it is published', async () => {
    const made = await act(ds.name, token, {
      actionType: 'sanity.action.document.create', publishedId, attributes: {_id: draftId, _type: 'post', title: 'Draft'}, ifExists: 'fail',
    })
    expect(made.status, made.text).toBe(200)
    expect(await anonymous()).toEqual([])
    for (const perspective of ['raw', 'drafts', 'previewDrafts']) {
      const answer = await query(ds.name, '*[title == "Draft"]', {search: `&perspective=${perspective}`})
      expect(answer.json?.result ?? [], perspective).toEqual([])
    }
    const byId = await call(`/${V}/data/doc/${ds.name}/${draftId}`)
    expect(byId.json).toMatchObject({documents: [], omitted: [{id: draftId, reason: 'permission'}]})

    const published = await act(ds.name, token, {actionType: 'sanity.action.document.publish', draftId, publishedId})
    expect(published.status, published.text).toBe(200)
    await seen(1)
  })

  it('discards, unpublishes and deletes', async () => {
    const edit = {actionType: 'sanity.action.document.edit', draftId, publishedId, patch: {set: {title: 'Changed'}}}
    expect((await act(ds.name, token, edit)).status).toBe(200)
    const both = await query(ds.name, '*[_id in [$d, $p]]|order(_id){_id,title}', {token, search: '&perspective=raw', params: {d: draftId, p: publishedId}})
    expect(both.json.result).toEqual([{_id: draftId, title: 'Changed'}, {_id: publishedId, title: 'Draft'}])
    expect((await act(ds.name, token, {actionType: 'sanity.action.document.discard', draftId})).status).toBe(200)
    expect((await act(ds.name, token, {actionType: 'sanity.action.document.unpublish', draftId, publishedId})).status).toBe(200)
    await seen(0)
    const gone = await act(ds.name, token, {actionType: 'sanity.action.document.publish', draftId, publishedId})
    expect(gone.status, gone.text).toBe(200)
    expect((await act(ds.name, token, {actionType: 'sanity.action.document.delete', publishedId, includeDrafts: [draftId]})).status).toBe(200)
    await seen(0)
  })
})

describe('live updates', () => {
  const live = '&includeResult=true&effectFormat=mendoza&visibility=query'

  it('streams edits as they happen, only to those who may see them', async () => {
    const mine = listen(ds.name, '*[_type == "live"]', {token, search: live})
    const theirs = listen(ds.name, '*[_type == "live"]', {search: live})
    await until(() => mine.events.length && theirs.events.length)
    expect(mine.events[0].event).toBe('welcome')
    await mutate(ds.name, token, [{create: {_id: 'drafts.l1', _type: 'live', n: 1}}])
    await mutate(ds.name, token, [{create: {_id: 'l1', _type: 'live', n: 1}}, {create: {_id: 'other', _type: 'quiet'}}])
    await mutate(ds.name, token, [{patch: {id: 'l1', set: {n: 2}}}])
    await mutate(ds.name, token, [{delete: {id: 'l1'}}])
    await until(() => mine.events.length === 5 && theirs.events.length === 4)
    const [, draft, appear, update, disappear] = mine.events.map(({data}) => data)
    expect(draft).toMatchObject({documentId: 'drafts.l1', transition: 'appear', result: {n: 1}})
    expect(appear).toMatchObject({documentId: 'l1', transition: 'appear', transactionTotalEvents: 1})
    expect(update).toMatchObject({transition: 'update', previousRev: appear.resultRev, result: {n: 2}, mutations: [{patch: {id: 'l1', set: {n: 2}}}]})
    expect(update.effects.apply).toBeDefined()
    expect(disappear).toMatchObject({transition: 'disappear'})
    expect(theirs.events.slice(1).every(({data}) => data.documentId === 'l1')).toBe(true)
    mine.close()
    theirs.close()
  })

  it('catches up after a dropped connection: nothing missing, nothing twice', async () => {
    const search = `${live}&enableResume=true`
    await mutate(ds.name, token, [{create: {_id: 'r', _type: 'resume', n: 0}}])
    const first = listen(ds.name, '*[_type == "resume"]', {token, search})
    await until(() => first.events.length === 1)
    await mutate(ds.name, token, [{patch: {id: 'r', set: {n: 1}}}])
    await until(() => first.events.length === 2)
    const last = first.events.at(-1).id
    first.close()
    for (let n = 2; n <= 6; n++) await mutate(ds.name, token, [{patch: {id: 'r', set: {n}}}])
    const second = listen(ds.name, '*[_type == "resume"]', {token, search, last})
    await until(() => second.events.length >= 6)
    await mutate(ds.name, token, [{patch: {id: 'r', set: {n: 7}}}])
    await until(() => second.events.length >= 7)
    expect(second.events[0].event).toBe('welcomeback')
    expect(second.events.slice(1).map(({data}) => data.result.n)).toEqual([2, 3, 4, 5, 6, 7])
    // From a `welcome` too, before any edit was seen.
    const third = listen(ds.name, '*[_type == "resume"]', {token, search, last: second.events.at(-2).id})
    await until(() => third.events.length >= 2)
    expect(third.events[1].data.result.n).toBe(7)
    const lost = listen(ds.name, '*[_type == "resume"]', {token, search, last: 'unknown#r'})
    await until(() => lost.events.length >= 1)
    expect(lost.events[0].event).toBe('reset')
    for (const one of [second, third, lost]) one.close()
  })

  it('reports a query it cannot read', async () => {
    const bad = listen(ds.name, '*[', {token})
    await bad.ended
    expect(bad.events[0]?.event).toBe('channelError')
  })
})

describe('history', () => {
  const id = 'told'
  it('rebuilds every earlier version', async () => {
    const revs = []
    for (let n = 0; n < 120; n++) {
      const step = n === 0 ? {create: {_id: id, _type: 'post', n, list: []}} : {patch: {id, set: {n}, insert: {after: 'list[-1]', items: [`item ${n}`]}}}
      const done = await mutate(ds.name, token, [step])
      expect(done.status, done.text).toBe(200)
      revs.push(done.json.transactionId)
    }
    for (const n of [0, 1, 49, 50, 51, 99, 119]) {
      const {json} = await call(`/${V}/data/history/${ds.name}/documents/${id}?revision=${revs[n]}`, {token})
      expect(json.documents[0]).toMatchObject({_id: id, _rev: revs[n], n})
      expect(json.documents[0].list).toHaveLength(n)
    }
    const log = await call(`/${V}/data/history/${ds.name}/transactions/${id}?excludeContent=true&effectFormat=mendoza&reverse=true&limit=3`, {token})
    const lines = log.text.trim().split('\n').map((line) => JSON.parse(line))
    expect(lines.map((line) => line.id)).toEqual(revs.slice(-3).reverse())
    expect(lines[0].effects[id]).toHaveProperty('revert')
    const between = await call(`/${V}/data/history/${ds.name}/transactions/${id}?excludeContent=true&fromTransaction=${revs[5]}&toTransaction=${revs[7]}`, {token})
    expect(between.text.trim().split('\n')).toHaveLength(3)
  })

  it('names what happened to a document', async () => {
    const [draftId, publishedId] = ['drafts.events', 'events']
    const steps = [
      {actionType: 'sanity.action.document.create', publishedId, attributes: {_id: draftId, _type: 'post'}, ifExists: 'fail'},
      {actionType: 'sanity.action.document.publish', draftId, publishedId},
      {actionType: 'sanity.action.document.edit', draftId, publishedId, patch: {set: {a: 1}}},
      {actionType: 'sanity.action.document.discard', draftId},
      {actionType: 'sanity.action.document.unpublish', draftId, publishedId},
      {actionType: 'sanity.action.document.publish', draftId, publishedId},
      {actionType: 'sanity.action.document.delete', publishedId},
    ]
    for (const step of steps) {
      const done = await act(ds.name, token, step)
      expect(done.status, `${step.actionType}: ${done.text}`).toBe(200)
    }
    const read = async (document, search = '') => (await call(`/${V}/data/history/${ds.name}/events/documents/${document}${search}`, {token})).json
    expect((await read(publishedId)).events[publishedId].map(({type}) => type)).toEqual([
      'deleteDocumentGroup', 'publishDocumentVersion', 'unpublishDocument', 'publishDocumentVersion',
    ])
    expect((await read(draftId)).events[draftId].map(({type}) => type)).toEqual([
      'publishDocumentVersion', 'unpublishDocument', 'deleteDocumentVersion', 'createDocumentVersion', 'publishDocumentVersion', 'createDocumentVersion',
    ])
    const page = await read(publishedId, '?limit=2')
    expect(page.events[publishedId]).toHaveLength(2)
    const rest = await read(publishedId, `?limit=10&nextCursor=${page.nextCursor}`)
    expect(rest.events[publishedId].map(({type}) => type)).toEqual(['unpublishDocument', 'publishDocumentVersion'])
    const last = await call(`/${V}/data/history/${ds.name}/documents/${publishedId}?lastRevision=true`, {token})
    expect(last.json.documents[0]).toMatchObject({_id: publishedId})
  })
})

describe('purge', () => {
  const history = async (id) => (await call(`/${V}/data/history/${ds.name}/transactions/${id}?excludeContent=true&includeIdentifiedDocumentsOnly=true`, {token: ds.token})).text
  const purge = (id) => ({delete: {id, purge: true}})

  it('hides a purged document from visitors at once', async () => {
    await mutate(ds.name, ds.token, [{create: {_id: 'secret', _type: 'purged', title: 'Not for you'}}])
    // The newest change is of another document, which stays.
    await mutate(ds.name, ds.token, [{create: {_id: 'open', _type: 'note', title: 'For everybody'}}])
    const count = async () => (await query(ds.name, 'count(*[_type == "purged"])')).json.result
    await until(async () => (await count()) === 1)
    await mutate(ds.name, ds.token, [purge('secret')])
    await until(async () => (await count()) === 0, 6_000)
    expect(await history('secret')).not.toContain('Not for you')
  })

  it('leaves the history of others alone', async () => {
    const long = 'x'.repeat(1_100_000)
    await mutate(ds.name, ds.token, [
      {create: {_id: 'wiped', _type: 'purged', text: 'Wiped text'}},
      {create: {_id: 'kept', _type: 'purged', text: 'Kept text', long}},
    ])
    await mutate(ds.name, ds.token, [purge('wiped'), {delete: {id: 'kept'}}])
    const kept = (await history('kept')).trim().split('\n').map((line) => JSON.parse(line))
    expect(kept.map(({mutations}) => Object.keys(mutations[0]))).toEqual([['create'], ['delete']])
    expect(kept[0].mutations).toMatchObject([{create: {text: 'Kept text'}}])
    expect(await history('wiped')).not.toContain('Wiped text')
    const last = await call(`/${V}/data/history/${ds.name}/documents/kept?lastRevision=true`, {token: ds.token})
    expect(last.json.documents[0].text).toBe('Kept text')
    expect((await call(`/${V}/data/history/${ds.name}/documents/wiped?lastRevision=true`, {token: ds.token})).json.documents).toEqual([])
  })
})
