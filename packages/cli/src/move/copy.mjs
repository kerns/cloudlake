// Compares two datasets and brings one up to date with the other. The source
// is a folder: Sanity's standard export, unpacked.
import {createHash} from 'node:crypto'
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {isDeepStrictEqual} from 'node:util'
import {sanityImport} from '@sanity/import'

const lines = (text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
const isAsset = ({_type}) => _type === 'sanity.imageAsset' || _type === 'sanity.fileAsset'

/** `image@file://./images/<name>.<ext>` → `image-<name>-<ext>`, or none. */
export function assetId(value) {
  const [, kind, name, extension] = /^(image|file)@file:\/\/\.\/(?:images|files)\/(.+)\.([a-z0-9]+)$/i.exec(value ?? '') ?? []
  return kind && `${kind}-${name}-${extension}`
}

/** A document of the export as it is in a dataset: files referenced by ID. */
export function settled(value) {
  if (Array.isArray(value)) return value.map(settled)
  if (!value || typeof value !== 'object') return value
  const {_sanityAsset, ...rest} = value
  const out = Object.fromEntries(Object.entries(rest).map(([name, one]) => [name, settled(one)]))
  const id = assetId(_sanityAsset)
  return id ? {...(Object.keys(out).length ? out : {_type: id.split('-', 1)[0]}), asset: {_type: 'reference', _ref: id}} : out
}

// The importer names array items and references that had no name, and every
// write changes these.
const VOLATILE = new Set(['_rev', '_updatedAt', '_system'])
export function same(before, after, top = true) {
  if (Array.isArray(before)) {
    return Array.isArray(after) && before.length === after.length && before.every((one, n) => same(one, after[n], false))
  }
  if (!before || typeof before !== 'object') return isDeepStrictEqual(before, after)
  if (!after || typeof after !== 'object' || Array.isArray(after)) return false
  const names = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const name of names) {
    if (top && VOLATILE.has(name)) continue
    if (!(name in before) && (name === '_key' || (name === '_type' && after[name] === 'reference'))) continue
    if (!same(before[name], after[name], false)) return false
  }
  return true
}

export function readExport(folder) {
  const listed = existsSync(join(folder, 'assets.json')) ? JSON.parse(readFileSync(join(folder, 'assets.json'), 'utf8')) : {}
  const files = ['images', 'files'].flatMap((kind) => (existsSync(join(folder, kind)) ? readdirSync(join(folder, kind)).map((name) => {
    const bytes = readFileSync(join(folder, kind, name))
    const sha1 = createHash('sha1').update(bytes).digest('hex')
    return {id: assetId(`${kind.slice(0, -1)}@file://./${kind}/${name}`), path: join(folder, kind, name), size: bytes.length, sha1, intact: name.startsWith(sha1)}
  }) : []))
  return {documents: lines(readFileSync(join(folder, 'data.ndjson'), 'utf8')), assets: listed, files}
}

/** Everything in a Cloudlake dataset, drafts included. */
export async function readDataset({url, token, dataset}) {
  const answer = await fetch(`${url}/v2025-02-19/data/export/${dataset}`, {headers: {authorization: `Bearer ${token}`}})
  if (!answer.ok) throw new Error(`Could not read the Cloudlake dataset. Status ${answer.status}: ${(await answer.text()).slice(0, 200)}`)
  return lines(await answer.text())
}

/**
 * What has to happen for `here` to match the export. `seen` holds, for each
 * document of an earlier import, its revision there and here: a document
 * edited here since is never overwritten or removed. `writing` are the
 * documents an import was busy with when it stopped.
 */
export function plan(source, here, seen = {}, writing = new Set()) {
  const ours = new Map(here.filter((doc) => !isAsset(doc)).map((doc) => [doc._id, doc]))
  const out = {add: [], update: [], remove: [], keep: [], equal: 0}
  const touched = (doc) => seen[doc._id]?.here !== doc._rev && !writing.has(doc._id)
  for (const doc of source.documents) {
    const mine = ours.get(doc._id)
    if (!mine) {
      // Gone here: deleted on purpose, unless the import never got to it.
      if (seen[doc._id] && seen[doc._id].there === doc._rev && !writing.has(doc._id)) out.keep.push({id: doc._id, why: 'deleted in Cloudlake'})
      else out.add.push(doc)
    } else if (same(settled(doc), mine)) out.equal += 1
    else if (writing.has(doc._id)) out.update.push(doc)
    else if (seen[doc._id]?.there === doc._rev) out.keep.push({id: doc._id, why: 'edited in Cloudlake'})
    else if (touched(mine)) out.keep.push({id: doc._id, why: 'edited in both places'})
    else out.update.push(doc)
  }
  const there = new Set(source.documents.map(({_id}) => _id))
  for (const [id, doc] of ours) {
    if (there.has(id) || !seen[id]) continue
    if (touched(doc)) out.keep.push({id, why: 'deleted in the original, edited in Cloudlake'})
    else out.remove.push(id)
  }
  const has = new Set(here.filter(isAsset).map(({_id}) => _id))
  out.files = source.files.filter(({id}) => !has.has(id))
  return out
}

export async function apply({add, update, remove, files}, {folder, assets, client, onProgress = () => {}}) {
  const documents = [...add, ...update]
  const warnings = []
  if (documents.length || files.length) {
    const done = await sanityImport(structuredClone(documents), {
      client, operation: 'createOrReplace', assetsBase: folder, assetMap: assets, onProgress,
      unreferencedAssets: files.map(({id, path}) => `${id.split('-', 1)[0]}#${pathToFileURL(path).href}`),
      releasesOperation: 'fail', variantsOperation: 'fail',
    })
    warnings.push(...done.warnings.map(({message}) => message))
  }
  for (let at = 0; at < remove.length; at += 100) {
    let batch = client.transaction()
    for (const id of remove.slice(at, at + 100)) batch = batch.delete(id)
    await batch.commit({visibility: 'sync'})
  }
  return warnings
}

/** Whether every document and file of the export is here, unchanged. */
export function prove(source, here) {
  const byId = new Map(here.map((doc) => [doc._id, doc]))
  const documents = source.documents.filter((doc) => !same(settled(doc), byId.get(doc._id))).map(({_id, _type}) => `${_type} ${_id}`)
  const files = source.files.filter(({id, size, sha1}) => byId.get(id)?.sha1hash !== sha1 || byId.get(id)?.size !== size).map(({id}) => id)
  const dangling = new Set()
  const walk = (value) => {
    if (!value || typeof value !== 'object') return
    if (typeof value._ref === 'string' && !value._weak && !value._dataset && !byId.has(value._ref)) dangling.add(value._ref)
    Object.values(value).forEach(walk)
  }
  here.forEach(walk)
  return {documents, files, dangling: [...dangling]}
}
