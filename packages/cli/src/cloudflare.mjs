// Cloudflare: signing in, and its API. Wrangler does the uploading and keeps the
// login; everything that only looks something up goes to the API directly.
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {dirname, join} from 'node:path'
import {root} from './places.mjs'
import {Refused, choose, done, interactive, say, sure} from './ui.mjs'

/** For the little that has to be remembered on this computer. */
export const home = (...path) => join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'cloudlake', ...path)
const WRANGLER = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin/wrangler.js')

/** Runs Wrangler; its answer, or an error with what it said. */
export function wrangler(args, {input, cwd = root, allowFailure = false, show = false, account} = {}) {
  const {status, stdout, stderr} = spawnSync(process.execPath, [WRANGLER, ...args], {
    cwd, input, encoding: 'utf8', maxBuffer: 64 << 20, ...(show && {stdio: 'inherit'}),
    env: {...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', ...(!show && {CI: '1'}), ...(account && {CLOUDFLARE_ACCOUNT_ID: account})},
  })
  const output = `${stdout ?? ''}${stderr ?? ''}`
  if (status !== 0 && !allowFailure) throw new Refused(`${explained(output)}\n\nWrangler was asked: wrangler ${args.slice(0, 3).join(' ')}`)
  return {ok: status === 0, output, stdout: stdout ?? ''}
}

/** What people run into at Cloudflare, with what to do. The rest is shown as it came. */
export function explained(output) {
  if (/10042|enable R2/i.test(output)) return 'R2, Cloudflare\'s file storage, is not switched on in this account yet.'
  if (/100328|cpu.{0,40}limit.{0,60}(?:free|paid)|(?:upgrade|requires).{0,40}(?:paid|plan)/i.test(output)) return 'This Cloudflare account has the free Workers plan. Cloudlake needs Workers Paid, $5 a month for the whole account.'
  if (/UNABLE_TO_(?:VERIFY|GET)|SELF_SIGNED|self.signed certificate/i.test(output)) return 'This network replaces certificates, as some companies\' do. Set NODE_EXTRA_CA_CERTS to the company\'s certificate file and run this again.'
  return output.trim().split('\n').slice(-25).join('\n')
}

let who
/** Who is signed in to Cloudflare, and with which accounts. Signs in when nobody is. */
export async function login() {
  if (who) return who
  const look = () => {
    const {stdout} = wrangler(['whoami', '--json'], {allowFailure: true})
    try {
      const found = JSON.parse(stdout.slice(stdout.indexOf('{')))
      return found.loggedIn ? found : undefined
    } catch {}
  }
  who = look()
  if (!who) {
    if (!interactive()) throw new Refused('Nobody is signed in to Cloudflare here. A person can run "npx wrangler login"; without one, set CLOUDFLARE_API_TOKEN.', {code: 2, missing: 'CLOUDFLARE_API_TOKEN'})
    const remote = Boolean(process.env.SSH_CONNECTION)
    say('Not signed in to Cloudflare yet.')
    if (!(await sure(remote ? 'Sign in with a code on another device?' : 'Open the browser to sign in?'))) throw new Refused('Sign in to Cloudflare first.')
    wrangler(['login', ...(remote ? ['--device'] : [])], {show: true, allowFailure: true})
    who = look()
    if (!who) throw new Refused('Signing in to Cloudflare did not work. Try "npx wrangler login", or "npx wrangler login --device" when the browser is on another computer.')
    done(`Signed in to Cloudflare${who.email ? ` as ${who.email}` : ''}`)
  }
  return who
}

let token
const bearer = () => (token ??= process.env.CLOUDFLARE_API_TOKEN || wrangler(['auth', 'token']).stdout.trim().split('\n').at(-1).trim())

export class CloudflareError extends Refused {}

/** One call to Cloudflare's API: its result. */
export async function cloudflare(path, options = {}) {
  const used = bearer()
  try {
    return await asked(path, options)
  } catch (error) {
    // Wrangler's key lives for an hour, and any of its commands can replace it.
    const refused = error instanceof CloudflareError && ([401, 403].includes(error.more.status) || [7403, 9109, 10000].includes(error.more.reason))
    if (!refused || process.env.CLOUDFLARE_API_TOKEN) throw error
    if (token === used) token = undefined
    if (bearer() === used) throw error
    return asked(path, options)
  }
}

async function asked(path, {method = 'GET', body, headers} = {}) {
  let answer
  try {
    answer = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
      method, headers: {authorization: `Bearer ${bearer()}`, ...(body !== undefined && {'content-type': 'application/json'}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
  } catch (error) {
    throw new Refused(explained(String(error.cause?.code ?? error.message)) + '\nCloudflare\'s API could not be reached.')
  }
  const json = await answer.json().catch(() => ({}))
  if (answer.ok && json.success !== false) return json.result
  const [{code, message} = {}] = json.errors ?? []
  throw new CloudflareError(`Cloudflare refused: ${message ?? answer.status}${code ? ` (${code})` : ''}`, {status: answer.status, reason: code})
}

/** --account, or Wrangler's own setting. */
export const wantedAccount = () => process.env.CLOUDLAKE_ACCOUNT || process.env.CLOUDFLARE_ACCOUNT_ID

/** The account to make something in. Never a guess: it decides who pays. */
export async function chooseAccount(wanted = wantedAccount()) {
  const {accounts} = await login()
  if (wanted) {
    const found = accounts.find(({id, name}) => id === wanted || name.toLowerCase() === wanted.toLowerCase())
    if (found) return found
    throw new Refused(`This login has no account "${wanted}". It has:\n${accounts.map(({id, name}) => `  ${name}  ${id}`).join('\n')}`, {code: 2})
  }
  if (accounts.length === 1) return accounts[0]
  if (!interactive()) throw new Refused(`Add --account. This login has several:\n${accounts.map(({id, name}) => `  ${name}  ${id}`).join('\n')}`, {code: 2, missing: '--account'})
  const id = await choose('Which Cloudflare account?', accounts.map(({id, name}) => [id, name]), {flag: '--account'})
  return accounts.find((one) => one.id === id)
}
