// cloudlake create: a new Cloudlake in the person's own Cloudflare account.
// Everything only they can do is looked at before anything is made. It stops
// rather than touch what exists; run again after a failure, it carries on with
// what it made itself.
import {spawnSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, relative} from 'node:path'
import {CloudflareError, chooseAccount, cloudflare, explained, home, login, wrangler} from './cloudflare.mjs'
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
  subdomain: {type: 'string'}, 'no-open': {type: 'boolean'},
}
export const help = `Makes a new Cloudlake in your Cloudflare account and opens its dashboard.

  npx cloudlake create
  npx cloudlake create --name "Acme" --region eu --domain cms.example.com --email me@example.com --yes

  --name <name>       what people see in the dashboard and when they sign in; can be changed later
  --id <id>           the project ID in your code, for good: lowercase letters, digits and dashes.
                      Made from the name when left out
  --region <region>   where content is kept, for good: ${REGIONS.map(({code}) => code || 'auto').join(', ')}
  --domain <address>  an address under a domain in the same Cloudflare account; workers.dev when left out
  --account <name>    which Cloudflare account, when the login has several
  --email <address>   the first admin; the address of the Cloudflare login when left out
  --admin <name>      their name
  --no-open           does not open the browser`

const NAME = /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/
// What Unicode does not take apart into a letter and its mark.
const LETTERS = {ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ð: 'd', þ: 'th', ł: 'l', đ: 'd', ı: 'i'}
const slug = (text) => text.toLowerCase().replace(/[øæœßðþłđı]/g, (one) => LETTERS[one]).normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 40).replace(/-+$/, '')
/** A project ID from a name that people read. `wrong` says what is not possible with one; then it gets a number. */
export function idFrom(title, wrong = () => undefined) {
  const made = slug(title)
  const start = NAME.test(made) ? made : made ? `${made}-cloudlake` : 'cloudlake'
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
  const files = () => boxes(account)
  // All at once and under one line: what somebody types between two questions would land in the next.
  let [pays, has, subdomain] = await waiting('Looking at the account', () => Promise.all([paid(), files(), subdomainOf(account)]))
  if (!pays) await theirTurn('Cloudlake needs Cloudflare\'s Workers Paid plan: $5 a month for the whole account, however many Cloudlakes it has.', `https://dash.cloudflare.com/${account.id}/workers/plans`, paid)
  if (!has) await theirTurn('R2, Cloudflare\'s file storage, is not switched on in this account yet. 10 GB are free.', `https://dash.cloudflare.com/${account.id}/r2/overview`, files)
  if (!subdomain) {
    const wanted = given.subdomain ?? await ask('This account has no workers.dev address yet. Which name? It is public, and for the whole account', {flag: '--subdomain', start: slug(account.name)})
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
const NAMELESS = 'Cloudlake'
const automatic = {value: '', label: 'Automatic', hint: 'close to you, recommended'}

/** The questions, as fields for form.mjs. `own`: what was given as options. */
export function questions({account, own = {}, wrong, workers, domains, person, email, folder}) {
  const at = ({id}) => `${id}.${workers}`
  const ownDomain = ({domain}) => domain !== ''
  const domainOf = (host = '') => domains.find(({name}) => host.endsWith(`.${name}`))?.name
  return {
    title: 'New Cloudlake', side: account.name,
    text: 'A content backend in your own Cloudflare account, for one website or many.',
    own,
    fields: [
      {
        id: 'title', label: 'Name', group: 1, auto: () => NAMELESS, check: (text) => (text.length > 100 ? 'At most 100 characters' : undefined),
        guide: () => [
          'What people see in the dashboard and when they sign in. You can change it later.',
          'One Cloudlake can serve several websites: give each its own dataset. They share the people and API tokens, so make a second Cloudlake when those must stay apart, for example for a client.',
        ],
      },
      {
        id: 'id', label: 'Project ID', group: 1, auto: ({title}) => idFrom(title, wrong), check: wrong, shape: (text) => text.toLowerCase().replace(/[\s_]/g, '-'),
        guide: () => ['The projectId in your code and Studio. It cannot be changed later.', 'It follows the name until you type another one here. Empty it, and it follows again.', 'The Worker and the database at Cloudflare get the same name.'],
      },
      {
        id: 'domain', label: 'Address', group: 2, auto: () => '',
        options: () => [{value: '', label: 'workers.dev', hint: 'works at once, recommended'}, ...domains.map(({name, status}) => ({value: name, label: name, hint: status === 'active' ? undefined : 'not active yet'}))],
        // cms.example.com becomes cms.example.org.
        changes(given, to) {
          const from = domainOf(given.host)
          if (to && from) given.host = given.host.slice(0, -from.length) + to
          else if (to) delete given.host
        },
        below: (values) => (ownDomain(values) || wrong(values.id) ? undefined : `https://${at(values)}`),
        guide: () => [
          'Where the dashboard and the API answer.', 'workers.dev comes with your Cloudflare account and needs no setup.',
          domains.length ? 'You can use one of your domains now, or add it any time. The workers.dev address goes on working:' : 'For an address of your own, add a domain to this Cloudflare account. Then:', 'npx cloudlake domain',
        ],
      },
      {
        id: 'host', label: 'At', group: 2, when: ownDomain, auto: ({id, domain}) => (domain ? `${id}.${domain}` : ''),
        shape: (text) => text.toLowerCase().replace(/^https?:\/\//, '').replace(/\s/g, ''),
        check(text, {domain}) {
          if (!HOST.test(text) || !text.endsWith(`.${domain}`)) return `An address under ${domain}, such as cms.${domain}`
          try {
            zoneOf(text, domains)
          } catch (error) {
            return error.message.split('\n')[0]
          }
        },
        guide: () => ['The whole address. Cloudflare makes the DNS record and the certificate, which can take a few minutes.', 'An address that is in use is never replaced.'],
      },
      {
        id: 'region', label: 'Region', group: 2, auto: () => '',
        options: () => [automatic, ...REGIONS.filter(({code}) => code).map(({code, title}) => ({value: code, label: title}))],
        guide: () => ['Where Cloudflare stores documents, images and people. This cannot be changed later.', 'Automatic is close to where you are now.', 'Must content stay inside the EU or the United States, by law or contract? Then choose "Only in …".'],
      },
      {id: 'person', label: 'Your name', group: 3, auto: () => person, check: (text) => (text ? undefined : 'Enter your name. Editors see it beside your changes'), guide: () => ['You are the first admin. Editors see this name beside what you change.']},
      {
        id: 'email', label: 'Email', group: 3, auto: () => email, check: (text) => (EMAIL.test(text) ? undefined : 'Enter your email address. You sign in with it'),
        guide: () => ['You sign in with this address. You choose the password in the browser, once the dashboard is there.'],
      },
      {
        id: 'studio', label: 'Studio', group: 4, auto: () => Boolean(folder), options: () => [{value: true, label: 'Make one'}, {value: false, label: 'Not now'}],
        below: ({studio, id}) => (studio && !wrong(id) ? `in ${freeFolder(id).shown}` : undefined),
        guide: () => [
          'Sanity Studio, where editors write: a project of its own on this computer, with a media library, AI and Vision. Each is one line in sanity.config.ts.',
          'AI runs on Cloudflare\'s Workers AI. It needs no key, and texts stay at Cloudflare. For another model:', 'npx cloudlake ai setup',
          'To make the Studio later:', 'npx cloudlake studio --new',
        ],
      },
    ],
    after: ({title, id, domain, host}) => [`${bold(title)}  ${dim(`${id}  ${domain ? `https://${host}` : `https://${at({id})}`}`)}`],
    button: {
      label: 'Create', does: 'create', group: 5,
      guide: (values) => [
        `Makes in ${account.name}: one Worker, one D1 database${ownDomain(values) ? ', one DNS record' : ''} and one R2 bucket.`, 'Nothing that is there already is changed.', values.studio ? 'It takes about two minutes. Then you choose a password in the browser.' : 'It takes about a minute. Then you choose a password in the browser.',
      ],
    },
  }
}

export async function run({values: given}) {
  if (given.region === 'auto') given.region = ''
  const missing = [!given.name && '--name', given.region === undefined && '--region', !mode.yes && '--yes'].filter(Boolean)
  if (!interactive() && missing.length) throw new Refused(`Without a terminal, add ${missing.join(', ')}. For example:\n  npx cloudlake create --name acme --region eu --yes\nRegions: ${REGIONS.map(({code, title}) => `${code || 'auto'} (${title})`).join(', ')}. The region can never be changed: ask the person if you do not know.`, {code: 2, missing})

  // The source code of Cloudlake itself is nobody's website.
  const here = inCheckout() ? {} : readProject(process.cwd(), {shallow: true})
  const me = spawnSync('git', ['config', '--get', 'user.name'], {encoding: 'utf8'}).stdout?.trim() ?? ''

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
    if (name !== made.name && settled(name) && recordOf(account, name).made.name) return `You began "${name}" and did not finish it. To go on with it: npx cloudlake create --id ${name}`
    const [worker, database, bucket] = [workers.find(({id}) => id === name), databases.find((one) => one.name === name), buckets.find((one) => one.name === `${name}-media`)]
    if (worker && ours(name, 'worker', worker.created_on)) return
    if (existing.some((one) => one.name === name)) return `You have a Cloudlake "${name}" already: npx cloudlake open -c ${name}`
    if (worker) return `There is already a Worker "${name}" in this account`
    if (database && !ours(name, 'database', database.created_at)) return `There is already a D1 database "${name}" in this account`
    if (bucket && !ours(name, 'bucket', bucket.creation_date)) return `There is already an R2 bucket "${name}-media" in this account`
  }
  const wrong = (name) => (!NAME.test(name) ? '3 to 42 lowercase letters, digits and dashes, starting with a letter' : taken(name))
  const named = given.id ?? (given.name && idFrom(given.name))
  const before = named ? recordOf(account, named).made : {}
  if (named && settled(named)) made = before
  const begun = interactive() && !mode.yes && !named ? unfinished(account).filter(({name}) => settled(name)) : []
  if (begun.length) made = await choose('Go on with one that was not finished?', [...begun.map((one) => [one, one.title ?? one.name, one.name]), [{}, 'No, make a new one']], {flag: '--name'})

  let want
  if (made.name) {
    if (given.region !== undefined && given.region !== made.region) throw new Refused(`${made.name} was begun with region ${made.region || 'auto'}, and that cannot be changed. Go on with --region ${made.region || 'auto'}, or ${made.worker ? `remove it first: npx cloudlake remove -c ${made.name}` : 'make a new one with another --id'}`, {code: 2})
    note(`Going on with ${made.title ?? made.name}, which was not finished`)
    want = {title: made.title ?? made.name, id: made.name, region: made.region, host: given.domain ?? made.hostname, person: made.person, email: given.email ?? made.email, studio: made.studio}
  } else if (interactive() && !mode.yes) {
    // What was answered before nothing could be made is there again.
    const own = {title: given.name ?? before.title, id: given.id ?? before.name, region: given.region ?? before.region, host: given.domain ?? (domains.some(({name, status}) => status === 'active' && before.hostname?.endsWith(`.${name}`)) ? before.hostname : undefined), person: given.admin ?? before.person, email: given.email ?? before.email, studio: before.studio}
    if (own.host) own.domain = zoneOf(own.host, domains).name
    want = await form(questions({
      account, wrong, domains, workers: `${subdomain}.workers.dev`, person: me, email: mine ?? '', folder: !here.studio,
      own: Object.fromEntries(Object.entries(own).filter(([, value]) => value !== undefined)),
    }))
    if (want === CANCELLED) throw new Refused('Nothing was made.', {code: 130})
    if (want.domain === '') want.host = ''
  } else want = {title: given.name, id: named, region: given.region, host: given.domain, person: given.admin, email: given.email}
  const {title, id: name, region, host: hostname = '', studio = false} = want
  if (wrong(name)) throw new Refused(`${wrong(name)}\nChoose another --name or --id for a new one.`, {code: 2})
  if (!REGIONS.some(({code}) => code === region)) throw new Refused(`There is no region "${region}". There is: ${REGIONS.map(({code}) => code || 'auto').join(', ')}`, {code: 2})
  if (hostname) zoneOf(hostname, domains)
  const email = want.email ?? mine ?? (await ask('Your email address, to sign in with', {flag: '--email', check: (text) => (EMAIL.test(text) ? undefined : 'That is not an email address')}))
  const person = want.person || me || email.split('@')[0]
  const workersUrl = `https://${name}.${subdomain}.workers.dev`
  const record = recordOf(account, name)
  made = record.made
  record.add({name, title, region, hostname, email, person, studio})
  mode.stopped = `Run it again, and it goes on where it stopped: npx cloudlake create --id ${name}`

  // 3. Making it. What was made is written down at once.
  const trying = (what) => record.add({tried: {...made.tried, [what]: Date.now()}})
  await during('Database and file storage', async (step) => {
    // What was written down can be gone since.
    if (!databases.some((one) => one.uuid === made.database)) {
      trying('database')
      const id = databases.find((one) => one.name === name)?.uuid ?? /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec((await wrangler(['d1', 'create', name, ...placed(region)], {account: account.id})).output)?.[0]
      if (!id) throw new Refused('Cloudflare made the database but did not say its ID. Run this again.')
      record.add({database: id})
    }
    if (!buckets.some((one) => one.name === made.bucket)) {
      trying('bucket')
      for (let n = 0; !buckets.some((one) => one.name === `${name}-media`); n++) {
        const {ok, output} = await wrangler(['r2', 'bucket', 'create', `${name}-media`, ...placed(region)], {account: account.id, allowFailure: true})
        if (ok) break
        // Cloudflare keeps the name of a deleted bucket for a minute.
        if (!output.includes('10073') || n === 10) throw new Refused(explained(output))
        step('File storage: Cloudflare frees the name of the deleted one within a minute')
        await pause(10_000)
      }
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
        body: JSON.stringify({code: made.code, name: person, email, title, ...(process.env.CLOUDLAKE_ADMIN_PASSWORD && {password: process.env.CLOUDLAKE_ADMIN_PASSWORD})}),
      })
      // 409: an earlier run came this far. A secret can take a moment to arrive.
      if (answer.status === 201 || answer.status === 409) break
      if (n === 15 || ![403, 503].includes(answer.status)) throw new Refused(`Setting up answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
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
  const opened = given['no-open'] || !interactive() ? {opened: false} : await enter(lake)
  if (opened.opened) {
    done('Your dashboard is open in the browser. Choose your password there')
    say(`  ${dim(`On another device: npx cloudlake open -c ${name} --link`)}`)
  } else if (interactive() && !given['no-open']) say(`\nOpen your dashboard and choose a password. This link works once, within 15 minutes:\n\n  ${(await linkFor(lake)).link}\n`)
  let folder
  if (studio && interactive()) {
    Object.assign(process.env, {CLOUDLAKE: name, CLOUDLAKE_ACCOUNT: account.id})
    // The Cloudlake is there, whatever happens to the Studio.
    folder = await make({name, title, url: lake.url, account}, {all: true}, freeFolder(name).folder).then((it) => it.folder, (error) => {
      if (!(error instanceof Refused) || error.code === 130) throw error
      note(`${error.message}\n  Your Cloudlake is ready. The Studio, again: npx cloudlake studio --new -c ${name}`)
    })
  }
  const next = nextSteps(name, here, folder)
  if (mode.json) return answer({name, title, project: name, url: lake.url, workersUrl, dashboard: `${lake.url}/admin`, account: account.name, region: region || 'auto', next: next.map(([command]) => command)})
  if (!interactive() || given['no-open']) say(`\nThe dashboard: npx cloudlake open -c ${name}`)
  say(`\n${bold('Next')}\n${next.map(([command, why]) => `  ${command}\n    ${dim(why)}`).join('\n')}`)
}

function nextSteps(name, here, folder) {
  const at = `-c ${name}`
  const way = folder && relative(process.cwd(), folder)
  return [
    ...(folder ? [[`cd ${way} && npm run dev`, 'The Studio on this computer, at http://localhost:3333'], [`npx cloudlake studio ${way} --deploy ${at}`, 'The Studio online, in your Cloudflare account']] : []),
    ...(here.project ? [[`npx cloudlake import ${at} --site .`, `Copies the content of Sanity project ${here.project}, which this folder uses`]] : []),
    here.packages && here.uses ? [`npx cloudlake connect ${at}`, 'A prompt for your coding agent, to connect this website']
      : [`npx cloudlake connect ${at} <folder>`, 'A prompt for your coding agent, to connect a website or Studio you have'],
    ...(here.studio || folder ? [] : [[`npx cloudlake studio --new ${at}`, 'A new Sanity Studio for it, in a folder of its own']]),
  ]
}
