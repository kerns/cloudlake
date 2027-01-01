// All automated checks, or the ones you name:
//   npm test                    types, unit, groq, api, browser
//   npm test -- types api
// It starts the local server when none is running, and stops what it started.
import {createHash} from 'node:crypto'
import {createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync} from 'node:fs'
import {spawn, spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {fileURLToPath} from 'node:url'
import {installPackages} from '@kerns/cloudlake-server/install'

const root = fileURLToPath(new URL('..', import.meta.url))
const bin = (name) => join(root, 'node_modules/.bin', name)
const run = (command, args, options = {}) =>
  spawnSync(command, args, {cwd: root, stdio: 'inherit', ...options, env: {...process.env, WRANGLER_SEND_METRICS: 'false', ...options.env}}).status === 0
const need = (ok, what) => {
  if (!ok) throw new Error(what)
}
const install = async (folder) => need((await installPackages(join(root, folder))).ok, `npm ci failed in ${folder}/`)
const answers = (url) => fetch(url).then(() => true, () => false)

// The suite, and the films its larger queries ask about (a public file the suite names).
const SUITE = 'v1.0.5'
// scripts/newest.mjs asks for a later one, whose hash nobody has written down yet.
const wanted = process.env.GROQ_SUITE ?? SUITE
const RELEASE = `https://github.com/sanity-io/groq-test-suite/releases/download/${wanted}/suite.ndjson`
const MOVIES = 'https://groq-test-suite.storage.googleapis.com/datasets/movies/movies-8807c4bb9fa31a9a6c21a4f7e41662d6.ndjson'
const SUITE_HASH = '895b105184c699e024f5242324f16c7cc24b90481f0779957970791501fbd46b'
const MOVIES_HASH = '591609ad0e99b5664f2deacde593f3b9a2ca9d441c72e4a62cb807c8cd58057a'
async function download(name, url, hash) {
  const file = join(root, '.cache/groq', name)
  if (existsSync(file)) return file
  console.log(`Downloading ${url}`)
  mkdirSync(join(root, '.cache/groq'), {recursive: true})
  const response = await fetch(url)
  need(response.ok, `${url}: ${response.status}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(`${file}.part`))
  const digest = createHash('sha256')
  await pipeline(createReadStream(`${file}.part`), digest)
  need(!hash || digest.digest('hex') === hash, `${name} is not the file this project was tested with`)
  renameSync(`${file}.part`, file)
  return file
}

async function groq() {
  const suite = await download(wanted === SUITE ? 'suite.ndjson' : `suite-${wanted}.ndjson`, RELEASE, wanted === SUITE && SUITE_HASH)
  const movies = await download('movies.ndjson', MOVIES, MOVIES_HASH)
  const state = mkdtempSync(join(tmpdir(), 'cloudlake-groq-'))
  const lab = spawn(bin('wrangler'), ['dev', '-c', 'tests/engine/wrangler.jsonc', '--port', '8791', '--inspector-port', '0', '--persist-to', state, '--show-interactive-dev-session=false', '--log-level', 'error'], {cwd: root, stdio: 'inherit'})
  try {
    const url = 'http://127.0.0.1:8791'
    for (let n = 0; n < 120 && !(await answers(`${url}/noop`)); n++) await new Promise((resolve) => setTimeout(resolve, 500))
    const passed = run('node', ['tests/engine/groq-suite.mjs', suite, '--movies', movies, '--url', url])
    return run('node', ['tests/engine/random.mjs', '--url', url, '--seed', String(Date.now() % 100_000)]) && passed
  } finally {
    const gone = new Promise((resolve) => lab.on('exit', resolve))
    lab.kill('SIGINT')
    await gone
    rmSync(state, {recursive: true, force: true})
  }
}

let started = false
async function server() {
  await install('examples/studio')
  await install('examples/website')
  if (!existsSync(join(root, 'examples/studio/dist/index.html'))) need(run('node', ['scripts/build-studio.mjs']), 'The Studio did not build')
  // A refused certificate also means that somebody is listening.
  const busy = spawnSync('curl', ['-sk', '-o', '/dev/null', 'https://127.0.0.1:8443/']).status === 0
  if (busy) return
  started = true
  need(run('sh', ['tests/support/start.sh']), 'The local server did not start')
}

const CHECKS = {
  types: async () => {
    const own = ['packages/server/dashboard', 'examples/studio']
    for (const one of own) await install(one)
    return run(bin('tsc'), ['--noEmit', '-p', 'packages/server']) && own.every((folder) => run(join(root, folder, 'node_modules/.bin/tsc'), ['--noEmit'], {cwd: join(root, folder)}))
  },
  unit: async () => (await install('examples/website'), run(bin('vitest'), ['run', 'tests/unit'])),
  groq,
  api: async () => (await server(), run('npm', ['run', '-s', 'test:api', '--', 'tests/api'])),
  browser: async () => (await server(), run('npm', ['run', '-s', 'test:browser'])),
}
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CHECKS)
const failed = []
try {
  for (const name of names) {
    need(CHECKS[name], `There is no check called "${name}". Choose from: ${Object.keys(CHECKS).join(', ')}`)
    console.log(`\n=== ${name}`)
    if (!(await CHECKS[name]())) failed.push(name)
  }
} catch (error) {
  console.error(error.message)
  failed.push('setup')
} finally {
  if (started) process.kill(Number(readFileSync(join(root, '.cloudlake/dev.pid'), 'utf8')))
}
console.log(failed.length ? `\nFailed: ${failed.join(', ')}` : `\nPassed: ${names.join(', ')}`)
process.exit(failed.length ? 1 : 0)
