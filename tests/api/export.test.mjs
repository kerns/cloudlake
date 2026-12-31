import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll, beforeAll, expect, it} from 'vitest'
import {backup, clientFor, restore} from '../../packages/cli/src/dataset.mjs'
import {V, api, call, freshDataset, mutate, project} from '../support/api.mjs'
import {generate} from '../support/generated.mjs'

const folder = mkdtempSync(join(tmpdir(), 'cloudlake-export-'))
let one
let two
beforeAll(async () => {
  one = await freshDataset()
  two = await freshDataset()
})
afterAll(async () => {
  await one?.drop()
  await two?.drop()
  rmSync(folder, {recursive: true, force: true})
})

const where = (ds) => ({url: api, projectId: project, token: ds.token, dataset: ds.name})

/** An export file taken apart: documents by ID, files by hash, and the asset details. */
function unpack(file) {
  const into = file.replace('.tar.gz', '')
  mkdirSync(into)
  execFileSync('tar', ['-xzf', file, '-C', into])
  const top = join(into, readdirSync(into)[0])
  const documents = Object.fromEntries(readFileSync(join(top, 'data.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)).map((doc) => [doc._id, doc]))
  const files = Object.fromEntries(['images', 'files'].flatMap((kind) => readdirSync(join(top, kind)).map((name) => [
    `${kind}/${name}`, createHash('sha1').update(readFileSync(join(top, kind, name))).digest('hex'),
  ])))
  return {documents, files, assets: JSON.parse(readFileSync(join(top, 'assets.json'), 'utf8'))}
}

const without = (docs, ...names) => Object.fromEntries(Object.entries(docs).map(([id, doc]) => [id, Object.fromEntries(Object.entries(doc).filter(([name]) => !names.includes(name)))]))
const everything = async (ds) => {
  const {text} = await call(`/${V}/data/export/${ds.name}`, {token: ds.token})
  return Object.fromEntries(text.trim().split('\n').map((line) => JSON.parse(line)).map((doc) => [doc._id, doc]))
}

it('export, import and export again loses nothing', async () => {
  const {assets, documents} = generate()
  const ids = []
  for (const {kind, filename, bytes, meta} of assets) {
    const {json} = await call(`/${V}/assets/${kind}/${one.name}?filename=${encodeURIComponent(filename)}`, {method: 'POST', token: one.token, body: bytes})
    ids.push(json.document._id)
    await mutate(one.name, one.token, [{patch: {id: json.document._id, set: meta}}])
  }
  const docs = documents(ids)
  expect((await mutate(one.name, one.token, docs.map((create) => ({create})))).status).toBe(200)

  const [first, second] = [join(folder, 'first.tar.gz'), join(folder, 'second.tar.gz')]
  const saved = await backup(where(one), first)
  expect(saved.documentCount).toBe(docs.length)
  expect(saved.assetCount).toBe(assets.length)
  const {numDocs, warnings} = await restore(where(two), first)
  expect(numDocs).toBe(docs.length)
  expect(warnings).toEqual([])
  await backup(where(two), second)

  // The two export files hold the same.
  const [before, after] = [unpack(first), unpack(second)]
  expect(Object.keys(before.documents).length).toBe(docs.length)
  expect(without(after.documents, '_rev', '_updatedAt')).toEqual(without(before.documents, '_rev', '_updatedAt'))
  expect(after.files).toEqual(before.files)
  expect(Object.keys(before.files).length).toBe(assets.length)
  expect(without(after.assets, '_rev', '_createdAt', '_updatedAt')).toEqual(without(before.assets, '_rev', '_createdAt', '_updatedAt'))

  // And the two datasets do, documents and assets, as the server sees them.
  const [left, right] = [await everything(one), await everything(two)]
  expect(Object.keys(right).sort()).toEqual(Object.keys(left).sort())
  const isAsset = ([id]) => /^(image|file)-/.test(id)
  const content = (all) => without(Object.fromEntries(Object.entries(all).filter((entry) => !isAsset(entry))), '_rev', '_updatedAt')
  expect(content(right)).toEqual(content(left))
  // What went in is what is there, too.
  expect(content(left)).toEqual(without(Object.fromEntries(docs.map((doc) => [doc._id, doc])), '_rev', '_updatedAt'))

  // One known difference, made by the standard import tool: it adds references
  // and pictures in a second step, which counts as an edit.
  for (const [id, doc] of Object.entries(before.documents)) {
    const edited = /"_ref"|"_sanityAsset"/.test(JSON.stringify(doc))
    if (!edited) expect(after.documents[id]._updatedAt).toBe(doc._updatedAt)
  }
})

it('importing the same file again changes nothing', async () => {
  const before = await everything(two)
  await restore(where(two), join(folder, 'first.tar.gz'))
  const after = await everything(two)
  expect(Object.keys(after).length).toBe(Object.keys(before).length)
  expect(without(after, '_rev', '_updatedAt')).toEqual(without(before, '_rev', '_updatedAt'))
})

it('refuses to report success when the exporter skips a missing file', async () => {
  const ds = await freshDataset('private')
  try {
    const {status} = await mutate(ds.name, ds.token, [
      {create: {_id: 'file-0123456789abcdef0123456789abcdef01234567-txt', _type: 'sanity.fileAsset', extension: 'txt', assetId: '0123456789abcdef0123456789abcdef01234567'}},
      {create: {_id: 'post', _type: 'post', title: 'Sample'}},
    ])
    expect(status).toBe(200)
    await expect(backup(where(ds), join(folder, 'missing.tar.gz'))).rejects.toThrow('It has 0 images and files, but the dataset has 1.')
  } finally {
    await ds.drop()
  }
})

it('brings back a scheduled post, into an empty dataset and over the original', async () => {
  const [from, to] = [await freshDataset(), await freshDataset()]
  try {
    const by = (ds) => clientFor(where(ds))
    await mutate(from.name, from.token, [{create: {_id: 'post', _type: 'post', title: 'Now'}}, {create: {_id: 'drafts.post', _type: 'post', title: 'Later'}}])
    const publishAt = new Date(Date.now() + 86_400_000).toISOString()
    await by(from).releases.create({releaseId: 'soon', metadata: {title: 'Soon', releaseType: 'scheduled', intendedPublishAt: publishAt}})
    await by(from).createVersion({baseId: 'drafts.post', releaseId: 'soon', publishedId: 'post'})
    await by(from).releases.schedule({releaseId: 'soon', publishAt})
    const file = join(folder, 'scheduled.tar.gz')
    await backup(where(from), file)
    const saved = await everything(from)
    expect(saved['_.releases.soon'].state).toBe('scheduled')

    const plain = (docs) => without(docs, '_rev', '_updatedAt', '_system')
    await restore(where(to), file)
    expect(plain(await everything(to))).toEqual(plain(saved))
    // Again: everything is there already.
    await restore(where(to), file)
    expect(plain(await everything(to))).toEqual(plain(saved))
    await mutate(from.name, from.token, [{patch: {id: 'post', set: {title: 'Spoiled'}}}])
    await restore(where(from), file, {replace: true})
    expect(plain(await everything(from))).toEqual(plain(saved))
  } finally {
    await from.drop()
    await to.drop()
  }
})
