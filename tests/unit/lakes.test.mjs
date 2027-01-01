// How the commands talk to a Cloudlake, with Cloudflare and the server played by a few lines.
import {createHash} from 'node:crypto'
import {afterEach, expect, it, vi} from 'vitest'

const keys = new Set()
let version = '0.1.0'
vi.mock('../../packages/cli/src/cloudflare.mjs', () => ({
  login: async () => ({email: 'ada@example.com', accounts: [{id: 'a1', name: 'Acme'}]}), wantedAccount: () => undefined, chooseAccount: async () => ({id: 'a1', name: 'Acme'}),
  async cloudflare(path, {body} = {}) {
    if (path.includes('/durable_objects/')) return [{class: 'Dataset', script: 'notes'}, {class: 'Log', script: 'notes'}]
    if (path.endsWith('/workers/scripts')) return [{id: 'notes'}]
    if (path.endsWith('/workers/subdomain')) return {subdomain: 'acme'}
    if (path.endsWith('/workers/domains')) return []
    if (path.endsWith('/settings')) return {bindings: [{type: 'd1', name: 'DB', id: 'd1'}, {type: 'r2_bucket', name: 'MEDIA', bucket_name: 'notes-media'}, {type: 'plain_text', name: 'PROJECT_ID', text: 'notes'}, {type: 'plain_text', name: 'CLOUDLAKE_VERSION', text: version}]}
    if (body?.sql.startsWith('INSERT INTO sessions')) keys.add(body.params[0])
    return [{results: body?.sql.includes('FROM users') ? [{id: 'u1', name: 'Ada', email: 'ada@example.com'}] : []}]
  },
}))

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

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
