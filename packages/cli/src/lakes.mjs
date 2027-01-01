// The Cloudlakes somebody has. They are found by asking Cloudflare, so any
// computer and any colleague with access to the account sees the same ones, and
// there is no file to lose. For a day this computer remembers where they are, but
// never what they are like: that is asked each time.
import {createHash, randomBytes} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {chooseAccount, cloudflare, home, login, wantedAccount} from './cloudflare.mjs'
import {STUDIO_OF, WEBSITE_OF} from './deploy.mjs'
import {localProject} from './places.mjs'
import {Refused, browse, choose, interactive, mode, note, pause, waiting} from './ui.mjs'
import {VERSION, compare} from './version.mjs'

const binding = (all, type, name) => all.find((one) => one.type === type && (!name || one.name === name))

async function read(account, name, subdomain, scripts) {
  const settings = (worker) => cloudflare(`/accounts/${account.id}/workers/scripts/${worker}/settings`)
  const [studio, website] = [`${name}-studio`, `${name}-website`]
  // The name alone does not make it ours.
  const isOurs = async (worker, mark) => {
    if (scripts && !scripts.has(worker)) return false
    const it = await settings(worker).catch((error) => { if (error.more?.status === 404) return {}; throw error })
    return binding(it.bindings ?? [], 'plain_text', mark)?.text === name
  }
  const [{bindings = []}, domains, ours, site] = await Promise.all([
    settings(name),
    cloudflare(`/accounts/${account.id}/workers/domains`).catch(() => []),
    isOurs(studio, STUDIO_OF), isOurs(website, WEBSITE_OF),
  ])
  const [db, media, project] = [binding(bindings, 'd1', 'DB'), binding(bindings, 'r2_bucket', 'MEDIA'), binding(bindings, 'plain_text', 'PROJECT_ID')]
  if (!db || !media || !project) return
  const own = (worker) => domains.filter(({service}) => service === worker).map(({hostname}) => hostname)
  const workers = subdomain && `https://${name}.${subdomain}.workers.dev`
  const at = own(name)
  const [studioAt] = own(studio)
  return {
    name, account, subdomain, project: project.text, version: binding(bindings, 'plain_text', 'CLOUDLAKE_VERSION')?.text,
    region: binding(bindings, 'plain_text', 'REGION')?.text ?? '', database: db.database_id ?? db.id, bucket: media.bucket_name, jurisdiction: media.jurisdiction,
    workersUrl: workers, domains: at, url: at[0] ? `https://${at[0]}` : workers,
    ...(ours && {studio: {name: studio, url: studioAt ? `https://${studioAt}` : subdomain && `https://${studio}.${subdomain}.workers.dev`}}),
    ...(site && {website: {name: website, url: own(website)[0] ? `https://${own(website)[0]}` : subdomain && `https://${website}.${subdomain}.workers.dev`}}),
  }
}

export const subdomainOf = (account) => cloudflare(`/accounts/${account.id}/workers/subdomain`).then((found) => found?.subdomain, () => undefined)

/** All Cloudlakes in these accounts. A Worker with both of our object classes is one. */
export async function lakes(accounts) {
  const list = accounts ?? (wantedAccount() ? [await chooseAccount()] : (await login()).accounts)
  const found = await Promise.all(list.map(async (account) => {
    try {
      const objects = await cloudflare(`/accounts/${account.id}/workers/durable_objects/namespaces?per_page=1000`)
      const has = (name) => new Set(objects.filter((one) => one.class === name).map((one) => one.script))
      const logs = has('Log')
      const names = [...has('Dataset')].filter((name) => name && logs.has(name))
      if (!names.length) return []
      const [subdomain, scripts] = await Promise.all([subdomainOf(account), cloudflare(`/accounts/${account.id}/workers/scripts`)])
      return Promise.all(names.map((name) => read(account, name, subdomain, new Set(scripts.map(({id}) => id)))))
    } catch (error) {
      // An account one may not look into has none of ours. Any other trouble has to be known.
      if (list.length === 1 || ![401, 403].includes(error.more?.status)) throw error
      return []
    }
  }))
  const all = found.flat().filter(Boolean).sort((a, b) => a.name.localeCompare(b.name))
  if (!accounts && !wantedAccount()) await remember(all)
  return all
}

const PLACES = () => home('places.json')
const DAY_MS = 24 * 3_600_000
let email
async function remember(all) {
  const places = all.map(({name, account, subdomain, url, workersUrl}) => ({name, account: {id: account.id, name: account.name}, subdomain, at: [url, workersUrl]}))
  try {
    mkdirSync(home(), {recursive: true, mode: 0o700})
    writeFileSync(PLACES(), JSON.stringify({time: Date.now(), email: (await login()).email, places}), {mode: 0o600})
  } catch {
    // Then the next command looks for them again.
  }
}
/** The one with this name or address, as it is now, without looking through all accounts. Nothing when that is not certain. */
async function remembered(wanted) {
  try {
    const known = JSON.parse(readFileSync(PLACES(), 'utf8'))
    if (!(Date.now() - known.time < DAY_MS)) return
    const account = wantedAccount()?.toLowerCase()
    const found = known.places.filter((one) => (one.name === wanted || one.at.includes(wanted)) && (!account || [one.account.id, one.account.name.toLowerCase()].includes(account)))
    if (found.length !== 1) return
    const lake = await read(found[0].account, found[0].name, found[0].subdomain)
    email = known.email
    return lake
  } catch {
    // Gone, or another login: the search says what is the matter.
  }
}

/** The address in the settings of a folder, which `cloudlake connect` put there. */
export function addressIn(folder = process.cwd()) {
  for (const file of ['.env.local', '.env']) {
    const path = join(folder, file)
    const found = existsSync(path) && /^\s*(?:export\s+)?\w*CLOUDLAKE_URL\s*=\s*["']?(https:\/\/[^\s"']+)/m.exec(readFileSync(path, 'utf8'))?.[1]
    if (found) return found.replace(/\/$/, '')
  }
}

/** What somebody has to add to a command for this one: nothing in its own folder, or when there is no other. */
export const which = (lake) => (lake.only || [lake.url, lake.workersUrl].includes(localProject()?.address ?? addressIn()) ? '' : ` -c ${lake.name}`)

/** The one a command is about: by name or address, by this folder, the only one, or asked. */
export const pick = (wanted = process.env.CLOUDLAKE) => (picked ??= choice(wanted).catch((error) => { picked = undefined; throw error }))
let picked

async function choice(wanted) {
  const here = localProject()?.address ?? addressIn()
  const known = (wanted || here) && await waiting('Connecting', () => remembered((wanted || here).replace(/\/$/, '')))
  if (known) return known
  await login()
  const all = await waiting('Looking for your Cloudlakes', lakes)
  if (!all.length) throw new Refused('This Cloudflare account has no Cloudlake yet. To create one, run: npx cloudlake create')
  const names = all.map(({name, url, account}) => `  ${name}  ${url}  ${account.name}`).join('\n')
  const is = (address) => (one) => [one.url, one.workersUrl].includes(address)
  if (wanted) {
    const found = all.filter((one) => one.name === wanted || is(wanted.replace(/\/$/, ''))(one) || one.domains.includes(wanted))
    if (found.length === 1) return found[0]
    throw new Refused(found.length ? `Several accounts have a Cloudlake "${wanted}". Use its address instead:\n${names}` : `There is no Cloudlake "${wanted}". Your Cloudlakes are:\n${names}`, {code: 2})
  }
  const near = here && all.find(is(here))
  if (near) return near
  if (here) throw new Refused(`This folder is connected to ${here}, but your Cloudflare login has no access to it. Choose another one with -c <id>:\n${names}`, {code: 2, missing: '-c'})
  if (all.length === 1) return Object.assign(all[0], {only: true})
  if (!interactive()) throw new Refused(`You have several Cloudlakes. Add -c <id> to choose one:\n${names}`, {code: 2, missing: '-c'})
  const titles = await waiting('Looking for your Cloudlakes', () => titlesOf(all))
  return choose('Which Cloudlake do you want to use?', all.map((one, n) => [one, titles[n], one.url]), {flag: '-c'})
}

// --- Getting in. Whoever may write to a Cloudlake's database could also replace
// the whole program, so making themselves a key gives nothing new away.

export const query = async (lake, sql, params = []) => (await cloudflare(`/accounts/${lake.account.id}/d1/database/${lake.database}/query`, {method: 'POST', body: {sql, params}}))[0].results
const hash = (text) => createHash('sha256').update(text).digest('hex')

export const admins = (lake) => query(lake, `SELECT users.id, users.name, users.email FROM users JOIN members ON members.user_id = users.id
  WHERE members.project_id = ? AND members.role = 'administrator' ORDER BY members.created_at`, [lake.project])

/** What people call it. */
export const nameOf = async (lake) => (await query(lake, 'SELECT name FROM projects WHERE id = ?', [lake.project]))[0]?.name

/** The same for several; the ID of one that does not say. */
export const titlesOf = (all) => Promise.all(all.map((lake) => nameOf(lake).catch(() => undefined).then((title) => title ?? lake.name)))

/** The admin to act as: the one with this Cloudflare login's address, or the first. */
async function admin(lake, as) {
  const all = await admins(lake)
  if (!all.length) throw new Refused(`${lake.name} has no admin yet. To finish its setup, run: npx cloudlake create --id ${lake.name}`)
  const same = (email) => all.find((one) => one.email.toLowerCase() === email?.toLowerCase())
  if (as && !same(as)) throw new Refused(`${as} is not an admin of ${lake.name}. Admins: ${all.map(({email}) => email).join(', ')}`)
  return same(as) ?? same(email ?? (await login()).email) ?? all[0]
}

const sessions = []
/** A key for the commands themselves. It is taken back when the command ends, and dies an hour after that in any case. */
export async function key(lake) {
  const {id} = await admin(lake)
  const made = `cls_${randomBytes(32).toString('base64url')}`
  await query(lake, 'INSERT INTO sessions (hash, user_id, project_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', [hash(made), id, lake.project, Date.now(), Date.now() + 3_600_000])
  sessions.push([lake, hash(made)])
  // Following the log or a long import can take longer than that.
  setInterval(() => query(lake, 'UPDATE sessions SET expires_at = ? WHERE hash = ?', [Date.now() + 3_600_000, hash(made)]).catch(() => {}), 20 * 60_000).unref()
  return made
}
export const giveBack = () => Promise.all(sessions.splice(0).map(([lake, one]) => query(lake, 'DELETE FROM sessions WHERE hash = ?', [one]).catch(() => {})))

/**
 * Tells the Cloudlakes of an account about each other, for the menu in the
 * dashboard: per admin, the others where the same address is an admin too.
 * Only a convenience, so it never makes a command fail.
 */
export async function introduce(account) {
  const known = []
  for (const lake of await lakes([account]).catch(() => [])) {
    // One that is not up to date has no place for this yet.
    const found = await Promise.all([admins(lake), query(lake, 'SELECT name FROM projects WHERE id = ?', [lake.project]), query(lake, 'SELECT count(*) FROM others')]).catch(() => undefined)
    if (found) known.push({lake, emails: found[0].map(({email}) => email.toLowerCase()), title: found[1][0]?.name ?? lake.name})
  }
  await Promise.all(known.map(async ({lake, emails}) => {
    const rows = others(known, lake, emails)
    await query(lake, 'DELETE FROM others')
    if (rows.length) await query(lake, "INSERT INTO others SELECT value ->> 'email', value ->> 'name', value ->> 'url' FROM json_each(?)", [JSON.stringify(rows)])
  })).catch(() => {})
}
export const others = (known, lake, emails) => known.filter((one) => one.lake !== lake).flatMap((one) =>
  emails.filter((email) => one.emails.includes(email)).map((email) => ({email, name: one.title, url: one.lake.url})))

/** Its own address, or the one at workers.dev while that is on its way. */
export const usable = async (lake) => (lake.url === lake.workersUrl || (await pings(lake.url)) ? lake.url : lake.workersUrl)
export const pings = (url) => fetch(`${url}/v1/ping`, {signal: AbortSignal.timeout(8000)}).then(({ok}) => ok, () => false)

/** A code that signs somebody in once. */
async function pass(lake, user, minutes) {
  const code = randomBytes(32).toString('base64url')
  await query(lake, 'INSERT INTO login_codes (hash, user_id, project_id, expires_at) VALUES (?, ?, ?, ?)', [hash(code), user, lake.project, Date.now() + minutes * 60_000])
  return code
}

/** For a browser on another computer or a phone. Works once, for 15 minutes. */
export async function linkFor(lake, {as} = {}) {
  const who = await admin(lake, as)
  return {who, link: `${await usable(lake)}/admin#sid=${await pass(lake, who.id, 15)}`}
}

/**
 * Opens the dashboard for an admin. The code works once and for five minutes.
 * The browser gets it through an address on this computer that also works once:
 * the arguments of a program can be read by others here, an answer cannot.
 */
export async function enter(lake, {as} = {}) {
  const who = await admin(lake, as)
  const url = await usable(lake)
  const plain = {opened: false, who, url: `${url}/admin`}
  if (process.env.CLOUDLAKE_NO_BROWSER) return plain
  const code = await pass(lake, who.id, 5)
  const path = `/${randomBytes(16).toString('hex')}`
  let used
  const seen = new Promise((resolve) => (used = resolve))
  let given = false
  const server = createServer((request, response) => {
    if (request.url !== path || given) return void response.writeHead(404).end()
    given = true
    response.writeHead(302, {location: `${url}/admin#sid=${code}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close'}).end()
    used(true)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const opened = (await browse(`http://127.0.0.1:${server.address().port}${path}`)) && (await Promise.race([seen, pause(20_000)]))
  server.close()
  server.closeAllConnections()
  return {...plain, opened: Boolean(opened)}
}

// --- For the commands that talk to a Cloudlake

/**
 * For a minute or two, a new address is not known everywhere. A change that may
 * have arrived is not sent twice, unless `again` says that this does no harm.
 */
export async function patient(address, {again, ...options} = {}) {
  const careful = !again && (options.method ?? 'GET') !== 'GET'
  for (let n = 0; ; n++) {
    const answer = await fetch(address, {signal: AbortSignal.timeout(120_000), ...options}).catch((error) => {
      if (careful && !/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|CERT|SSL|TLS/i.test(`${error.cause?.code} ${error.cause?.message}`)) throw new Refused(`${new URL(address).origin} did not respond. Check whether the change was made before you try again.`)
    })
    // The Cloudlake itself answers in JSON, also that it does not have something.
    const own = answer?.headers.get('content-type')?.startsWith('application/json')
    if (answer && (own ? careful || answer.status < 500 : answer.status !== 404 && (careful || answer.status < 500))) return answer
    if (n === 40) {
      if (answer) return answer
      throw new Refused(`${new URL(address).origin} does not respond.`)
    }
    if (n === 2 && !mode.json) note('The server is not ready yet. Waiting for it')
    await pause(3000)
  }
}

let connected
/**
 * The server and a key for it. CLOUDLAKE_URL with CLOUDLAKE_TOKEN is for who has
 * no access to Cloudflare: a colleague, an agent, a scheduled job. `url` is for
 * people and their code; the commands themselves go to `at`, which always works.
 */
export function connection() {
  return (connected ??= (async () => {
    const [url, token] = [process.env.CLOUDLAKE_URL?.replace(/\/$/, ''), process.env.CLOUDLAKE_TOKEN]
    const wanted = process.env.CLOUDLAKE
    if (url && token && wanted && ![url, new URL(url).hostname, new URL(url).hostname.split('.')[0], process.env.CLOUDLAKE_PROJECT].includes(wanted)) {
      throw new Refused(`-c is ${wanted}, but CLOUDLAKE_URL is ${url}. Use only one of them.`, {code: 2})
    }
    if (url && token) return {url, at: url, project: process.env.CLOUDLAKE_PROJECT ?? new URL(url).hostname.split('.')[0], key: token}
    const lake = await pick(process.env.CLOUDLAKE ?? url)
    // npx keeps an old copy of this command for as long as nobody asks for the latest.
    if (compare(lake.version, VERSION) > 0) throw new Refused(`${lake.name} has version ${lake.version}, and this command is ${VERSION}. Run it again with: npx cloudlake@latest`)
    return {url: lake.url, at: lake.workersUrl ?? lake.url, project: lake.project, key: token || (await key(lake)), lake}
  })())
}

/** Where to send pictures and files: they keep this address for good, so its own one when that works. */
export const forFiles = async ({at, lake}) => (lake ? usable(lake) : at)

/** One call to the Cloudlake's API: its JSON. */
export async function call(path, method = 'GET', body) {
  const to = await connection()
  const {at} = to
  const ask = () => patient(at + path, {method, headers: {authorization: `Bearer ${to.key}`, ...(body !== undefined && {'content-type': 'application/json'})}, ...(body !== undefined && {body: JSON.stringify(body)})})
  let answer = await ask()
  // Somebody who chooses a password meanwhile signs everything else out, this command too.
  if (answer.status === 401 && to.lake && !process.env.CLOUDLAKE_TOKEN) {
    to.key = await key(to.lake)
    answer = await ask()
  }
  const json = await answer.json().catch(() => ({}))
  if (!answer.ok) throw new Refused(json.message ?? json.error?.description ?? `${at} returned status ${answer.status}`, {status: answer.status, ...(json.error?.type && {details: json.error})})
  return json
}
