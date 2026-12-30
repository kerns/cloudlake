// The query plan: what it says is true, and only members see it.
import {afterAll, beforeAll, expect, it} from 'vitest'
import {V, call, freshDataset, mutate} from '../support/api.mjs'

let ds
beforeAll(async () => {
  ds = await freshDataset()
  await mutate(ds.name, ds.token, [
    ...['Ada', 'Bo', 'Cy'].map((name) => ({create: {_id: `a-${name}`, _type: 'author', name}})),
    ...Array.from({length: 30}, (_, n) => ({create: {_id: `p-${n}`, _type: 'post', title: `Post ${n}`, views: n, slug: {current: `s-${n}`}, author: {_type: 'reference', _ref: `a-${['Ada', 'Bo', 'Cy'][n % 3]}`}}})),
  ])
})
afterAll(() => ds?.drop())

const ask = (query, {params = {}, explain = 'true', token = ds.token, ...more} = {}) =>
  call(`/${V}/data/query/${ds.name}?${new URLSearchParams({query, ...(explain && {explain}), ...Object.fromEntries(Object.entries(params).map(([name, value]) => [`$${name}`, JSON.stringify(value)]))})}`, {token, ...more})
const plan = async (query, params) => (await ask(query, {params})).json.explain

it('comes with the same result, or instead of it', async () => {
  const query = '*[_type == "post"] | order(_id) [0...3] {title}'
  const [plain, both, only] = [await ask(query, {explain: ''}), await ask(query), await ask(query, {explain: 'only'})]
  expect(plain.json.explain).toBeUndefined()
  expect((await ask(query, {explain: 'false'})).json.explain).toBeUndefined()
  expect(both.json.result).toEqual(plain.json.result)
  expect(only.json).toMatchObject({result: null, explain: both.json.explain})
  // As Studio sends a long query.
  const posted = await call(`/${V}/data/query/${ds.name}?explain=true`, {method: 'POST', token: ds.token, body: {query}})
  expect(posted.json).toMatchObject({result: plain.json.result, explain: both.json.explain})
  expect((await ask(query, {explain: 'yes'})).status).toBe(400)
})

it('is for members, also where everybody may read', async () => {
  for (const explain of ['true', 'only']) {
    const refused = await ask('*[_type == "post"][0]', {token: null, explain})
    expect(refused.status).toBe(401)
    expect(refused.text).not.toContain('SQLite')
  }
  expect((await ask('*[_type == "post"][0]', {token: null, explain: ''})).status).toBe(200)
})

it('says which index is used, and when every document is looked at', async () => {
  expect(await plan('*[_type == "post"]')).toMatch(/1\. Scan\n   SQLite: SEARCH c USING INDEX documents_type .*\n(?:   SQLite: .*\n)*   Filter in SQLite: _type ==\n   Documents read: 30 of 30 found/)
  expect(await plan('*[slug.current == "s-3"]')).toContain('INDEX documents_slug')
  expect(await plan('*[title == "Post 3"]', {})).toMatch(/SCAN c.* \(goes through every document\)/)
  expect(await plan('1 + 1')).toContain('No scan of the dataset')
})

it('says what is left for the engine', async () => {
  const joined = await plan('*[_type == "post" && author->name == $name] | order(title asc) [0...2]', {name: 'Bo'})
  expect(joined).toContain('Filter in SQLite: _type ==\n')
  expect(joined).toContain('Filter in the engine: on each document read')
  expect(joined).toContain('Order: title, in the engine, from the sort values of every document found')
  expect(joined).toContain('Slice: in the engine')
  expect(joined).toMatch(/References followed: \d/)
  expect(joined).not.toContain('Bo')

  const quick = await plan('*[_type == "post"] | order(_updatedAt desc) [0...2]')
  expect(quick).toContain('Order: _updatedAt desc, in SQLite\n   Slice: in SQLite\n   Documents read: 2 of 2 found')
  expect(quick).not.toContain('Filter in the engine')
  expect(await plan('count(*[_type == "post"])')).toMatch(/1\. Count\n.*\n   Filter in SQLite: _type ==\n   Documents read: none/)
})

it('puts scans that repeat together', async () => {
  const text = await plan('*[_type == "post"]{"same": count(*[_type == "post" && author._ref == ^.author._ref && views > ^.views])}')
  expect(text).toMatch(/run \d+ times/)
  expect(text.match(/^\d+\. /gm).length).toBeLessThan(6)
  expect(text.length).toBeLessThan(5_000)
})

it('leaves the words out that Vision reads as something else', async () => {
  const all = (await Promise.all(['*[_type == "post"] | order(title)[0...2]', '*[views > 3] | order(lower(title))', 'count(*)'].map((query) => plan(query)))).join('\n')
  expect(all).not.toMatch(/\b(FilterStep|SortStep|SliceStep|HashBatchStep)\b|^\s*(Sort|Limit):|^\s*Aggregate\s*\{/m)
})
