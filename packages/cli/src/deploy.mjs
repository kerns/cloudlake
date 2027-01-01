// Puts the server on Cloudflare: database changes first, then the Worker.
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {VERSION, folder as server, prepare} from '@kerns/cloudlake-server'
import {wrangler} from './cloudflare.mjs'
import {jurisdiction} from './regions.mjs'

export {VERSION}
export {compare} from './version.mjs'

function config({name, project, database, bucket, region, workersDev = true}) {
  const made = JSON.parse(readFileSync(join(server, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''))
  delete made.$schema
  Object.assign(made, {
    name, main: join(server, made.main), workers_dev: workersDev,
    vars: {PROJECT_ID: project, CLOUDLAKE_VERSION: VERSION, ...(region && {REGION: region})},
    assets: {...made.assets, directory: join(server, made.assets.directory)},
    // Costs nothing until `cloudlake ai` chooses it. Not in wrangler.jsonc: a local server cannot have it without a login.
    ai: {binding: 'AI'},
  })
  Object.assign(made.d1_databases[0], {database_name: name, database_id: database, migrations_dir: join(server, 'migrations')})
  Object.assign(made.r2_buckets[0], {bucket_name: bucket, ...(jurisdiction(region) && {jurisdiction: region})})
  return made
}

/** With what the server's package holds. `secrets` are added; those that are there stay. */
export async function deploy(lake, {secrets, step = () => {}} = {}) {
  await prepare()
  const dir = mkdtempSync(join(tmpdir(), 'cloudlake-'))
  const account = lake.account.id
  try {
    const file = join(dir, 'wrangler.json')
    writeFileSync(file, JSON.stringify(config(lake)))
    step('Database')
    await wrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '-c', file], {account, cwd: dir})
    const more = secrets ? ['--secrets-file', join(dir, 'secrets.json')] : []
    if (secrets) writeFileSync(more[1], JSON.stringify(secrets), {mode: 0o600})
    step('Server')
    await wrangler(['deploy', '-c', file, ...more], {account, cwd: dir})
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
}

/** What marks a Worker as the Studio of a Cloudlake: only those are ever replaced or deleted. */
export const STUDIO_OF = 'CLOUDLAKE_STUDIO_OF'

/** The same for the demo website. */
export const WEBSITE_OF = 'CLOUDLAKE_WEBSITE_OF'

// Everything that is no file is a page of the Studio. Cloudflare can do that by itself, but then it first
// writes the ; and = of an address such as /structure/post;abc in another way, and Studio shows nothing.
const PAGES = `export default {
  fetch(request, env) {
    const url = new URL(request.url)
    if (url.protocol === 'http:') return new Response(null, {status: 308, headers: {location: url.href.replace('http:', 'https:')}})
    const page = url.pathname === '/' || request.headers.get('sec-fetch-mode') === 'navigate' || request.headers.get('accept')?.includes('text/html')
    return page ? env.ASSETS.fetch(new Request(new URL('/', request.url), request)) : new Response('Not found', {status: 404})
  },
}
`

/** A built Studio, as a Worker of its own that has nothing to do but give out files. */
export async function deployStudio({name, of, account}, directory) {
  const dir = mkdtempSync(join(tmpdir(), 'cloudlake-'))
  try {
    const file = join(dir, 'wrangler.json')
    writeFileSync(join(dir, 'index.js'), PAGES)
    // The Worker also gives out the start page, or http would not lead to https there.
    const assets = {directory, binding: 'ASSETS', run_worker_first: ['/']}
    writeFileSync(file, JSON.stringify({name, main: 'index.js', compatibility_date: '2026-12-01', workers_dev: true, vars: {[STUDIO_OF]: of}, assets}))
    await wrangler(['deploy', '-c', file], {account: account.id, cwd: dir})
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
}
