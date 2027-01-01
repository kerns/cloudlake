// cloudlake query, against the running server, as an agent without access to Cloudflare uses it.
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {afterAll, beforeAll, expect, it} from 'vitest'
import {api, freshDataset, mutate, project, root} from '../support/api.mjs'

let ds
beforeAll(async () => {
  ds = await freshDataset()
  await mutate(ds.name, ds.token, [{create: {_id: 'one', _type: 'post', title: 'One'}}, {create: {_id: 'drafts.two', _type: 'post', title: 'Two'}}])
})
afterAll(() => ds?.drop())

const run = (args, input) => spawnSync(process.execPath, [join(root, 'packages/cli/bin/cloudlake.mjs'), 'query', '-d', ds.name, ...args], {
  encoding: 'utf8', input, env: {...process.env, CLOUDLAKE_URL: api, CLOUDLAKE_TOKEN: ds.token, CLOUDLAKE_PROJECT: project, CLOUDLAKE: ''},
})
const said = (...args) => JSON.parse(run(args).stdout)

it('prints the result, of what is published unless told otherwise', () => {
  const titles = '*[_type == "post"] | order(title).title'
  expect(said(titles)).toEqual(['One'])
  expect(said(titles, '--perspective', 'drafts')).toEqual(['One', 'Two'])
  expect(said(titles, '--json')).toMatchObject({result: ['One'], ms: expect.any(Number)})
  expect(JSON.parse(run(['-'], 'count(*)').stdout)).toBe(1)
})

it('takes parameters as JSON or as text', () => {
  expect(said('[$a, $b, $c]', '-p', 'a=5', '-p', 'b="5"', '--param', 'c=x=y z')).toEqual([5, '5', 'x=y z'])
  expect(run(['1', '-p', '5=1']).status).toBe(2)
})

it('shows the plan, and why a query is wrong', () => {
  expect(run(['*[_type == "post"]', '--explain']).stdout).toContain('INDEX documents_type')
  const wrong = run(['*[_type == ]'])
  expect(wrong.status).toBe(1)
  // The client of Sanity draws the mark one place too early. The number is right.
  expect(wrong.stderr).toMatch(/> 1 \| \*\[_type == \]\n +\| {11}\^ .*(expected|unexpected|unable)/i)
  expect(JSON.parse(run(['*[_type == ]', '--json']).stdout)).toMatchObject({details: {type: 'queryParseError', start: 11}})
  expect(run([]).status).toBe(2)
})
