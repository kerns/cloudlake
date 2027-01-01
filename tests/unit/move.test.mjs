import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {afterAll, describe, expect, it} from 'vitest'
import {connect} from '../../packages/server/connect/cloudlake.mjs'
import {plan, prove, same, settled} from '../../packages/cli/src/move/copy.mjs'
import {planWebhooks} from '../../packages/cli/src/move/webhooks.mjs'
import {before, readProject} from '../../packages/cli/src/move/project.mjs'

const folders = []
const project = (files) => {
  const folder = mkdtempSync(join(tmpdir(), 'cloudlake-move-'))
  folders.push(folder)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, name)), {recursive: true})
    writeFileSync(join(folder, name), typeof text === 'string' ? text : JSON.stringify(text))
  }
  return readProject(folder)
}
afterAll(() => folders.forEach((folder) => rmSync(folder, {recursive: true})))

describe('reading a project', () => {
  it('stops at a generation too old, and only there', () => {
    const versions = (sanity) => project({'package.json': {dependencies: {sanity}}})
    expect(versions('^3.62.1').old).toMatchObject([{name: 'sanity', version: '^3.62.1', oldest: 6, current: 7}])
    expect(versions('5.31.2').old).toHaveLength(1)
    expect(versions('^6.2.0')).toMatchObject({old: [], untested: [{name: 'sanity', tested: '6.27.0'}]})
    for (const recent of ['6.27.0', '^7.1.0', '~8.0.0', 'latest']) expect(versions(recent)).toMatchObject({old: [], untested: []})
  })
  it('compares versions by number', () => {
    expect(before('6.9.0', '6.27.0')).toBe(true)
    expect(before('6.27.0', '6.27.0')).toBe(false)
    expect(before('10.0.0', '9.9.9')).toBe(false)
  })
  it('finds the project and the lines to change, and tells no secrets', () => {
    const found = project({
      'package.json': {dependencies: {'@sanity/assist': '7.0.0'}},
      '.env.local': 'NEXT_PUBLIC_SANITY_PROJECT_ID="abc12345"\nNEXT_PUBLIC_SANITY_DATASET=staging\nSANITY_TOKEN=skVerySecret\n',
      'lib/client.ts': "import {createClient} from '@sanity/client'\nexport const client = createClient({projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID})\n",
      'next.config.js': "// cdn.sanity.io\nmodule.exports = {images: {remotePatterns: [{hostname: 'cdn.sanity.io'}]}}\n",
      'node_modules/x/index.js': "createClient({projectId: 'zzz99999'})",
    })
    expect(found).toMatchObject({project: 'abc12345', projects: ['abc12345'], dataset: 'staging', plugins: [{name: '@sanity/assist'}]})
    expect(found.changes.map(({file, line, kind}) => `${file}:${line} ${kind}`).sort()).toEqual(['lib/client.ts:2 client', 'next.config.js:2 address'])
    expect(JSON.stringify(found)).not.toContain('Secret')
  })
})

describe('comparing', () => {
  const picture = {_sanityAsset: 'image@file://./images/0a1b-20x10.png'}
  it('knows a file by its reference', () => {
    expect(settled({photo: picture, body: [{_type: 'image', alt: 'x', ...picture}]})).toEqual({
      photo: {_type: 'image', asset: {_type: 'reference', _ref: 'image-0a1b-20x10-png'}},
      body: [{_type: 'image', alt: 'x', asset: {_type: 'reference', _ref: 'image-0a1b-20x10-png'}}],
    })
  })
  it('allows what a write adds, and nothing else', () => {
    expect(same({_id: 'a', _rev: '1', list: [{t: 1}], to: {_ref: 'b'}}, {_id: 'a', _rev: '2', list: [{_key: 'k', t: 1}], to: {_type: 'reference', _ref: 'b'}})).toBe(true)
    expect(same({list: [1, 2]}, {list: [2, 1]})).toBe(false)
    expect(same({a: 1}, {a: 1, b: 2})).toBe(false)
    expect(same({a: 1, b: null}, {a: 1})).toBe(false)
    expect(same({a: {_rev: '1'}}, {a: {_rev: '2'}})).toBe(false)
  })
})

describe('a later import', () => {
  const doc = (_id, _rev, title) => ({_id, _type: 'post', _rev, title})
  const run = (there, here, seen, writing) => {
    const {add, update, remove, keep, equal} = plan({documents: there, files: []}, here, seen, new Set(writing))
    return {add: add.map(({_id}) => _id), update: update.map(({_id}) => _id), remove, keep: keep.map(({why}) => why), equal}
  }
  const nothing = {add: [], update: [], remove: [], keep: [], equal: 0}
  const seen = {a: {there: 's1', here: 'l1'}}

  it('brings what is new, changed and deleted at Sanity', () => {
    expect(run([doc('a', 's1', 'A')], [], {})).toEqual({...nothing, add: ['a']})
    expect(run([doc('a', 's1', 'A')], [doc('a', 'l1', 'A')], seen)).toEqual({...nothing, equal: 1})
    expect(run([doc('a', 's2', 'New')], [doc('a', 'l1', 'A')], seen)).toEqual({...nothing, update: ['a']})
    expect(run([], [doc('a', 'l1', 'A')], seen)).toEqual({...nothing, remove: ['a']})
  })
  it('never touches what was edited or made here', () => {
    expect(run([doc('a', 's1', 'A')], [doc('a', 'l2', 'Mine')], seen).keep).toEqual(['edited in Cloudlake'])
    expect(run([doc('a', 's2', 'New')], [doc('a', 'l2', 'Mine')], seen)).toEqual({...nothing, keep: ['edited in both places']})
    expect(run([], [doc('a', 'l2', 'Mine')], seen)).toEqual({...nothing, keep: ['deleted in the original, edited in Cloudlake']})
    expect(run([doc('a', 's1', 'A')], [], seen)).toEqual({...nothing, keep: ['deleted in Cloudlake']})
    expect(run([], [doc('own', 'l1', 'Mine')], {})).toEqual(nothing)
    expect(run([doc('a', 's1', 'A')], [doc('a', 'l1', 'Mine')], {})).toEqual({...nothing, keep: ['edited in both places']})
  })
  it('goes on where it stopped', () => {
    expect(run([doc('a', 's1', 'A')], [doc('a', 'l1', 'half')], {}, ['a'])).toEqual({...nothing, update: ['a']})
    expect(run([doc('a', 's2', 'New')], [doc('a', 'l5', 'half')], seen, ['a'])).toEqual({...nothing, update: ['a']})
  })
  it('reports what did not arrive', () => {
    const files = [{id: 'image-1-1x1-png', size: 5, sha1: 'f'}]
    const here = [doc('a', 'l1', 'Other'), {_id: 'b', _type: 'post', _rev: 'x', to: {_ref: 'gone'}}, {_id: 'image-1-1x1-png', _type: 'sanity.imageAsset', size: 4, sha1hash: 'f'}]
    expect(prove({documents: [doc('a', 's1', 'A')], files}, here)).toEqual({documents: ['post a'], files: ['image-1-1x1-png'], dangling: ['gone']})
  })
})

it('one setting chooses between Sanity and Cloudlake', () => {
  expect(connect(undefined)).toMatchObject({client: {}, image: {}, imageHost: 'cdn.sanity.io'})
  expect(connect('').studio()).toEqual({})
  const {client, image, imageHost, studio} = connect('https://shop.me.workers.dev/')
  expect(client).toEqual({projectId: 'shop', apiHost: 'https://shop.me.workers.dev', useProjectHostname: false, useCdn: false})
  expect([image.baseUrl, imageHost]).toEqual(['https://shop.me.workers.dev', 'shop.me.workers.dev'])
  expect(studio((options) => options)).toMatchObject({projectId: 'shop', apiHost: 'https://me.workers.dev'})
})

describe('webhooks', () => {
  const hook = {
    type: 'document', id: 'x', name: 'Site', dataset: 'production', url: 'https://example.com/hook', apiVersion: 'v2021-03-25', httpMethod: 'POST',
    rule: {on: ['create'], filter: '_type == "post"', projection: null}, includeDrafts: false, headers: {a: 'b'}, secret: 's', isDisabled: false, isDisabledByUser: false,
  }
  it('come along switched off, for the dataset that was copied', () => {
    const {make, unsigned, skip} = planWebhooks([
      hook, {...hook, name: 'All', dataset: '*', secret: null}, {...hook, name: 'Staging', dataset: 'staging'}, {...hook, name: 'Old', type: 'transaction', rule: undefined}, {...hook, name: 'KNOWN'},
    ], {dataset: 'production', to: 'copy', existing: [{name: 'known'}]})
    expect(make.map(({name, dataset, isDisabledByUser}) => [name, dataset, isDisabledByUser])).toEqual([['Site', 'copy', true], ['All', 'copy', true]])
    expect(make[0]).toMatchObject({url: hook.url, secret: 's', headers: {a: 'b'}, rule: {on: ['create'], filter: '_type == "post"'}})
    expect(make[0].rule).not.toHaveProperty('projection')
    expect(unsigned).toEqual(['All'])
    expect(skip.map(({name}) => name)).toEqual(['Staging', 'Old', 'KNOWN'])
  })
})
