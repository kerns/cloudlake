import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll, beforeEach, describe, expect, it, vi} from 'vitest'
import {compare} from '../../packages/cli/src/deploy.mjs'
import {attach, studioHost, zoneOf} from '../../packages/cli/src/domains.mjs'
import {distance} from '../../packages/cli/src/main.mjs'
import {others} from '../../packages/cli/src/lakes.mjs'
import {setting} from '../../packages/cli/src/manage.mjs'
import {previewed} from '../../packages/cli/src/studio.mjs'

const root = join(import.meta.dirname, '../..')
const folder = mkdtempSync(join(tmpdir(), 'cloudlake-cli-'))
afterAll(() => rmSync(folder, {recursive: true, force: true}))
const run = (...args) => runWith({}, ...args)
const runWith = (env, ...args) => {
  const {status, stdout, stderr} = spawnSync(process.execPath, [join(root, 'packages/cli/bin/cloudlake.mjs'), ...args], {cwd: folder, encoding: 'utf8', env: {...process.env, CLOUDFLARE_API_TOKEN: 'none', NO_COLOR: '1', ...env}})
  return {status, stdout, stderr}
}

it('reads the website for the Preview from the files the Studio is built with', () => {
  const studio = mkdtempSync(join(folder, 'studio-'))
  expect(previewed(studio)).toBeUndefined()
  writeFileSync(join(studio, '.env'), 'SANITY_STUDIO_PREVIEW_URL=https://a.example\n')
  expect(previewed(studio)).toBe('https://a.example')
  writeFileSync(join(studio, '.env.production'), 'SANITY_STUDIO_PREVIEW_URL="https://b.example"\n')
  expect(previewed(studio)).toBe('https://b.example')
})

it('compares versions', () => {
  expect([compare('0.1.0', '0.1.0'), compare('0.9.0', '0.10.0'), compare('1.0.0', '0.9.9'), compare(undefined, '0.1.0')]).toEqual([0, -1, 1, -1])
})

it('counts how many letters differ', () => {
  expect([distance('list', 'list'), distance('list', 'lsit'), distance('open', 'opne'), distance('log', '')]).toEqual([0, 2, 2, 3])
})

it('tells an admin only about the Cloudlakes where they are an admin too', () => {
  const known = [['one', ['me@a.b', 'anna@a.b']], ['two', ['me@a.b']], ['three', ['client@a.b']]].map(([name, emails]) => ({title: name.toUpperCase(), emails, lake: {name, url: `https://${name}.example`}}))
  const seen = (n) => others(known, known[n].lake, known[n].emails)
  expect(seen(0)).toEqual([{email: 'me@a.b', name: 'TWO', url: 'https://two.example'}])
  expect(seen(1)).toEqual([{email: 'me@a.b', name: 'ONE', url: 'https://one.example'}])
  expect(seen(2)).toEqual([])
})

describe('without a terminal', () => {
  it('says what is missing and never waits', () => {
    const {status, stdout} = run('create', '--json')
    expect(status).toBe(2)
    expect(JSON.parse(stdout)).toMatchObject({missing: ['--name', '--region', '--yes']})
  })
  it('explains itself', () => {
    expect(run().stdout).toContain('npx cloudlake <command>')
    for (const name of ['create', 'import', 'connect', 'studio', 'list', 'open', 'status', 'log', 'query', 'people', 'keys', 'webhooks', 'ai', 'update', 'domain', 'export', 'remove']) {
      const {status, stdout, stderr} = run(name, '--help')
      expect([name, status, stderr]).toEqual([name, 0, ''])
      expect(stdout).toMatch(new RegExp(`^cloudlake ${name}\n\n\\S`))
    }
  })
  it('knows what people type, and says so when it does not', () => {
    expect(run('logs', '--help').stdout).toMatch(/^cloudlake log\n/)
    expect(run('opne')).toMatchObject({status: 2, stderr: expect.stringContaining('Did you mean open?')})
    expect(run('list', '--frob')).toMatchObject({status: 2, stderr: expect.stringContaining('npx cloudlake list --help')})
  })
})

describe('does not guess', () => {
  const there = {CLOUDLAKE_URL: 'https://acme.example.com', CLOUDLAKE_TOKEN: 'clt_none'}
  it('which Cloudlake is meant', () => {
    expect(runWith(there, 'people', '-c', 'staging')).toMatchObject({status: 2, stderr: expect.stringContaining('-c is staging')})
  })
  it('what an option means for a file', () => {
    for (const option of ['--check', '--private']) expect(runWith(there, 'import', 'x.tar.gz', option)).toMatchObject({status: 2, stderr: expect.stringContaining('does not work with a file')})
    expect(runWith(there, 'import', 'x.tar.gz', 'production', '--to', 'staging')).toMatchObject({status: 2, stderr: expect.stringContaining('production and staging')})
  })
})

it('a setting is added or replaced, and the rest of the file stays', () => {
  const file = join(folder, '.env.local')
  writeFileSync(file, 'A=1\nCLOUDLAKE_URL=old\nB=$&2')
  setting(file, 'CLOUDLAKE_URL', 'https://a.b?$&')
  setting(file, 'NEW', '3')
  expect(readFileSync(file, 'utf8')).toBe('A=1\nCLOUDLAKE_URL=https://a.b?$&\nB=$&2\nNEW=3\n')
})

describe('an address of your own', () => {
  const zones = [{id: 'z1', name: 'example.com', status: 'active'}, {id: 'z2', name: 'deep.example.com', status: 'active'}, {id: 'z3', name: 'new.example', status: 'pending', to: ['a.ns', 'b.ns']}]
  it('belongs to the nearest domain that is active', () => {
    expect(zoneOf('cms.example.com', zones).id).toBe('z1')
    expect(zoneOf('cms.deep.example.com', zones).id).toBe('z2')
    expect(() => zoneOf('example.com', zones)).toThrow('Use a subdomain')
    expect(() => zoneOf('cms.badexample.com', zones)).toThrow('not in this Cloudflare account')
    expect(() => zoneOf('cms.new.example', zones)).toThrow('a.ns and b.ns')
    expect(() => zoneOf('https://cms.example.com', zones)).toThrow('is not an address')
    expect(studioHost('cms.example.com')).toBe('cms-studio.example.com')
  })

  // Cloudflare, as far as addresses go.
  const asked = []
  let state
  beforeEach(() => {
    asked.length = 0
    state = {domains: [], conflicting: []}
    vi.stubEnv('CLOUDFLARE_API_TOKEN', 'none')
    vi.stubGlobal('fetch', async (url, {method, body}) => {
      asked.push({method, path: new URL(url).pathname, body: body && JSON.parse(body)})
      const result = url.includes('changeset') ? {conflicting: state.conflicting} : method === 'PUT' ? {} : state.domains
      return Response.json({success: true, result})
    })
  })
  afterAll(() => vi.unstubAllGlobals())
  const changed = () => asked.filter(({method}) => method === 'PUT')

  it('is added without replacing anything', async () => {
    state.domains = [{hostname: 'old.example.com', service: 'acme', zone_id: 'z1'}, {hostname: 'shop.example.com', service: 'shop', zone_id: 'z1'}]
    await attach({id: 'a'}, 'acme', 'cms.example.com', zones)
    expect(changed().map(({body}) => body)).toEqual([{
      override_scope: true, override_existing_origin: false, override_existing_dns_record: false,
      origins: [{hostname: 'old.example.com', zone_id: 'z1'}, {hostname: 'cms.example.com', zone_id: 'z1'}],
    }])
  })
  it('is refused when something is there already', async () => {
    state.domains = [{hostname: 'shop.example.com', service: 'shop', zone_id: 'z1'}]
    await expect(attach({id: 'a'}, 'acme', 'shop.example.com', zones)).rejects.toThrow('belongs to the Worker shop')
    state.conflicting = [{hostname: 'www.example.com'}]
    await expect(attach({id: 'a'}, 'acme', 'www.example.com', zones)).rejects.toThrow('already has a DNS record')
    expect(changed()).toEqual([])
  })
  it('is left alone when it is there', async () => {
    state.domains = [{hostname: 'cms.example.com', service: 'acme', zone_id: 'z1'}]
    await attach({id: 'a'}, 'acme', 'cms.example.com', zones)
    expect(asked).toHaveLength(1)
  })
})
