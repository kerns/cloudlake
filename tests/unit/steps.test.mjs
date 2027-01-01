// How the storage of a dataset changes between versions, in a real Durable Object, and
// that what was released stays as it was.
import {createHash} from 'node:crypto'
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll, beforeAll, expect, it} from 'vitest'
import {createTestHarness} from 'wrangler'

const root = join(import.meta.dirname, '../..')
const dir = mkdtempSync(join(tmpdir(), 'cloudlake-steps-'))

// Each request stands for the object waking up under a version that knows these steps.
writeFileSync(join(dir, 'lab.ts'), `
import {DurableObject} from 'cloudflare:workers'
import {takeSteps} from '${join(root, 'packages/server/src/steps')}'
const STEPS = {
  one: (sql) => { sql.exec('CREATE TABLE docs (id TEXT)'); sql.exec("INSERT INTO docs VALUES ('made by one')") },
  two: (sql) => sql.exec('ALTER TABLE docs ADD COLUMN size INTEGER DEFAULT 7'),
  broken: (sql) => { sql.exec('DELETE FROM docs'); sql.exec('NONSENSE') },
}
export class Lab extends DurableObject {
  async fetch(request) {
    let usable, error
    try { usable = takeSteps(this.ctx.storage, (await request.json()).map((name) => STEPS[name])) } catch (caught) { error = String(caught) }
    const all = (query) => this.ctx.storage.sql.exec(query).toArray()
    return Response.json({usable, error, had: all('SELECT taken FROM steps')[0]?.taken, docs: all('SELECT * FROM docs')})
  }
}
export default {fetch: (request, env) => env.LAB.getByName(new URL(request.url).pathname).fetch(request)}
`)
const harness = createTestHarness({root, workers: [
  {config: {name: 'lab', main: join(dir, 'lab.ts'), compatibility_date: '2026-12-01', durable_objects: {bindings: [{name: 'LAB', class_name: 'Lab'}]}, migrations: [{tag: 'v1', new_sqlite_classes: ['Lab']}]}},
  {configPath: 'packages/server/wrangler.jsonc'},
]})
const wake = async (object, ...steps) => (await harness.fetch(`/${object}`, {method: 'POST', body: JSON.stringify(steps)})).json()
beforeAll(() => harness.listen(), 60_000)
afterAll(async () => { await harness.close(); rmSync(dir, {recursive: true, force: true}) })

it('takes each step once, and a new one on top of the content that is there', async () => {
  expect(await wake('a', 'one')).toEqual({usable: true, had: 1, docs: [{id: 'made by one'}]})
  expect(await wake('a', 'one')).toMatchObject({had: 1, docs: [{}]})
  expect(await wake('a', 'one', 'two')).toEqual({usable: true, had: 2, docs: [{id: 'made by one', size: 7}]})
})

it('changes nothing when a step fails, and takes it when it is repaired', async () => {
  await wake('b', 'one')
  expect(await wake('b', 'one', 'broken')).toMatchObject({error: expect.stringContaining('NONSENSE'), had: 1, docs: [{id: 'made by one'}]})
  expect(await wake('b', 'one', 'two')).toMatchObject({usable: true, had: 2, docs: [{size: 7}]})
})

it('touches nothing after a newer version was here', async () => {
  const newer = await wake('c', 'one', 'two')
  expect(await wake('c', 'one')).toEqual({...newer, usable: false})
})

it('a dataset of 0.1.4 goes on, and one that a newer Cloudlake changed is refused as it is', async () => {
  const server = harness.getWorker(JSON.parse(readFileSync(join(root, 'packages/server/wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '')).name)
  const {DATASET} = await server.getEnv()
  const caller = {api: 'vX', identity: null, publicOnly: false, noAccess: false, project: 'notes', dataset: 'production'}
  const ask = async (path, body) => {
    const answer = await DATASET.getByName('ds').fetch(`https://dataset${path}`, {method: 'POST', body: JSON.stringify({...caller, ...body})})
    return {status: answer.status, text: await answer.text()}
  }
  const write = (id) => ask('/commit', {author: 'test', actions: false, returnIds: false, returnDocuments: false, autoGenerateArrayKeys: false, dryRun: false, body: JSON.stringify({mutations: [{create: {_id: id, _type: 'post'}}]})})
  const ids = async () => JSON.parse((await ask('/query', {query: '*[_type == "post"]._id', params: {}, returnQuery: false})).text).result
  const {exec} = await server.getDurableObjectStorage('DATASET', {name: 'ds'})
  const sleep = () => server.evictDurableObject('DATASET', {name: 'ds'})

  expect((await write('first')).status).toBe(200)
  const [{taken}] = await exec('SELECT taken FROM steps')
  await exec('DROP TABLE steps')
  await sleep()
  expect(await ids()).toEqual(['first'])
  expect(await exec('SELECT taken FROM steps')).toEqual([{taken}])

  await exec('UPDATE steps SET taken = ?', taken + 1)
  await sleep()
  for (const refused of [await write('second'), await ask('/query', {query: '*', params: {}, returnQuery: false})]) expect(refused).toEqual({status: 503, text: expect.stringContaining('npx cloudlake@latest update')})
  await exec('UPDATE steps SET taken = ?', taken)
  await sleep()
  expect(await ids()).toEqual(['first'])
}, 60_000)

// Databases have had these. Wrangler would not run a changed one again, so a change is a new file.
it('leaves the released changes of the database as they are', () => {
  const dir = join(root, 'packages/server/migrations')
  const sums = Object.fromEntries(readdirSync(dir).map((name) => [name, createHash('sha256').update(readFileSync(join(dir, name))).digest('hex').slice(0, 16)]))
  expect(sums).toEqual({'0001_init.sql': 'b270780d27c5f2d2'})
})
