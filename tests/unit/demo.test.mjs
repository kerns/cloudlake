// The demo website: its settings for somebody's Cloudlake, and its content.
import {readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {expect, it} from 'vitest'
import {settingsFor} from '../../packages/cli/src/demo.mjs'
import * as content from '../../examples/website/content/content.mjs'
import {seed} from '../../examples/website/seed.mjs'
import {address, facts, rich} from '../../examples/website/src/parts.js'
import {draw} from '../../examples/website/src/sections.js'

const website = join(import.meta.dirname, '../../examples/website')

it('is set to the Cloudlake it is for, and says whose it is', () => {
  const text = readFileSync(join(website, 'wrangler.jsonc'), 'utf8')
  const made = JSON.parse(settingsFor(text, {name: 'acme-website', account: 'a1', url: 'https://cms.acme.com', project: 'acme', of: 'acme'}).replace(/^\s*\/\/.*$/gm, ''))
  expect(made).toMatchObject({name: 'acme-website', account_id: 'a1', vars: {API_URL: 'https://cms.acme.com', PROJECT_ID: 'acme', DATASET: 'production', CLOUDLAKE_WEBSITE_OF: 'acme'}})
  expect(() => settingsFor('{}', {})).toThrow('The demo website has changed')
})

it('adds content whose references and pictures all exist, and leaves settings that are there', async () => {
  const made = new Map()
  const sent = []
  const changes = {createOrReplace: (one) => made.set(one._id, one), createIfNotExists: (one) => made.set(one._id, one), commit: async () => {}}
  const client = {assets: {upload: async (_, bytes, {filename}) => { sent.push(filename); return {_id: `image-${filename}`} }}, transaction: () => changes}
  expect(await seed(client)).toEqual({documents: made.size, pictures: sent.length})
  // What the help of `cloudlake demo` promises.
  expect([content.notes.length, content.lakes.length, content.pages.length]).toEqual([10, 6, 3])
  const all = [...made.values()]
  const walk = (value) => (value && typeof value === 'object' ? [value, ...Object.values(value).flatMap(walk)] : [])
  const parts = all.flatMap(walk)
  for (const {_ref} of parts.filter((one) => one._type === 'reference')) expect(_ref.startsWith('image-') || made.has(_ref), _ref).toBe(true)
  expect(parts.filter((one) => one._type === 'image' && !(one.alt && one.asset._ref))).toEqual([])
  expect(all.map(({_id}) => _id).filter((id) => !id.startsWith('sample-'))).toEqual(['settings'])
  // No picture that nobody sees.
  expect(readdirSync(join(website, 'content/photos')).filter((name) => !sent.includes(name))).toEqual([])
  // Each place in the menu is there.
  const paths = new Set(['/notes', '/lakes', ...content.pages.map(({slug}) => `/${slug}`)])
  expect(content.settings.menu.filter(([, path]) => !paths.has(path))).toEqual([])
})

it('shows what is in the content as text, and links only to pages and websites', () => {
  expect(['/lakes', 'https://example.com/a?b=1&c', 'mailto:a@example.com'].map(address)).toEqual(['/lakes', 'https://example.com/a?b=1&#38;c', 'mailto:a@example.com'])
  expect(['//example.com', '/\\example.com', 'javascript:alert(1)', ' javascript:alert(1)', 'http://example.com', '', undefined].map(address)).toEqual(['', '', '', '', '', '', ''])
  expect(facts([['Depth', '<img src=x>', 'm'], ['Area', 1200, 'ha'], ['Surveyed', undefined, 'date']])).toBe('<dl class="facts"><div><dt>Depth</dt><dd>&#60;img src=x&#62; m</dd></div><div><dt>Area</dt><dd>1,200 ha</dd></div></dl>')
  const block = (style, text) => ({_type: 'block', _key: style, style, markDefs: [], children: [{_type: 'span', _key: 'a', marks: [], text}]})
  expect(rich([block('h1', 'One'), block('h2', '')])).toBe('<h2>One</h2>')
  expect(draw([{_type: 'hero', heading: 'Hello', linkText: 'Go', linkPath: 'javascript:alert(1)'}, {_type: 'textImage'}, {_type: 'unknown'}])).not.toMatch(/href|beside/)
})

it('lists a type that somebody adds to the Studio, without being told about it', async () => {
  const {structure} = await import('../../examples/studio/structure.ts')
  const types = ['settings', 'page', 'post', 'event', 'lake', 'author', 'category', 'media.tag']
  const item = (id) => ({getId: () => id})
  const chain = (own = {}) => new Proxy(own, {get: (at, name) => at[name] ?? ((value) => chain({...at, ...(name === 'id' && {getId: () => value}), ...(name === 'items' && {all: value})}))})
  const S = {list: chain, listItem: chain, document: chain, divider: () => item('-'), documentTypeListItem: item, documentTypeListItems: () => types.map(item)}
  expect(structure(S).all.map((one) => one.getId())).toEqual(['page', 'post', 'lake', 'event', '-', 'author', 'category', '-', 'settings'])
})
