// cloudlake create: a new Cloudlake in the person's own Cloudflare account.
// Everything only they can do is looked at before anything is made. It stops
// rather than touch what exists; run again after a failure, it carries on with
// what it made itself.
import {spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, relative} from 'node:path'
import {CloudflareError, chooseAccount, cloudflare, explained, home, login, wrangler} from './cloudflare.mjs'
import {add as addDemo, next as demoSteps} from './demo.mjs'
import {deploy} from './deploy.mjs'
import {HOST, answers, attach, zoneOf, zones} from './domains.mjs'
import {form} from './form.mjs'
import {enter, introduce, lakes, linkFor, patient, pings, subdomainOf} from './lakes.mjs'
import {readProject} from './move/project.mjs'
import {inCheckout} from './places.mjs'
import {REGIONS, placed} from './regions.mjs'
import {freeFolder, make} from './studio.mjs'
import {CANCELLED} from './tui.mjs'
import {Refused, answer, ask, bold, browse, choose, dim, done, during, interactive, mode, note, pause, say, sure, waiting} from './ui.mjs'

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
  --email <address>   The email address of the first admin. The default is your Cloudflare login.
  --admin <name>      The name of the first admin.
  --subdomain <name>  The workers.dev name of your Cloudflare account, if it has none yet.
  --demo              Add a demo website with sample content, and a Studio to edit it.
  --no-open           Do not open the browser.`

const NAME = /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/
// What Unicode does not take apart into a letter and its mark.
const LETTERS = {ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ð: 'd', þ: 'th', ł: 'l', đ: 'd', ı: 'i'}
const slug = (text) => text.toLowerCase().replace(/[øæœßðþłđı]/g, (one) => LETTERS[one]).normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 40).replace(/-+$/, '')
/** A project ID from a name that people read. `wrong` says what is not possible with one; then it gets a number. */
export function idFrom(title, wrong = () => undefined) {
  if (!title.trim()) return ''
  const made = slug(title)
  // The ending keeps it apart from the website's own Worker, which often has the name of the project.
  const start = made.includes('cloudlake') ? made : made ? `${made.slice(0, 30).replace(/-+$/, '')}-cloudlake` : 'cloudlake'
  for (let n = 1; n < 100; n++) {
    const id = n === 1 ? start : `${start.slice(0, 39)}-${n}`
    if (!wrong(id)) return id
  }
  return start
}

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
const EXAMPLE = 'Acme Website'
const FIXED = 'You cannot change this later'
const automatic = {value: '', label: 'Automatic', hint: 'recommended, close to you'}

/** The questions, as fields for form.mjs. `own`: what was given as options. */
export function questions({account, own = {}, wrong, workers, domains, used = [], person, email, folder}) {
  const at = ({id}) => `${id}.${workers}`
  const ownDomain = ({domain}) => domain !== ''
  const domainOf = (host = '') => domains.find(({name}) => host.endsWith(`.${name}`))?.name
  return {
    title: 'New Cloudlake', side: account.name,
    text: 'A Cloudlake stores the content of a website in your own Cloudflare account.',
    own,
    fields: [
      {
        id: 'title', label: 'Name', group: 1, hint: EXAMPLE, check: (text) => (!text ? `Enter a name, such as ${EXAMPLE}` : text.length > 100 ? 'Use at most 100 characters' : undefined),
        guide: () => [
          'You can change the name later, but not the project ID.',
          'Most people create one Cloudlake per project and use the name of the project.',
          'A Cloudlake has its own editors, permissions and API tokens. Inside it, datasets keep content apart, such as production and development.',
          'You can also run several websites from one Cloudlake, with a dataset for each. Every editor can then edit all of them.',
        ],
      },
      {
        id: 'id', label: 'Project ID', group: 1, auto: ({title}) => idFrom(title, wrong), check: wrong, shape: (text) => text.toLowerCase().replace(/[\s_]/g, '-'),
        below: () => FIXED,
        guide: () => [
          'The projectId in your code and in Sanity Studio. You cannot change it later, even if you change the name.',
          'It follows the name until you type your own. Clear the field to follow the name again.',
          'The Worker and the database in your Cloudflare account get the same name. The ending -cloudlake keeps them apart from your website.',
        ],
      },
      {
        id: 'domain', label: 'Address', group: 2, auto: () => '',
        options: () => [{value: '', label: 'workers.dev', hint: 'recommended, no setup'}, ...domains.map(({name, status}) => ({value: name, label: name, hint: status === 'active' ? undefined : 'not active yet'}))],
        // cms.example.com becomes cms.example.org.
        changes(given, to) {
          const from = domainOf(given.host)
          if (to && from) given.host = given.host.slice(0, -from.length) + to
          else if (to) delete given.host
        },
        below: (values) => (ownDomain(values) || wrong(values.id) ? undefined : `https://${at(values)}`),
        guide: () => [
          'The address of the dashboard and the API.', 'Your Cloudflare account includes a workers.dev address. It works right away.',
          domains.length ? 'You can also use one of your own domains, now or later. The workers.dev address keeps working. To add a domain later, run:' : 'To use your own domain, add it to this Cloudflare account. Then run:', 'npx cloudlake domain',
        ],
      },
      {
        id: 'host', label: 'Subdomain', group: 2, when: ownDomain,
        auto: ({id, domain}) => (!domain ? '' : used.includes(`cms.${domain}`) ? `${id || 'content'}.${domain}` : `cms.${domain}`),
        shape: (text) => text.toLowerCase().replace(/^https?:\/\//, '').replace(/\s/g, ''),
        check(text, {domain}) {
          if (!HOST.test(text) || !text.endsWith(`.${domain}`)) return `Enter an address under ${domain}, such as cms.${domain}`
          if (used.includes(text)) return 'Another Cloudlake uses this address'
          try {
            zoneOf(text, domains)
          } catch (error) {
            return error.message.split('\n')[0]
          }
        },
        guide: () => ['The full address, including the domain. Cloudflare creates the DNS record and the certificate. That can take a few minutes.', 'Setup never replaces an address that is already in use.'],
      },
      {
        id: 'region', label: 'Region', group: 2, auto: () => '', below: () => FIXED,
        options: () => [automatic, ...REGIONS.filter(({code}) => code).map(({code, title}) => ({value: code, label: title}))],
        guide: () => ['Where Cloudflare stores your documents, images and user accounts. You cannot change it later.', 'Automatic picks a region close to you.', 'If a law or contract says that content must stay in the EU or the United States, choose "Only in the EU" or "Only in the United States".'],
      },
      {id: 'person', label: 'Your name', group: 3, auto: () => person, check: (text) => (text ? undefined : 'Enter your name'), guide: () => ['You become the first admin. Other editors see this name next to your changes.']},
      {
        id: 'email', label: 'Email', group: 3, auto: () => email, check: (text) => (EMAIL.test(text) ? undefined : 'Enter an email address'),
        guide: () => ['You sign in with this address. You choose a password in the browser after setup.'],
      },
      {
        id: 'studio', label: 'Studio', group: 4, auto: () => Boolean(folder), options: () => [{value: true, label: 'Create one'}, {value: false, label: 'Skip'}],
        below: ({studio, id}) => (studio && !wrong(id) ? `in ${freeFolder(id).shown}` : undefined),
        guide: () => [
          'Sanity Studio is where editors write. Setup creates one in a new folder on this computer, with plugins for media, AI and Vision.',
          'AI uses Cloudflare Workers AI and needs no API key. To use another model, run:', 'npx cloudlake ai setup',
          'To create a Studio later, run:', 'npx cloudlake studio --new',
        ],
      },
      {
        id: 'demo', label: 'Demo website', group: 4, when: ({studio}) => studio, auto: () => false, options: () => [{value: false, label: 'Skip'}, {value: true, label: 'Add it', hint: 'with sample content'}],
        below: ({demo, studio, id}) => (demo && studio && !wrong(id) ? `https://${id}-website.${workers}` : undefined),
        guide: () => [
          'A small website about lakes, with sample notes, pages and images. Use it to try the Studio with a live preview, or as the start of your own website.',
          'Setup creates the website in a new folder on this computer and publishes it to your Cloudflare account. The Studio gets the matching document types and a Preview tab.',
          'To add it later, run:', 'npx cloudlake demo',
        ],
      },
    ],
    after: ({title, id, domain, host}) => [`${bold(title)}  ${dim(`${id}  ${domain ? `https://${host}` : `https://${at({id})}`}`)}`],
    button: {
      label: 'Create', does: 'create', group: 5,
      guide: (values) => [
        `Creates a Worker, a D1 database${ownDomain(values) ? ', a DNS record' : ''} and an R2 bucket in ${account.name}. It changes nothing that you already have there.`,
        `This takes about ${values.studio ? (values.demo ? 'four minutes' : 'two minutes') : 'one minute'}. Then you choose a password in the browser.`,
      ],
    },
  }
}

export async function run({values: given}) {
  if (given.region === 'auto') given.region = ''
  const missing = [!given.name && '--name', given.region === undefined && '--region', !mode.yes && '--yes'].filter(Boolean)
  if (!interactive() && missing.length) throw new Refused(`Add ${missing.join(', ')}. There is no terminal to ask in. For example:\n  npx cloudlake create --name "Acme Website" --region eu --yes\nRegions: ${REGIONS.map(({code, title}) => `${code || 'auto'} (${title})`).join(', ')}.\nThe region cannot be changed later. If you do not know which one to use, ask the user.`, {code: 2, missing})

  // The source code of Cloudlake itself is nobody's website.
  const here = inCheckout() ? {} : readProject(process.cwd(), {shallow: true})
  const me = spawnSync('git', ['config', '--get', 'user.name'], {encoding: 'utf8'}).stdout?.trim() ?? ''

  // 1. The account, and what only its owner can switch on.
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

  let want
  if (made.name) {
    if (given.region !== undefined && given.region !== made.region) throw new Refused(`${made.name} already uses the region ${made.region || 'auto'}, which cannot be changed. To continue, use --region ${made.region || 'auto'}. To start over, ${made.worker ? `run: npx cloudlake remove -c ${made.name}` : 'use another --id.'}`, {code: 2})
    note(`Continuing the setup of ${made.title ?? made.name}`)
    want = {title: made.title ?? made.name, id: made.name, region: made.region, host: given.domain ?? made.hostname, person: made.person, email: given.email ?? made.email, studio: made.studio, demo: made.demo}
  } else if (interactive() && !mode.yes) {
    // What was answered before nothing could be made is there again.
    const own = {title: given.name ?? before.title, id: given.id ?? before.name, region: given.region ?? before.region, host: given.domain ?? (domains.some(({name, status}) => status === 'active' && before.hostname?.endsWith(`.${name}`)) ? before.hostname : undefined), person: given.admin ?? before.person, email: given.email ?? before.email, studio: before.studio, demo: given.demo ?? before.demo}
    if (own.demo) own.studio = true
    if (own.host) own.domain = zoneOf(own.host, domains).name
    want = await form(questions({
      account, wrong, domains, used: existing.flatMap((one) => one.domains), workers: `${subdomain}.workers.dev`, person: me, email: mine ?? '', folder: !here.studio,
      own: Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined)),
    }))
    if (want === CANCELLED) throw new Refused('Nothing was created.', {code: 130})
    if (want.domain === '') want.host = ''
  } else want = {title: given.name, id: named, region: given.region, host: given.domain, person: given.admin, email: given.email, demo: given.demo}
  const {title, id: name, region, host: hostname = '', studio = false, demo = false} = want
  if (wrong(name)) throw new Refused(`${wrong(name)}\nFor a new Cloudlake, use another --name or --id.`, {code: 2})
  if (!REGIONS.some(({code}) => code === region)) throw new Refused(`Unknown region "${region}". Use one of ${REGIONS.map(({code}) => code || 'auto').join(', ')}`, {code: 2})
  if (hostname) zoneOf(hostname, domains)
  const email = want.email ?? mine ?? (await ask('Your email address for signing in', {flag: '--email', check: (text) => (EMAIL.test(text) ? undefined : 'Enter an email address')}))
  const person = want.person || me || email.split('@')[0]
  const workersUrl = `https://${name}.${subdomain}.workers.dev`
  const record = recordOf(account, name)
  made = record.made
  record.add({name, title, region, hostname, email, person, studio, demo})
  mode.stopped = `To continue where it stopped, run: npx cloudlake create --id ${name}`

  // 3. Making it. What was made is written down at once.
  const trying = (what) => record.add({tried: {...made.tried, [what]: Date.now()}})
  await during('Creating the database and file storage', async (step) => {
    // What was written down can be gone since.
    if (!databases.some((one) => one.uuid === made.database)) {
      trying('database')
      const id = databases.find((one) => one.name === name)?.uuid ?? /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec((await wrangler(['d1', 'create', name, ...placed(region)], {account: account.id})).output)?.[0]
      if (!id) throw new Refused('Cloudflare created the database but did not return its ID. Run this command again.')
      record.add({database: id})
    }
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
    return 'Created the database and file storage'
  })
  const lake = {name, project: name, account, database: made.database, bucket: made.bucket, region, workersUrl, url: workersUrl}
  if (!made.code) record.add({code: randomBytes(24).toString('base64url')})
  await during('Uploading the server', async (step) => {
    trying('worker')
    await deploy(lake, {secrets: {SETUP_CODE: made.code}, step: (what) => step(`Uploading the server: ${what.toLowerCase()}`)})
    record.add({worker: true})
    return 'Uploaded the server'
  })
  await during('Waiting for the new address', async () => {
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
    return `${bold(title)} is ready at ${workersUrl}`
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

  // 4. What goes into folders on this computer.
  let folder, site, failed
  // The Cloudlake is there, whatever happens to the rest.
  const later = (what, command) => (error) => {
    if (!(error instanceof Refused) || error.code === 130) throw error
    failed = {error: error.message, retry: `npx cloudlake ${command} -c ${name}`}
    note(`${error.message}\n  Your Cloudlake is ready. To try ${what} again, run: npx cloudlake ${command} -c ${name}`)
  }
  if (demo || (studio && interactive())) Object.assign(process.env, {CLOUDLAKE: name, CLOUDLAKE_ACCOUNT: account.id})
  if (demo) site = await addDemo(lake, {title}).catch(later('the demo website', 'demo'))
  else if (studio && interactive()) folder = await make({name, title, url: lake.url, account}, {all: true}, freeFolder(name).folder).then((it) => it.folder, later('the Studio', 'studio --new'))
  // 5. In. Last of all: with the password they choose there, everyone signed in before is signed out, this command too.
  const opened = given['no-open'] || !interactive() ? {opened: false} : await enter(lake)
  if (opened.opened) {
    done('Opened the dashboard in your browser. Choose your password there')
    say(`  ${dim(`To open it on another device, run: npx cloudlake open -c ${name} --link`)}`)
  } else if (interactive() && !given['no-open']) say(`\nOpen the dashboard and choose a password. This link works once and expires in 15 minutes:\n\n  ${(await linkFor(lake)).link}\n`)
  const next = nextSteps(name, here, folder, site, failed)
  if (mode.json) return answer({name, title, project: name, url: lake.url, workersUrl, dashboard: `${lake.url}/admin`, account: account.name, region: region || 'auto', ...(site && {website: site.url, folders: {website: site.folder, studio: site.studio}}), ...(failed && {failed}), next: next.map(([command]) => command)})
  if (!interactive() || given['no-open']) say(`\nTo open the dashboard, run: npx cloudlake open -c ${name}`)
  say(`\n${bold('Next')}\n${next.map(([command, why]) => `  ${command}\n    ${dim(why)}`).join('\n')}`)
}

function nextSteps(name, here, folder, site, failed) {
  const at = `-c ${name}`
  const way = folder && relative(process.cwd(), folder)
  return [
    ...(failed ? [[failed.retry, 'Finish what did not work']] : []),
    ...(site ? demoSteps(name, site) : []),
    ...(folder ? [[`cd ${way} && npm run dev`, 'Start the Studio on this computer, at http://localhost:3333'], [`npx cloudlake studio ${way} --deploy ${at}`, 'Publish the Studio to your Cloudflare account']] : []),
    ...(here.project ? [[`npx cloudlake import ${at} --site .`, `Copy the content of Sanity project ${here.project}, which this folder uses`]] : []),
    here.packages && here.uses ? [`npx cloudlake connect ${at}`, 'Get a prompt that tells your coding agent how to connect this website']
      : [`npx cloudlake connect ${at} <folder>`, 'Get a prompt that tells your coding agent how to connect a website or Studio'],
    ...(here.studio || folder || site || failed ? [] : [[`npx cloudlake studio --new ${at}`, 'Create a Sanity Studio in a new folder']]),
  ]
}
