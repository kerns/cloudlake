import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, expect, it, vi} from 'vitest'
import {notices} from '../../packages/cli/src/notices.mjs'
import {ownPage} from '../../packages/cli/src/studio-page.mjs'

const dirs = []
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'cloudlake-notices-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'index.html'), '<html><head><script src="https://core.sanity-cdn.com/bridge.js"></script></head><body></body></html>')
  return dir
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, {recursive: true, force: true})
})

it('preserves licence text, adds versioned supplemental notices and flags unknown versions', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const text = notices([
    {name: '@pierre/patches', version: '0.0.1', text: 'Original licence'},
    {name: '@sanity/sdk', version: '3.22.0', identifier: 'MIT'},
    {name: '@sanity/sdk', version: '99.0.0', identifier: 'MIT'},
  ])
  expect(text).toContain('Original licence')
  expect(text).toContain('jsdiff')
  expect(text).toContain('MIT © Sanity.io')
  expect(text).toContain('No licence text found for @sanity/sdk@99.0.0')
  expect(warn).toHaveBeenCalledOnce()
})

it('links the notices and leaves the inventory intact', () => {
  const dir = fixture()
  const html = readFileSync(join(dir, 'index.html'))
  const json = JSON.stringify([{name: 'sample', version: '1', text: 'Example copyright'}])
  const file = join(dir, 'cloudlake-licenses.json')
  writeFileSync(file, json)
  ownPage(dir, dir, 'https://cms.example.com')
  expect(readFileSync(file, 'utf8')).toBe(json)
  expect(readFileSync(join(dir, 'index.html'))).toEqual(html)
  expect(readFileSync(join(dir, '_headers'), 'utf8')).toContain('Link: </cloudlake-notices.txt>; rel="license"')
  expect(readFileSync(join(dir, 'cloudlake-notices.txt'), 'utf8')).toContain('Example copyright')
})

it('does not silently replace a site owner’s licence file', () => {
  const dir = fixture()
  const file = join(dir, 'cloudlake-notices.txt')
  writeFileSync(file, 'Keep this')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(() => ownPage(dir, dir, 'https://cms.example.com')).toThrow(/EEXIST/)
  expect(readFileSync(file, 'utf8')).toBe('Keep this')
  expect(warn).toHaveBeenCalledOnce()
})

it('lets a Studio show pictures that were uploaded to another address of the same server', () => {
  const dir = fixture()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  ownPage(join(import.meta.dirname, '../../packages/cli/starter'), dir, 'https://cms.example.com', '', ['https://cms.example.com', 'https://lake.acme.workers.dev', undefined])
  const policy = /Content-Security-Policy: (.+)/.exec(readFileSync(join(dir, '_headers'), 'utf8'))[1]
  expect(policy).toContain("img-src 'self' blob: data: https://cms.example.com https://lake.acme.workers.dev;")
  expect(policy).toContain('wss://cms.example.com;')
  expect(policy).not.toContain('{')
})
