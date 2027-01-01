// `npm run dev` of a project, with the Wrangler that is installed and a stand-in for the Studio.
import {spawn} from 'node:child_process'
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {afterAll, expect, it, vi} from 'vitest'

const root = join(import.meta.dirname, '../..')
const project = mkdtempSync(join(tmpdir(), 'cloudlake-dev-'))
let child
afterAll(() => {
  child?.kill()
  rmSync(project, {recursive: true, force: true, maxRetries: 5, retryDelay: 200})
})
const put = (file, text) => { mkdirSync(dirname(join(project, file)), {recursive: true}); writeFileSync(join(project, file), text) }
const freePort = () => new Promise((resolve) => { const one = createServer().listen(0, '127.0.0.1', () => { const {port} = one.address(); one.close(() => resolve(port)) }) })

it('says nothing while all is well, and a mistake in full: a query with its place, and code with its line', {timeout: 90_000}, async () => {
  const studio = await freePort()
  cpSync(join(root, 'packages/cli/project/dev.mjs'), join(project, 'dev.mjs'))
  // The usual port may be in use on this computer.
  const text = readFileSync(join(project, 'dev.mjs'), 'utf8')
  expect(text).toContain('const STUDIO = 3333\n')
  put('dev.mjs', text.replace('const STUDIO = 3333\n', `const STUDIO = ${studio}\n`))
  symlinkSync(join(root, 'node_modules'), join(project, 'node_modules'))
  put('website/package.json', '{"type": "module"}')
  put('website/wrangler.jsonc', '{"name": "site", "main": "index.js", "compatibility_date": "2026-12-01"}')
  const site = `export default {fetch(request) {
    if (new URL(request.url).pathname === '/broken') console.error('GROQ query parse error:\\n\\n> 1 | *[_type == ]\\n    |           ^ expected an expression')
    return new Response('fine')
  }}\n`
  put('website/index.js', site)
  put('studio/package.json', '{"type": "module"}')
  put('studio/node_modules/sanity/package.json', '{"bin": {"sanity": "cli.js"}}')
  put('studio/node_modules/sanity/cli.js', `console.log('Checking configuration files...')
    console.log('Sanity Studio is running at http://localhost:${studio}/')
    setTimeout(() => process.stderr.write('a mistake in the '), 300)
    setTimeout(() => process.stderr.write('schema\\n\\n  ^ here\\n'), 400)
    setInterval(() => {}, 1000)`)

  let said = ''
  child = spawn(process.execPath, [join(project, 'dev.mjs')], {cwd: project, env: {...process.env, NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false'}})
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (said += chunk))
  const until = (words) => vi.waitFor(() => expect(said).toContain(words), {timeout: 40_000, interval: 100})
  await until('Press Ctrl+C to stop')
  await until('a mistake in the schema\n\n  ^ here\n')
  expect(said).not.toMatch(/Checking|wrangler|Ready on/i)
  const url = /Website +(http:\S+)/.exec(said)[1]

  const before = said
  expect(await (await fetch(url)).text()).toBe('fine')
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect(said).toBe(before)
  await fetch(`${url}/broken`)
  // Wrangler moves all of it to the right, so the mark is still below its place.
  await until('  > 1 | *[_type == ]\n      |           ^ expected an expression')
  put('website/index.js', `${site}const = 1\n`)
  await until('index.js:5:6')

  const gone = new Promise((resolve) => child.on('exit', resolve))
  child.kill('SIGINT')
  expect(await gone).toBe(0)
})
