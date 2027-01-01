// cloudlake create: a new Cloudlake in the person's own Cloudflare account.
// Everything only they can do is looked at before anything is made. It stops
// rather than touch what exists; run again after a failure, it carries on with
// what it made itself.
import {spawn, spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join, relative} from 'node:path'
import {CloudflareError, chooseAccount, cloudflare, explained, home, login, wrangler} from './cloudflare.mjs'
import {add as addDemo} from './demo.mjs'
import {deploy} from './deploy.mjs'
import {answers, attach, inspect, studioHost, websiteHost, zoneOf, zones} from './domains.mjs'
import {flow, idFrom, whatNow} from './flow.mjs'
import {enter, giveBack, introduce, lakes, linkFor, patient, pings, subdomainOf} from './lakes.mjs'
import {readProject} from './move/project.mjs'
import {inCheckout, root} from './places.mjs'
import {placeOf, shown} from './project.mjs'
import {REGIONS, placed} from './regions.mjs'
import {make, publish} from './studio.mjs'
import {Refused, answer, ask, bold, browse, choose, closing, dim, during, interactive, mode, note, opening, pause, say, show, sure, waiting} from './ui.mjs'

export const options = {
  name: {type: 'string'}, id: {type: 'string'}, region: {type: 'string'}, domain: {type: 'string'}, email: {type: 'string'}, admin: {type: 'string'},
  subdomain: {type: 'string'}, demo: {type: 'boolean'}, 'no-open': {type: 'boolean'},
}
export const help = `Creates a Cloudlake in your Cloudflare account and opens its dashboard.

A Cloudlake stores the content of a website. Most people create one per project and add
datasets to it, such as production and development. One Cloudlake can also serve several
websites, with a dataset for each. Every editor can then edit all of them.

  npx cloudlake create
  npx cloudlake create --name "Acme Website" --region eu --domain cms.example.com --email me@example.com --yes

  --name <name>       The title in the dashboard, on the sign-in page and in Studio. You can change it later,
                      but not the project ID.
  --id <id>           The project ID in your code. You cannot change it later. The default is
                      the name plus "-cloudlake". Use lowercase letters, digits and dashes.
  --region <region>   Where Cloudflare stores the content. You cannot change it later.
                      One of ${REGIONS.map(({code}) => code || 'auto').join(', ')}.
  --domain <address>  An address under a domain in the same Cloudflare account. The default is workers.dev.
                      With acme-cms.example.com, the demo website gets acme.example.com and the Studio
                      acme-studio.example.com. An address that is in use is never replaced.
  --email <address>   The email address of the first admin. The default is your Cloudflare login.
  --admin <name>      The name of the first admin.
  --subdomain <name>  The workers.dev name of your Cloudflare account, if it has none yet.
  --demo              Add a demo website with sample content, and a Studio to edit it.
  --no-open           Do not open the browser.`

const NAME = /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/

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
  if (!interactive()) throw new Refused(`${problem}\nSomeone has to do this once in the browser: ${url}\nThen run this command again.`, {code: 3, url})
  note(problem)
  say(`  You have to do this yourself: ${url}`)
  if (await sure('Open it now?')) await browse(url)
  await during('Waiting for you to finish', async () => {
    for (let n = 0; n < 200; n++) {
      if (await solved()) return 'Done'
      await pause(3000)
    }
    throw new Refused('Cloudflare does not show the change yet. Run this command again when you have finished.')
  })
}

async function ready(account, given) {
  const paid = async () => {
    // Not every login may look at the plans; then uploading finds out.
    const plans = await cloudflare(`/accounts/${account.id}/subscriptions`).catch(() => undefined)
    return !plans || plans.some(({rate_plan: plan}) => /^workers_(?!free)/.test(plan?.id ?? '') || /enterprise|_ent/i.test(plan?.id ?? ''))
  }
  const files = () => boxes(account)
  // All at once and under one line: what somebody types between two questions would land in the next.
  let [pays, has, subdomain] = await waiting('Checking your Cloudflare account', () => Promise.all([paid(), files(), subdomainOf(account)]))
  if (!pays) await theirTurn('Cloudlake needs the Workers Paid plan at Cloudflare. It costs $5 a month for the whole account, for any number of Cloudlakes.', `https://dash.cloudflare.com/${account.id}/workers/plans`, paid)
  if (!has) await theirTurn('Cloudlake needs R2, the file storage at Cloudflare. This account has not turned it on yet. The first 10 GB are free.', `https://dash.cloudflare.com/${account.id}/r2/overview`, files)
  if (!subdomain) {
    const wanted = given.subdomain ?? await ask('Choose a workers.dev name for this Cloudflare account. It is public and applies to the whole account', {flag: '--subdomain', start: slug(account.name)})
    await cloudflare(`/accounts/${account.id}/workers/subdomain`, {method: 'PUT', body: {subdomain: wanted}})
    subdomain = wanted
  }
  return {subdomain, buckets: has ?? (await files())}
}

/** All buckets, or nothing while R2 is off. Those that have to stay in one place are in lists of their own. */
async function boxes(account) {
  const inside = REGIONS.filter((one) => one.inside).map(({code}) => cloudflare(`/accounts/${account.id}/r2/buckets`, {headers: {'cf-r2-jurisdiction': code}}).then(({buckets}) => buckets, () => []))
  const all = await cloudflare(`/accounts/${account.id}/r2/buckets`).then(({buckets}) => buckets, (error) => {
    if (error instanceof CloudflareError && error.more.reason === 10042) return
    throw error
  })
  return all && [...all, ...(await Promise.all(inside)).flat()]
}

/** What was begun in this account and not finished. */
function unfinished(account) {
  const folder = home('unfinished')
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter((name) => name.startsWith(`${account.id}-`)).map((name) => JSON.parse(readFileSync(home('unfinished', name), 'utf8'))).filter(({name}) => name)
}

const EMAIL = /^[^\s@]+@[^\s@]+$/

export async function run({values: given}) {
  if (given.region === 'auto') given.region = ''
  const missing = [!given.name && '--name', given.region === undefined && '--region', !mode.yes && '--yes'].filter(Boolean)
  if (!interactive() && missing.length) throw new Refused(`Add ${missing.join(', ')}. There is no terminal to ask in. For example:\n  npx cloudlake create --name "Acme Website" --region eu --yes\nRegions: ${REGIONS.map(({code, title}) => `${code || 'auto'} (${title})`).join(', ')}.\nThe region cannot be changed later. If you do not know which one to use, ask the user.`, {code: 2, missing})

  // The source code of Cloudlake itself is nobody's website.
  const here = inCheckout() ? {} : readProject(process.cwd(), {shallow: true})
  const me = spawnSync('git', ['config', '--get', 'user.name'], {encoding: 'utf8'}).stdout?.trim() ?? ''

  // 1. The account, and what only its owner can switch on.
  opening('Your Sanity Studio backend. On Cloudflare.')
  const {email: mine} = await login()
  const account = await chooseAccount()
  let subdomain, buckets, existing, databases, workers, domains
  await during('Checking your Cloudflare account', async () => {
    existing = await lakes([account])
    ;[databases, workers, domains] = await Promise.all([
      cloudflare(`/accounts/${account.id}/d1/database?per_page=1000`), cloudflare(`/accounts/${account.id}/workers/scripts`), zones(account).catch(() => []),
    ])
    return `Cloudflare account ${bold(account.name)}${mine ? dim(`  ${mine}`) : ''}`
  })
  ;({subdomain, buckets} = await ready(account, given))

  // 2. What is only theirs to decide.
  // Something with this name is ours when an earlier run wrote it down, or was
  // making it at that very moment and could not write it down any more.
  const ours = (name, what, since) => {
    const {made} = recordOf(account, name)
    return made[what] || Math.abs(Date.parse(since) - made.tried?.[what]) < 120_000
  }
  // Where content is kept is settled as soon as there is something to keep it in.
  const settled = (name) => databases.some((one) => one.name === name) || buckets.some((one) => one.name === `${name}-media`)
  let made = {}
  const taken = (name) => {
    if (name !== made.name && settled(name) && recordOf(account, name).made.name) return `You started "${name}" but did not finish it. To continue, run: npx cloudlake create --id ${name}`
    const [worker, database, bucket] = [workers.find(({id}) => id === name), databases.find((one) => one.name === name), buckets.find((one) => one.name === `${name}-media`)]
    if (worker && ours(name, 'worker', worker.created_on)) return
    if (existing.some((one) => one.name === name)) return `You already have a Cloudlake "${name}". To open it, run: npx cloudlake open -c ${name}`
    if (worker) return `This account already has a Worker "${name}"`
    if (database && !ours(name, 'database', database.created_at)) return `This account already has a D1 database "${name}"`
    if (bucket && !ours(name, 'bucket', bucket.creation_date)) return `This account already has an R2 bucket "${name}-media"`
  }
  const wrong = (name) => (!NAME.test(name) ? 'Use 3 to 42 lowercase letters, digits and dashes. Start with a letter' : taken(name))
  const named = given.id ?? (given.name && idFrom(given.name))
  const before = named ? recordOf(account, named).made : {}
  if (named && settled(named)) made = before
  const begun = interactive() && !mode.yes && !named ? unfinished(account).filter(({name}) => settled(name)) : []
  if (begun.length) made = await choose('Continue an unfinished setup?', [...begun.map((one) => [one, one.title ?? one.name, one.name]), [{}, 'Create a new Cloudlake']], {flag: '--name'})

  const free = (hosts, id) => waiting('Checking that nobody uses the address', () => Promise.all(hosts.map((host) => inspect(account, `${id}${host === studioHost(hosts[0]) ? '-studio' : host === websiteHost(hosts[0]) ? '-website' : ''}`, host, domains))))
  let want
  const startOf = (from) => (from.demo ? 'demo' : from.studio === undefined ? undefined : from.studio ? 'studio' : 'none')
  if (made.name) {
    if (given.region !== undefined && given.region !== made.region) throw new Refused(`${made.name} already uses the region ${made.region || 'auto'}, which cannot be changed. To continue, use --region ${made.region || 'auto'}. To start over, ${made.worker ? `run: npx cloudlake remove -c ${made.name}` : 'use another --id.'}`, {code: 2})
    note(`Continuing the setup of ${made.title ?? made.name}`)
    want = {title: made.title ?? made.name, id: made.name, region: made.region, host: given.domain ?? made.hostname, person: made.person, email: given.email ?? made.email, start: startOf(made) ?? 'none', folder: made.folder}
  } else if (interactive() && !mode.yes) {
    // What was answered before nothing could be made is there again.
    const own = {
      title: given.name ?? before.title, id: given.id ?? before.name, region: given.region ?? before.region, person: given.admin ?? before.person, email: given.email ?? before.email,
      host: given.domain ?? (domains.some(({name, status}) => status === 'active' && before.hostname?.endsWith(`.${name}`)) ? before.hostname : undefined), start: given.demo ? 'demo' : startOf(before),
    }
    want = await flow({
      wrong, free, domains, here, used: existing.flatMap((one) => one.domains), workers: `${subdomain}.workers.dev`, person: me, email: mine ?? '',
      own: Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined)),
    }).catch((error) => { throw error.code === 130 ? new Refused('Nothing was created.', {code: 130}) : error })
  } else want = {title: given.name, id: named, region: given.region, host: given.domain, person: given.admin, email: given.email, start: given.demo ? 'demo' : 'none'}
  const {title, id: name, region, host: hostname = '', start, folder: path} = want
  const [demo, studio] = [start === 'demo', start !== 'none']
  if (wrong(name)) throw new Refused(`${wrong(name)}\nFor a new Cloudlake, use another --name or --id.`, {code: 2})
  if (!REGIONS.some(({code}) => code === region)) throw new Refused(`Unknown region "${region}". Use one of ${REGIONS.map(({code}) => code || 'auto').join(', ')}`, {code: 2})
  if (hostname) {
    zoneOf(hostname, domains)
    // Before anything is made. The questions have looked already.
    const taken = (await free([hostname, ...(studio ? [studioHost(hostname)] : []), ...(demo ? [websiteHost(hostname)] : [])], name)).find((one) => one.taken)
    if (taken) throw new Refused(`${taken.taken}\nCloudlake never replaces an address. Choose another one with --domain, or leave it out.`, {code: 2})
  }
  const email = want.email ?? mine ?? (await ask('Your email address for signing in', {flag: '--email', check: (text) => (EMAIL.test(text) ? undefined : 'Enter an email address')}))
  const person = want.person || me || email.split('@')[0]
  const workersUrl = `https://${name}.${subdomain}.workers.dev`
  const record = recordOf(account, name)
  made = record.made
  record.add({name, title, region, hostname, email, person, studio, demo, folder: path})
  mode.stopped = `To continue where it stopped, run: npx cloudlake create --id ${name}`

  // 3. Making it. What was made is written down at once.
  const trying = (what) => record.add({tried: {...made.tried, [what]: Date.now()}})
  const lake = {name, project: name, account, bucket: `${name}-media`, region, workersUrl, url: workersUrl}
  await during('Creating the backend', async (step) => {
    step('Creating the backend: database')
    // What was written down can be gone since.
    if (!databases.some((one) => one.uuid === made.database)) {
      trying('database')
      const id = databases.find((one) => one.name === name)?.uuid ?? /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec((await wrangler(['d1', 'create', name, ...placed(region)], {account: account.id})).output)?.[0]
      if (!id) throw new Refused('Cloudflare created the database but did not return its ID. Run this command again.')
      record.add({database: id})
    }
    step('Creating the backend: file storage')
    if (!buckets.some((one) => one.name === made.bucket)) {
      trying('bucket')
      for (let n = 0; !buckets.some((one) => one.name === `${name}-media`); n++) {
        const {ok, output} = await wrangler(['r2', 'bucket', 'create', `${name}-media`, ...placed(region)], {account: account.id, allowFailure: true})
        if (ok) break
        // Cloudflare keeps the name of a deleted bucket for a minute.
        if (!output.includes('10073') || n === 10) throw new Refused(explained(output))
        step('Waiting for Cloudflare to release the name of the deleted bucket, up to a minute')
        await pause(10_000)
      }
      record.add({bucket: `${name}-media`})
    }
    lake.database = made.database
    if (!made.code) record.add({code: randomBytes(24).toString('base64url')})
    step('Creating the backend: server')
    trying('worker')
    await deploy(lake, {secrets: {SETUP_CODE: made.code}, step: () => {}})
    record.add({worker: true})
    step('Waiting for the new address')
    if (!(await answers(`${workersUrl}/setup`))) throw new Refused(`${workersUrl} does not respond yet. Run this command again in a minute.`)
    for (let n = 0; ; n++) {
      const answer = await patient(`${workersUrl}/setup`, {
        // A second time it answers 409.
        again: true, method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({code: made.code, name: person, email, title, ...(process.env.CLOUDLAKE_ADMIN_PASSWORD && {password: process.env.CLOUDLAKE_ADMIN_PASSWORD})}),
      })
      // 409: an earlier run came this far. A secret can take a moment to arrive.
      if (answer.status === 201 || answer.status === 409) break
      if (n === 15 || ![403, 503].includes(answer.status)) throw new Refused(`Setup failed with status ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
      await pause(3000)
    }
    // One good answer says little: a new address is known in one place after another.
    for (let good = 0, n = 0; good < 5 && n < 60; n++) {
      good = (await pings(workersUrl)) ? good + 1 : 0
      await pause(500)
    }
    return 'Created the backend'
  })
  if (hostname) {
    await during(`Connecting ${hostname}`, async (step) => {
      try {
        await attach(account, name, hostname, domains)
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        return `${error.message}\n  Your Cloudlake works at ${workersUrl}. To try another address, run: npx cloudlake domain -c ${name} <address>`
      }
      step(`Waiting for the certificate of ${hostname}`)
      lake.domains = [hostname]
      if (await answers(`https://${hostname}/v1/ping`)) {
        lake.url = `https://${hostname}`
        return `https://${hostname} is ready`
      }
      return `https://${hostname} is waiting for its certificate, which can take several minutes. Until then, use ${workersUrl}`
    })
  }
  record.finished()
  mode.stopped = undefined
  if (existing.length) await introduce(account)

  // 4. What goes into a folder on this computer.
  let site, folder, failed
  // The Cloudlake is there, whatever happens to the rest.
  const later = (what, command) => (error) => {
    if (!(error instanceof Refused) || error.code === 130) throw error
    failed = {error: error.message, retry: `npx cloudlake ${command} -c ${name}`}
    note(`${error.message}\nYour Cloudlake is ready. To try ${what} again, run: ${failed.retry}`)
  }
  if (studio) Object.assign(process.env, {CLOUDLAKE: name, CLOUDLAKE_ACCOUNT: account.id})
  if (demo) {
    site = await addDemo(lake, {title, path}).catch(later('the demo website', 'demo'))
    folder = site?.folder
    failed ??= site?.failed
  }
  else if (studio) folder = await make({name, title, url: lake.url, account}, {all: true}, placeOf(path ?? `${name}-studio`)).then((it) => it.folder, later('the Studio', 'studio --new'))

  // 5. What comes next. Choosing a password signs everybody else out, this command
  // too, so nothing that needs its key may still be going on.
  const dashboard = `${lake.url}/admin`
  const steps = nextSteps(name, here, folder, site, failed)
  if (mode.json) return answer({name, title, project: name, url: lake.url, workersUrl, dashboard, account: account.name, region: region || 'auto', ...(site && {website: site.url}), ...(lake.studio && {studio: lake.studio.url}), ...(folder && {folder}), ...(failed && {failed}), next: steps.map(([command]) => command)})
  const facts = [...(site ? [['Website', site.url]] : []), ...(lake.studio ? [['Studio', lake.studio.url]] : []), ['Dashboard', dashboard], ...(folder ? [['Folder', shown(folder)]] : [])]
  const password = [`npx cloudlake open -c ${name}`, 'Open the dashboard and choose your password']
  const menu = ['npx cloudlake', 'Open the menu of this project: add people, see its status, set up AI and more']
  const listed = (all) => `${bold('Next')}\n${[...all, menu].map(([command, why]) => `   ${command}\n   ${dim(why)}`).join('\n')}`
  if (!interactive() || mode.yes || given['no-open']) return say(`\n${bold(`${title} is ready`)}\n\n${facts.map(([what, where]) => `   ${what.padEnd(10)} ${where}`).join('\n')}\n\n${listed([password, ...steps])}`)
  show(`${title} is ready`, facts)
  let chosen = false
  // Esc is an answer here: everything is made.
  await whatNow([
    {
      key: 'password', label: 'Choose your password', hint: 'opens the dashboard. You need it to sign in to the Studio',
      async does() {
        chosen = true
        const {opened} = await enter(lake)
        if (!opened) say(`Open this link to choose your password. It works once and expires in 15 minutes:\n${(await linkFor(lake)).link}`)
      },
    },
    site && {key: 'site', label: 'Open the website', hint: site.url, does: async () => void ((await browse(site.url)) || say(site.url))},
    lake.studio && {key: 'studio', label: 'Open the Studio', hint: `edit from any browser: ${lake.studio.url}`, does: async () => void ((await browse(lake.studio.url)) || say(lake.studio.url))},
    folder && !lake.studio && !failed && {
      key: 'publish', label: 'Put the Studio online', hint: 'to edit from any browser',
      async does() {
        try {
          const {url, problem} = await publish(lake, folder)
          if (problem) note(problem)
          await browse(url)
        } catch (error) {
          if (!(error instanceof Refused) || error.code === 130) throw error
          note(`${error.message}\nTo try again, run: npx cloudlake deploy ${shown(folder)} -c ${name}`)
        }
      },
    },
    folder && {
      key: 'dev', label: 'Start working on it', hint: site ? 'starts the website and the Studio on this computer' : 'starts the Studio on this computer',
      async does() {
        say(`To do this later, run: ${steps.find(([command]) => command.endsWith('npm run dev'))[0]}`)
        await giveBack()
        const code = await new Promise((resolve) => spawn(process.execPath, site ? [join(folder, 'dev.mjs')] : [join(root, 'project/dev.mjs'), folder], {cwd: folder, stdio: 'inherit', env: {...process.env, CLOUDLAKE_SETUP: '1'}}).on('exit', resolve))
        if (code === 130) throw new Refused('', {code: 130})
        return code === 0
      },
    },
  ]).catch((error) => { if (error.code !== 130) throw error })
  closing(listed(chosen ? steps : [password, ...steps]))
}

function nextSteps(name, here, folder, site, failed) {
  const at = `-c ${name}`
  const way = folder && (relative(process.cwd(), folder) || '.')
  return [
    ...(failed ? [[failed.retry, 'Finish what did not work']] : []),
    ...(folder ? [[`${way === '.' ? '' : `cd ${way} && `}npm run dev`, site ? 'Start the website and the Studio on this computer' : 'Start the Studio on this computer']] : []),
    ...(site ? [[`${way === '.' ? '' : `cd ${way} && `}npm run deploy`, 'Publish both again after you change their code']]
      : folder ? [[`npx cloudlake deploy ${way} ${at}`, 'Publish the Studio, now or after you change its code']] : []),
    ...(here.project ? [[`npx cloudlake import ${at} --site .`, `Import the content of project ${here.project}, which this folder uses`]] : []),
    ...(here.packages && here.uses ? [[`npx cloudlake connect ${at}`, 'Get a prompt that tells your coding agent how to connect this website']]
      : folder ? [] : [[`npx cloudlake connect ${at} <folder>`, 'Get a prompt that tells your coding agent how to connect a website or Studio']]),
  ]
}
