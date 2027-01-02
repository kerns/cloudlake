// How the commands talk to a Cloudlake, with Cloudflare and the server played by a few lines.
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, expect, it, vi} from 'vitest'

const keys = new Set()
const own = mkdtempSync(join(tmpdir(), 'cloudlake-home-'))
const asked = []
let version = '0.1.0'
vi.mock('../../packages/cli/src/cloudflare.mjs', () => ({
  home: (...path) => join(own, ...path),
  login: async () => (asked.push('login'), {email: 'ada@example.com', accounts: [{id: 'a1', name: 'Acme'}]}), wantedAccount: () => undefined, chooseAccount: async () => ({id: 'a1', name: 'Acme'}),
  async cloudflare(path, {body} = {}) {
    asked.push(path)
    if (path.includes('/gone/')) throw new Error('This Worker does not exist')
    if (path.includes('/durable_objects/')) return [{class: 'Dataset', script: 'notes'}, {class: 'Log', script: 'notes'}]
    if (path.endsWith('/workers/scripts')) return [{id: 'notes'}]
    if (path.endsWith('/workers/subdomain')) return {subdomain: 'acme'}
    if (path.endsWith('/workers/domains')) return []
    if (path.endsWith('/settings')) return {bindings: [{type: 'd1', name: 'DB', id: 'd1'}, {type: 'r2_bucket', name: 'MEDIA', bucket_name: 'notes-media'}, {type: 'plain_text', name: 'PROJECT_ID', text: 'notes'}, {type: 'plain_text', name: 'CLOUDLAKE_VERSION', text: version}]}
    if (body?.sql.startsWith('INSERT INTO sessions')) keys.add(body.params[0])
    return [{results: body?.sql.includes('FROM users') ? [{id: 'u1', name: 'Ada', email: 'ada@example.com'}] : []}]
  },
}))

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); rmSync(join(own, 'places.json'), {force: true}) })

it('goes on with a new key when somebody chooses a password meanwhile, which signs everything else out', async () => {
  const {call} = await import('../../packages/cli/src/lakes.mjs')
  const asked = []
  vi.stubGlobal('fetch', async (url, {method, headers}) => {
    const key = headers.authorization.slice('Bearer '.length)
    const ok = keys.has(createHash('sha256').update(key).digest('hex'))
    asked.push([method, ok])
    return Response.json(ok ? {fine: true} : {message: 'Session not found'}, {status: ok ? 200 : 401})
  })
  expect(await call('/v1/datasets')).toEqual({fine: true})
  keys.clear()
  expect(await call('/v1/projects/notes/cors', 'POST', {origin: 'https://studio.example.com'})).toEqual({fine: true})
  expect(asked).toEqual([['GET', true], ['POST', false], ['POST', true]])
  expect(keys.size).toBe(1)
})

it('leaves a server alone that is newer than the command', async () => {
  version = '99.0.0'
  const {call} = await import('../../packages/cli/src/lakes.mjs')
  await expect(call('/v1/datasets')).rejects.toThrow(/notes has version 99\.0\.0.*npx cloudlake@latest/)
  expect(keys.size).toBe(1)
})

it('goes straight to one it knows, asks what it is like now, and searches when it is not there any more', async () => {
  version = '0.1.0'
  const fresh = async (wanted) => { vi.resetModules(); asked.length = 0; return (await import('../../packages/cli/src/lakes.mjs')).pick(wanted) }
  const searched = () => asked.includes('login') || asked.some((path) => path.includes('/durable_objects/'))
  expect((await fresh('notes')).version).toBe('0.1.0')
  expect(searched()).toBe(true)

  version = '0.1.1'
  expect(await fresh('notes')).toMatchObject({version: '0.1.1', url: 'https://notes.acme.workers.dev', account: {id: 'a1'}})
  expect(searched()).toBe(false)
  await fresh('https://notes.acme.workers.dev')
  expect(searched()).toBe(false)

  const file = join(own, 'places.json')
  const known = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({...known, places: [...known.places, {name: 'gone', account: {id: 'a1', name: 'Acme'}, subdomain: 'acme', at: []}]}))
  await expect(fresh('gone')).rejects.toThrow(/There is no Cloudlake "gone"/)
  writeFileSync(file, JSON.stringify({...known, time: Date.now() - 25 * 3_600_000}))
  await fresh('notes')
  expect(searched()).toBe(true)
})

it('finds the project of a folder, and leaves -c out of its advice there', async () => {
  const {localProject} = await import('../../packages/cli/src/places.mjs')
  const {which} = await import('../../packages/cli/src/lakes.mjs')
  const folder = join(own, 'work', 'the-lakes')
  for (const part of ['website', 'studio/schema']) mkdirSync(join(folder, part), {recursive: true})
  writeFileSync(join(folder, 'dev.mjs'), '')
  writeFileSync(join(folder, 'studio/sanity.config.ts'), '')
  writeFileSync(join(folder, 'studio/.env'), 'SANITY_STUDIO_CLOUDLAKE_URL=https://notes.acme.workers.dev\n')
  for (const from of [folder, join(folder, 'website'), join(folder, 'studio'), join(folder, 'studio/schema')]) expect(localProject(from)).toEqual({folder, address: 'https://notes.acme.workers.dev'})
  // Above it, only somebody who starts it means it.
  expect(localProject(join(own, 'work'))).toBeUndefined()
  expect(localProject(join(own, 'work'), {inside: true})?.folder).toBe(folder)

  const lake = {name: 'notes', url: 'https://cms.example.com', workersUrl: 'https://notes.acme.workers.dev'}
  const cwd = vi.spyOn(process, 'cwd')
  cwd.mockReturnValue(folder)
  expect(which(lake)).toBe('')
  expect(which({...lake, name: 'other', workersUrl: 'https://other.acme.workers.dev'})).toBe(' -c other')
  cwd.mockReturnValue(join(own, 'work'))
  expect(which(lake)).toBe(' -c notes')
  expect(which({...lake, only: true})).toBe('')
  cwd.mockRestore()
})

it('says that a project runs only when its process is there and its addresses answer', async () => {
  const {running} = await import('../../packages/cli/src/places.mjs')
  const folder = join(own, 'running')
  mkdirSync(join(folder, 'node_modules'), {recursive: true})
  expect(await running(folder)).toBeUndefined()
  const server = createServer().listen(0, 'localhost')
  await new Promise((resolve) => server.on('listening', resolve))
  const note = (pid) => writeFileSync(join(folder, 'node_modules/.cloudlake-dev.json'), JSON.stringify({pid, studio: `http://localhost:${server.address().port}`}))
  note(process.pid)
  expect(await running(folder)).toMatchObject({pid: process.pid})
  note(2 ** 30)
  expect(await running(folder)).toBeUndefined()
  // Left behind by a crash, and another program has the number now.
  note(process.pid)
  await new Promise((resolve) => server.close(resolve))
  expect(await running(folder)).toBeUndefined()
})
