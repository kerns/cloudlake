// cloudlake create: a new Cloudlake in the person's own Cloudflare account.
// Everything only they can do is looked at before anything is made. It stops
// rather than touch what exists; run again after a failure, it carries on with
// what it made itself.
import {spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {basename, dirname, resolve} from 'node:path'
import {CloudflareError, chooseAccount, cloudflare, home, login, wrangler} from './cloudflare.mjs'
import {deploy} from './deploy.mjs'
import {HOST, answers, attach, zoneOf, zones} from './domains.mjs'
import {enter, introduce, lakes, linkFor, patient, subdomainOf} from './lakes.mjs'
import {readProject} from './move/project.mjs'
import {inCheckout} from './places.mjs'
import {REGIONS, placed} from './regions.mjs'
import {Refused, answer, ask, bold, browse, choose, dim, done, during, interactive, mode, note, pause, say, sure} from './ui.mjs'

export const options = {
  name: {type: 'string'}, region: {type: 'string'}, domain: {type: 'string'}, email: {type: 'string'}, admin: {type: 'string'},
  subdomain: {type: 'string'}, 'no-open': {type: 'boolean'},
}
export const help = `Makes a new Cloudlake in your Cloudflare account and opens its dashboard.

  npx cloudlake create
  npx cloudlake create --name acme --region eu --domain cms.example.com --email me@example.com --yes

  --name <name>       also its project ID: small letters, digits and dashes
  --region <region>   where content is kept, for good: ${REGIONS.map(({code}) => code || 'auto').join(', ')}
  --domain <address>  an address under a domain in the same Cloudflare account; workers.dev when left out
  --account <name>    which Cloudflare account, when the login has several
  --email <address>   the first admin; the address of the Cloudflare login when left out
  --admin <name>      their name
  --no-open           does not open the browser`

const NAME = /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/
const slug = (text) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 40)

/** What an interrupted run made, on this computer. It only says "this is ours"; nothing else needs it. */
export const recordOf = (account, name) => {
  const file = home('unfinished', `${account.id}-${name}.json`)
  const made = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  return {
    made,
    add(more) {
      Object.assign(made, more)
      mkdirSync(dirname(file), {recursive: true, mode: 0o700})
      writeFileSync(file, JSON.stringify(made), {mode: 0o600})
    },
    finished: () => rmSync(file, {force: true}),
  }
}

/** Shows a page only the person can deal with, and goes on as soon as it is done. */
async function theirTurn(problem, url, solved) {
  if (!interactive()) throw new Refused(`${problem}\nA person has to do this once, at ${url}\nThen run this again.`, {code: 3, url})
  note(problem)
  say(`  Only you can do this: ${url}`)
  if (await sure('Open it now?')) await browse(url)
  await during('Waiting until it is done', async () => {
    for (let n = 0; n < 200; n++) {
      if (await solved()) return 'Done, thank you'
      await pause(3000)
    }
    throw new Refused('Not done yet. Run this again when it is.')
  })
}

async function ready(account, given) {
  const paid = async () => {
    // Not every login may look at the plans; then uploading finds out.
    const plans = await cloudflare(`/accounts/${account.id}/subscriptions`).catch(() => undefined)
    return !plans || plans.some(({rate_plan: plan}) => /^workers_(?!free)/.test(plan?.id ?? '') || /enterprise|_ent/i.test(plan?.id ?? ''))
  }
  if (!(await paid())) await theirTurn('Cloudlake needs Cloudflare\'s Workers Paid plan: $5 a month for the whole account, however many Cloudlakes it has.', `https://dash.cloudflare.com/${account.id}/workers/plans`, paid)
  const files = () => cloudflare(`/accounts/${account.id}/r2/buckets`).then(({buckets}) => buckets, (error) => {
    if (error instanceof CloudflareError && error.more.reason === 10042) return
    throw error
  })
  if (!(await files())) await theirTurn('R2, Cloudflare\'s file storage, is not switched on in this account yet. 10 GB are free.', `https://dash.cloudflare.com/${account.id}/r2/overview`, files)
  let subdomain = await subdomainOf(account)
  if (!subdomain) {
    const wanted = given.subdomain ?? await ask('This account has no workers.dev address yet. Which name? It is public, and for the whole account', {flag: '--subdomain', start: slug(account.name)})
    await cloudflare(`/accounts/${account.id}/workers/subdomain`, {method: 'PUT', body: {subdomain: wanted}})
    subdomain = wanted
  }
  return {subdomain, buckets: await files()}
}

export async function run({values: given}) {
  if (given.region === 'auto') given.region = ''
  const missing = [!given.name && '--name', given.region === undefined && '--region', !mode.yes && '--yes'].filter(Boolean)
  if (!interactive() && missing.length) throw new Refused(`Without a terminal, add ${missing.join(', ')}. For example:\n  npx cloudlake create --name acme --region eu --yes\nRegions: ${REGIONS.map(({code, title}) => `${code || 'auto'} (${title})`).join(', ')}. The region can never be changed: ask the person if you do not know.`, {code: 2, missing})

  // 1. The account, and what only its owner can switch on.
  const {email: mine} = await login()
  const account = await chooseAccount()
  let subdomain, buckets, existing, databases, workers, domains
  await during('Looking at the account', async () => {
    existing = await lakes([account])
    ;[databases, workers, domains] = await Promise.all([
      cloudflare(`/accounts/${account.id}/d1/database?per_page=1000`), cloudflare(`/accounts/${account.id}/workers/scripts`), zones(account).catch(() => []),
    ])
    return `Cloudflare account ${bold(account.name)}${mine ? dim(`  ${mine}`) : ''}`
  })
  ;({subdomain, buckets} = await ready(account, given))

  // 2. What is only theirs to decide.
  // The source code of Cloudlake itself is nobody's website.
  const checkout = inCheckout()
  const here = checkout ? {} : readProject(process.cwd(), {shallow: true})
  // Something with this name is ours when an earlier run wrote it down, or was
  // making it at that very moment and could not write it down any more.
  const ours = (name, what, since) => {
    const {made} = recordOf(account, name)
    return made[what] || Math.abs(Date.parse(since) - made.tried?.[what]) < 120_000
  }
  const taken = (name) => {
    const [worker, database, bucket] = [workers.find(({id}) => id === name), databases.find((one) => one.name === name), buckets.find((one) => one.name === `${name}-media`)]
    if (worker && ours(name, 'worker', worker.created_on)) return
    if (existing.some((one) => one.name === name)) return `You have a Cloudlake "${name}" already: npx cloudlake open -c ${name}`
    if (worker) return `There is already a Worker "${name}" in this account`
    if (database && !ours(name, 'database', database.created_at)) return `There is already a D1 database "${name}" in this account`
    if (bucket && !ours(name, 'bucket', bucket.creation_date)) return `There is already an R2 bucket "${name}-media" in this account`
  }
  const wrong = (name) => (!NAME.test(name) ? 'Use 3 to 42 small letters, digits and dashes, and start with a letter' : taken(name))
  const start = [!checkout && slug(basename(process.cwd())), 'my-content', 'content'].find((name) => name && !wrong(name))
  const name = given.name ?? (await ask('Name. It is also the project ID in your code', {flag: '--name', start, check: wrong}))
  if (wrong(name)) throw new Refused(`${wrong(name)}\nChoose another --name for a new one.`, {code: 2})
  const record = recordOf(account, name)
  const {made} = record
  if (made.name) note(`Going on with ${name}, which was not finished`)
  // Where content is kept is settled as soon as there is something to keep it in.
  const settled = databases.some((one) => one.name === name) || buckets.some((one) => one.name === `${name}-media`)
  if (settled && given.region !== undefined && given.region !== made.region) throw new Refused(`${name} was begun with region ${made.region || 'auto'}, and that cannot be changed. Go on with --region ${made.region || 'auto'}, or remove it first: npx cloudlake remove -c ${name}`, {code: 2})
  const region = (settled ? made.region : undefined) ?? given.region ?? (await choose('Where should content be kept? This can never be changed', REGIONS.map(({code, title}) => [code, title]), {flag: '--region'}))
  const {title: place} = REGIONS.find(({code}) => code === region) ?? (() => { throw new Refused(`There is no region "${region}". There is: ${REGIONS.map(({code}) => code || 'auto').join(', ')}`, {code: 2}) })()
  const workersUrl = `https://${name}.${subdomain}.workers.dev`
  const hostname = given.domain ?? made.hostname ?? (interactive() && domains.length && !mode.yes ? await askAddress(name, workersUrl, domains) : '')
  if (hostname) zoneOf(hostname, domains)
  const email = given.email ?? made.email ?? mine ?? (await ask('Your email address, to sign in with', {flag: '--email', check: (text) => (/^[^\s@]+@[^\s@]+$/.test(text) ? undefined : 'That is not an email address')}))
  const person = given.admin ?? (spawnSync('git', ['config', '--get', 'user.name'], {encoding: 'utf8'}).stdout?.trim() || email.split('@')[0])

  say(`
  ${bold(name)}  ${dim('in')} ${account.name}
  Address   ${hostname ? `https://${hostname}` : workersUrl}
  Content   ${place}
  Admin     ${person}, ${email}
  Makes     1 Worker, 1 D1 database, 1 R2 bucket${hostname ? ', 1 DNS name' : ''}. Nothing that exists is changed.
`)
  if (!(await sure('Create it?'))) throw new Refused('Nothing was made.')
  record.add({name, region, hostname, email})
  mode.stopped = `Run it again, and it goes on where it stopped: npx cloudlake create --name ${name}`

  // 3. Making it. What was made is written down at once.
  const trying = (what) => record.add({tried: {...made.tried, [what]: Date.now()}})
  await during('Database and file storage', async () => {
    // What was written down can be gone since.
    if (!databases.some((one) => one.uuid === made.database)) {
      trying('database')
      const id = databases.find((one) => one.name === name)?.uuid ?? /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(wrangler(['d1', 'create', name, ...placed(region)], {account: account.id}).output)?.[0]
      if (!id) throw new Refused('Cloudflare made the database but did not say its ID. Run this again.')
      record.add({database: id})
    }
    if (!buckets.some((one) => one.name === made.bucket)) {
      trying('bucket')
      if (!buckets.some((one) => one.name === `${name}-media`)) wrangler(['r2', 'bucket', 'create', `${name}-media`, ...placed(region)], {account: account.id})
      record.add({bucket: `${name}-media`})
    }
  })
  const lake = {name, project: name, account, database: made.database, bucket: made.bucket, region, workersUrl, url: workersUrl}
  if (!made.code) record.add({code: randomBytes(24).toString('base64url')})
  await during('Uploading the server', async (step) => {
    trying('worker')
    await deploy(lake, {secrets: {SETUP_CODE: made.code}, step: (what) => step(`Uploading the server: ${what.toLowerCase()}`)})
    record.add({worker: true})
    return 'Server uploaded'
  })
  await during('Waiting for the new address to answer', async () => {
    if (!(await answers(`${workersUrl}/setup`))) throw new Refused(`${workersUrl} does not answer yet. Run this again in a minute.`)
    for (let n = 0; ; n++) {
      const answer = await patient(`${workersUrl}/setup`, {
        // A second time it answers 409.
        again: true, method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({code: made.code, name: person, email, ...(process.env.CLOUDLAKE_ADMIN_PASSWORD && {password: process.env.CLOUDLAKE_ADMIN_PASSWORD})}),
      })
      // 409: an earlier run came this far. A secret can take a moment to arrive.
      if (answer.status === 201 || answer.status === 409) break
      if (n === 15 || ![403, 503].includes(answer.status)) throw new Refused(`Setting up answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
      await pause(3000)
    }
    return `${bold(name)} is ready at ${workersUrl}`
  })
  if (hostname) {
    await during(`Address ${hostname}`, async (step) => {
      try {
        await attach(account, name, hostname, domains)
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        return `${error.message}\n  Your Cloudlake works at ${workersUrl}. Later: npx cloudlake domain -c ${name} <address>`
      }
      step(`Waiting for the certificate of ${hostname}`)
      lake.domains = [hostname]
      if (await answers(`https://${hostname}/v1/ping`)) {
        lake.url = `https://${hostname}`
        return `https://${hostname} answers`
      }
      return `https://${hostname} is on its way: the certificate can take a while. Until then ${workersUrl} works.`
    })
  }
  record.finished()
  mode.stopped = undefined
  if (existing.length) await introduce(account)

  // 4. In, and what comes next.
  const next = nextSteps(name, here)
  const opened = given['no-open'] || !interactive() ? {opened: false} : await enter(lake)
  if (mode.json) return answer({name, project: name, url: lake.url, workersUrl, dashboard: `${lake.url}/admin`, account: account.name, region: region || 'auto', next: next.map(([command]) => command)})
  if (opened.opened) {
    done('Your dashboard is open in the browser of this computer. Choose a password there.')
    say(`  ${dim(`On another device: npx cloudlake open -c ${name} --link`)}`)
  } else if (interactive() && !given['no-open']) say(`\nOpen your dashboard and choose a password. This link works once, within 15 minutes:\n\n  ${(await linkFor(lake)).link}`)
  else say(`\nThe dashboard: npx cloudlake open -c ${name}`)
  say(`\n${bold('Next')}\n${next.map(([command, why]) => `  ${command}\n    ${dim(why)}`).join('\n')}`)
}

function nextSteps(name, here) {
  const at = `-c ${name}`
  return [
    ...(here.project ? [[`npx cloudlake import ${at} --site .`, `Copies the content of Sanity project ${here.project}, which this folder uses`]] : []),
    here.packages && here.uses ? [`npx cloudlake connect ${at}`, 'A prompt for your coding agent, to connect this website']
      : [`npx cloudlake connect ${at} <folder>`, 'A prompt for your coding agent, to connect a website or Studio you have'],
    ...(here.studio ? [] : [[`npx cloudlake studio --new ${at}`, 'A new Sanity Studio for it, in a folder of its own']]),
  ]
}

async function askAddress(name, workersUrl, domains) {
  const own = await choose('Address', [['', workersUrl.replace('https://', ''), 'nothing to set up'], ['own', 'Under a domain of mine', domains.slice(0, 3).map((one) => one.name).join(', ') + (domains.length > 3 ? ' …' : '')]], {flag: '--domain'})
  if (!own) return ''
  const domain = domains.length === 1 ? domains[0].name : await choose('Which domain?', domains.map((one) => [one.name, one.name, one.status === 'active' ? undefined : 'not active yet']), {flag: '--domain'})
  return ask('Address', {
    flag: '--domain', start: `${name}.${domain}`,
    check: (text) => {
      if (!HOST.test(text)) return 'An address such as cms.example.com'
      try {
        zoneOf(text, domains)
      } catch (error) {
        return error.message.split('\n')[0]
      }
    },
  })
}
