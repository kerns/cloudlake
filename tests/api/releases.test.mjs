// Content releases and scheduled drafts, through @sanity/client as Studio uses it.
import {createClient} from '@sanity/client'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {V, api, call, freshDataset, mutate, project, query, sleep, until} from '../support/api.mjs'

let ds
let client
beforeAll(async () => {
  ds = await freshDataset()
  client = createClient({
    projectId: project, dataset: ds.name, apiVersion: V.slice(1), token: ds.token, useCdn: false,
    apiHost: api, useProjectHostname: false,
  })
})
afterAll(() => ds.drop())

const doc = (id) => client.fetch('*[_id == $id][0]', {id}, {perspective: 'raw'})
const state = async (id) => (await doc(`_.releases.${id}`))?.state
const events = async (id, search = '') => (await call(`/${V}/data/history/${ds.name}/events/releases/${id}${search}`, {token: ds.token})).json
const soon = (ms) => new Date(Date.now() + ms).toISOString()

describe('a release', () => {
  it('publishes its documents together', async () => {
    await mutate(ds.name, ds.token, [
      {create: {_id: 'old', _type: 'post', title: 'Old'}},
      {create: {_id: 'gone', _type: 'post', title: 'To be removed'}},
    ])
    await client.releases.create({releaseId: 'spring', metadata: {title: 'Spring', releaseType: 'asap'}})
    expect(await doc('_.releases.spring')).toMatchObject({_type: 'system.release', name: 'spring', state: 'active', metadata: {title: 'Spring'}})

    await client.createVersion({document: {_id: 'versions.spring.old', _type: 'post', title: 'New'}, releaseId: 'spring', publishedId: 'old'})
    // One new document refers to another; neither is published yet.
    await client.createVersion({document: {_id: 'versions.spring.writer', _type: 'author', name: 'Ada'}, releaseId: 'spring', publishedId: 'writer'})
    await client.createVersion({
      document: {
        _id: 'versions.spring.fresh', _type: 'post', title: 'Fresh',
        author: {_type: 'reference', _ref: 'writer', _weak: true, _strengthenOnPublish: {type: 'author'}},
      },
      releaseId: 'spring', publishedId: 'fresh',
    })
    await client.unpublishVersion({releaseId: 'spring', publishedId: 'gone'})

    const preview = await client.fetch('*[_type == "post"] | order(title) .title', {}, {perspective: ['spring']})
    expect(preview).toEqual(['Fresh', 'New'])
    expect(await client.fetch('*[_type == "post"] | order(title) .title', {}, {perspective: 'published'})).toEqual(['Old', 'To be removed'])
    expect(await client.fetch('count(*[sanity::partOfRelease("spring")])', {}, {perspective: 'raw'})).toBe(4)

    await client.releases.publish({releaseId: 'spring'})
    expect(await client.fetch('*[_type == "post"] | order(title) .title', {}, {perspective: 'published'})).toEqual(['Fresh', 'New'])
    expect((await doc('fresh')).author).toEqual({_type: 'reference', _ref: 'writer'})
    expect(await doc('versions.spring.old')).toBeNull()
    const release = await doc('_.releases.spring')
    expect(release.state).toBe('published')
    expect(release.finalDocumentStates.map(({id}) => id).sort()).toEqual(['fresh', 'gone', 'old', 'writer'].map((id) => `versions.spring.${id}`))

    const history = await call(`/${V}/data/history/${ds.name}/events/documents/old`, {token: ds.token})
    expect(history.json.events.old[0]).toMatchObject({type: 'publishDocumentVersion', releaseId: 'spring', publishCause: 'release.publish'})
  })

  it('can be archived, brought back and deleted', async () => {
    await client.releases.create({releaseId: 'shelf', metadata: {title: 'Shelf'}})
    await client.createVersion({document: {_id: 'versions.shelf.a', _type: 'post', title: 'Kept'}, releaseId: 'shelf', publishedId: 'a'})
    await client.releases.archive({releaseId: 'shelf'})
    expect(await doc('versions.shelf.a')).toBeNull()
    expect(await state('shelf')).toBe('archived')
    await client.releases.unarchive({releaseId: 'shelf'})
    expect(await doc('versions.shelf.a')).toMatchObject({title: 'Kept'})
    await client.releases.edit({releaseId: 'shelf', patch: {set: {'metadata.title': 'Renamed'}}})
    expect((await doc('_.releases.shelf')).metadata.title).toBe('Renamed')

    await expect(client.releases.delete({releaseId: 'shelf'})).rejects.toThrow('is not permitted to transition from state "active" to "deleted"')
    await client.releases.archive({releaseId: 'shelf'})
    await client.releases.delete({releaseId: 'shelf'})
    expect(await doc('_.releases.shelf')).toBeNull()

    const all = await events('shelf')
    expect(all.events.map(({type}) => type)).toEqual([
      'archiveRelease', 'unarchiveRelease', 'archiveRelease', 'addDocumentToRelease', 'createRelease',
    ])
    expect(all.events[3]).toMatchObject({documentId: 'a', documentType: 'post', versionId: 'versions.shelf.a', releaseName: 'shelf'})
    const first = await events('shelf', '?limit=2')
    const rest = await events('shelf', `?limit=9&nextCursor=${first.nextCursor}`)
    expect([...first.events, ...rest.events]).toEqual(all.events)
    expect(rest.nextCursor).toBe('')
  })

  it('refuses what does not fit its state', async () => {
    await expect(client.releases.publish({releaseId: 'nothing'})).rejects.toThrow('Release "nothing" was not found')
    await client.releases.create({releaseId: 'twice'})
    await expect(client.releases.create({releaseId: 'twice'})).rejects.toThrow('there is already a release with that ID')
    await expect(client.releases.unschedule({releaseId: 'twice'})).rejects.toThrow('is not permitted to transition')
    await expect(client.action([
      {actionType: 'sanity.action.release.archive', releaseId: 'twice'},
      {actionType: 'sanity.action.document.delete', publishedId: 'old'},
    ])).rejects.toThrow('cannot be combined')
    expect(await state('twice')).toBe('active')
  })

  it('takes several steps in one request, all or none', async () => {
    const steps = (releaseId, ...rest) => client.action([
      {actionType: 'sanity.action.release.create', releaseId, metadata: {}},
      {actionType: 'sanity.action.release.schedule', releaseId, publishAt: soon(3_600_000)},
      ...rest,
    ])
    await steps('both', {actionType: 'sanity.action.release.unschedule', releaseId: 'both'})
    expect(await state('both')).toBe('active')
    await expect(steps('neither', {actionType: 'sanity.action.release.delete', releaseId: 'neither'})).rejects.toThrow('not permitted')
    expect(await doc('_.releases.neither')).toBeNull()
    await client.releases.create({releaseId: 'dry'}, {dryRun: true})
    expect(await doc('_.releases.dry')).toBeNull()
  })
})

describe('a schedule', () => {
  // What Studio's "Schedule publish" does with a draft.
  async function schedule(id, release, publishAt) {
    await client.releases.create({releaseId: release, metadata: {title: 'Scheduled', releaseType: 'scheduled', cardinality: 'one', intendedPublishAt: publishAt}})
    await client.createVersion({baseId: `drafts.${id}`, releaseId: release, publishedId: id})
    await client.releases.schedule({releaseId: release, publishAt})
  }

  it('publishes on time, and not before', async () => {
    await mutate(ds.name, ds.token, [
      {create: {_id: 'timed', _type: 'note', title: 'Before'}},
      {create: {_id: 'drafts.timed', _type: 'note', title: 'After'}},
    ])
    // Releases keep whole seconds, like every other time in a document.
    const at = Math.ceil(Date.now() / 1_000) * 1_000 + 4_000
    await schedule('timed', 'timer', new Date(at).toISOString())
    expect(await state('timer')).toBe('scheduled')
    const title = async () => (await query(ds.name, '*[_id == "timed"][0].title', {search: '&cacheMode=noStale'})).json.result
    while (Date.now() < at - 500) {
      expect(await title()).toBe('Before')
      await sleep(400)
    }
    await until(async () => (await title()) === 'After', 15_000)
    expect(Date.now()).toBeGreaterThanOrEqual(at - 50)
    expect(await state('timer')).toBe('published')
    expect(await doc('versions.timer.timed')).toBeNull()
    const history = await call(`/${V}/data/history/${ds.name}/events/documents/timed`, {token: ds.token})
    expect(history.json.events.timed[0]).toMatchObject({type: 'publishDocumentVersion', publishCause: 'release.schedule', author: 'system'})
    expect((await events('timer')).events.map(({type}) => type)).toEqual(['publishRelease', 'scheduleRelease', 'addDocumentToRelease', 'createRelease'])
  })

  it('protects the content until it is stopped, and can be moved', async () => {
    await mutate(ds.name, ds.token, [{create: {_id: 'held', _type: 'note', title: 'Live'}}, {create: {_id: 'drafts.held', _type: 'note', title: 'Next'}}])
    await schedule('held', 'later', soon(3_600_000))
    const edit = () => mutate(ds.name, ds.token, [{patch: {id: 'versions.later.held', set: {title: 'Changed'}}}])
    const refused = await edit()
    expect(refused.status).toBe(409)
    expect(refused.text).toContain('while that release is scheduled')
    expect((await mutate(ds.name, ds.token, [{delete: {id: 'held'}}])).status).toBe(409)

    await client.releases.schedule({releaseId: 'later', publishAt: soon(7_200_000)})
    await client.releases.unschedule({releaseId: 'later'})
    expect(await doc('_.releases.later')).not.toHaveProperty('publishAt')
    expect((await edit()).status).toBe(200)
    // An earlier alarm finds nothing to do for a stopped schedule.
    await client.releases.schedule({releaseId: 'later', publishAt: soon(1_500)})
    await client.releases.unschedule({releaseId: 'later'})
    await sleep(3_000)
    expect(await state('later')).toBe('active')
    expect((await doc('held')).title).toBe('Live')
  })

  it('says why it could not publish, and lets you try again', async () => {
    await mutate(ds.name, ds.token, [
      {create: {_id: 'needed', _type: 'note'}},
      {create: {_id: 'user', _type: 'note', link: {_type: 'reference', _ref: 'needed'}}},
    ])
    await client.releases.create({releaseId: 'broken'})
    await client.unpublishVersion({releaseId: 'broken', publishedId: 'needed'})
    await client.releases.schedule({releaseId: 'broken', publishAt: soon(1_500)})
    const failed = await until(async () => {
      const release = await doc('_.releases.broken')
      return release.error && release
    }, 15_000)
    expect(failed.state).toBe('scheduled')
    expect(failed.error.message).toContain('there are references to it from "user"')
    await client.releases.unschedule({releaseId: 'broken'})
    expect(await doc('_.releases.broken')).not.toHaveProperty('error')
    await mutate(ds.name, ds.token, [{patch: {id: 'user', unset: ['link']}}])
    await client.releases.schedule({releaseId: 'broken', publishAt: soon(1_500)})
    await until(async () => (await state('broken')) === 'published', 15_000)
    expect(await doc('needed')).toBeNull()
  })
})

it('stays hidden from anonymous readers', async () => {
  const found = await query(ds.name, '*[_type == "system.release"]')
  expect(found.json.result).toEqual([])
  expect((await call(`/${V}/data/history/${ds.name}/events/releases/spring`)).status).toBe(401)
})
