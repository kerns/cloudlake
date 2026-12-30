import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {V, act, call, deployed, freshDataset, mutate, query, sleep, until} from '../support/api.mjs'

let ds
beforeAll(async () => {
  ds = await freshDataset()
})
afterAll(() => ds?.drop())

const text = '*[_type == "page"] | order(_id) {_id, title}'
const anonymous = (search = '', dataset = ds.name) => query(dataset, text, {search})
const shared = (answer) => answer.headers.get('cf-cache-status')

/**
 * How long until no answer is old any more. Server processes learn of a change
 * each at their own moment, so one good answer is not enough: this goes on
 * until all of them have been right for five seconds.
 */
async function settled(isNew) {
  const start = Date.now()
  let old = start
  while (Date.now() - old < 5_000) {
    if (!(await isNew())) old = Date.now()
    if (Date.now() - start > 30_000) throw new Error('old answers after 30 seconds')
    await sleep(50)
  }
  return old - start
}

describe('anonymous reads of published content', () => {
  it('come from the cache the second time', async () => {
    await mutate(ds.name, ds.token, [{create: {_id: 'home', _type: 'page', title: 'One'}}])
    await until(async () => (await anonymous()).json.result.length === 1)
    const again = await anonymous()
    expect(again.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate')
    // Only Cloudflare has the cache; the local server answers each time.
    if (deployed) await until(async () => shared(await anonymous()) === 'HIT')
  })

  it('show a published change within 10 seconds, every time', async () => {
    const waits = []
    for (let n = 1; n <= 4; n++) {
      await anonymous()
      const title = `Change ${n}`
      expect((await mutate(ds.name, ds.token, [{patch: {id: 'home', set: {title}}}])).status).toBe(200)
      waits.push(await settled(async () => (await anonymous()).json.result[0].title === title))
    }
    for (const wait of waits) expect(wait).toBeLessThan(10_000)
    console.log('last old answer after a change, ms:', waits.join(', '))
  })

  it('show a publish made in Studio, and an unpublish', async () => {
    await mutate(ds.name, ds.token, [{create: {_id: 'drafts.about', _type: 'page', title: 'About'}}])
    await act(ds.name, ds.token, {actionType: 'sanity.action.document.publish', draftId: 'drafts.about', publishedId: 'about'})
    await until(async () => (await anonymous()).json.result.length === 2, 10_000)
    await act(ds.name, ds.token, {actionType: 'sanity.action.document.unpublish', draftId: 'drafts.about', publishedId: 'about'})
    await until(async () => (await anonymous()).json.result.length === 1, 10_000)
  })
})

describe('what must never be shared', () => {
  it('a draft, whatever is asked for', async () => {
    await mutate(ds.name, ds.token, [{create: {_id: 'drafts.secret', _type: 'page', title: 'Secret'}}])
    // Someone signed in reads it first, with the same query.
    for (const perspective of ['raw', 'drafts', 'published']) {
      const mine = await query(ds.name, text, {token: ds.token, search: `&perspective=${perspective}`})
      expect(mine.status).toBe(200)
      expect(mine.text.includes('Secret')).toBe(perspective !== 'published')
      expect(mine.headers.get('cache-control')).toBe('private, no-store')
      expect(shared(mine)).not.toBe('HIT')
      const theirs = await anonymous(`&perspective=${perspective}`)
      expect(theirs.text).not.toContain('Secret')
    }
    expect((await anonymous()).text).not.toContain('Secret')
  })

  it('an answer to someone signed in, even about published content', async () => {
    for (let n = 0; n < 3; n++) {
      const mine = await query(ds.name, text, {token: ds.token, search: '&perspective=published'})
      expect(mine.headers.get('cache-control')).toBe('private, no-store')
      expect(shared(mine)).not.toBe('HIT')
    }
  })

  it('a private dataset, also when it was public a moment ago', async () => {
    await anonymous()
    expect((await call(`/v1/datasets/${ds.name}`, {method: 'PATCH', token: ds.token, body: {aclMode: 'private'}})).status).toBe(200)
    // Every server location forgets the old setting soon.
    expect(await settled(async () => (await anonymous()).json.result.length === 0)).toBeLessThan(15_000)
    expect((await anonymous()).headers.get('cache-control')).toBe('private, no-store')
    await call(`/v1/datasets/${ds.name}`, {method: 'PATCH', token: ds.token, body: {aclMode: 'public'}})
    await until(async () => (await anonymous()).json.result.length > 0, 15_000)
  })

  it('an answer that depends on the time', async () => {
    const now = () => query(ds.name, '{"now": now(), "n": count(*[_type == "page"])}')
    const first = (await now()).json.result.now
    await sleep(1100)
    expect((await now()).json.result.now).not.toBe(first)
  })

  it('keeps projects and datasets apart', async () => {
    const other = await freshDataset()
    expect((await anonymous('', other.name)).json.result).toEqual([])
    await other.drop()
    // Each location remembers for ten seconds which datasets there are.
    await until(async () => (await anonymous('', other.name)).status === 404, 12_000)
  })
})
