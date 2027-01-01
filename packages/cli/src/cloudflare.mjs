// Cloudflare: signing in, and its API. Wrangler does the uploading and keeps the
// login; everything that only looks something up goes to the API directly.
import {run} from '@kerns/cloudlake-server/install'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {dirname, join} from 'node:path'
import {stripVTControlCharacters} from 'node:util'
import {root} from './places.mjs'
import {Refused, choose, done, interactive, say, waiting} from './ui.mjs'

/** For the little that has to be remembered on this computer. */
export const home = (...path) => join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'cloudlake', ...path)
const WRANGLER = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin/wrangler.js')

/** Runs Wrangler; its answer, or an error with what it said. */
export async function wrangler(args, {input, cwd = root, allowFailure = false, show = false, account, log = true} = {}) {
  const {status, stdout, output} = await run(process.execPath, [WRANGLER, ...args], {
    cwd, input, ...(show && {stdio: 'inherit'}),
    env: {...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', ...(!show && {CI: '1'}), ...(account && {CLOUDFLARE_ACCOUNT_ID: account}), ...(!log && {WRANGLER_WRITE_LOGS: 'false'})},
  })
  if (status !== 0 && !allowFailure) throw new Refused(`${explained(output)}\n  From: wrangler ${args.filter((one) => !one.startsWith('-')).slice(0, 4).join(' ')}`)
  return {ok: status === 0, output, stdout}
}

/** What people run into at Cloudflare, with what to do. The rest is shown as it came. */
export function explained(output) {
  if (/10042|enable R2/i.test(output)) return 'Cloudlake needs R2, the file storage at Cloudflare. This account has not turned it on yet.'
  if (/100328|cpu.{0,40}limit.{0,60}(?:free|paid)|(?:upgrade|requires).{0,40}(?:paid|plan)/i.test(output)) return 'This Cloudflare account is on the free Workers plan. Cloudlake needs Workers Paid, which costs $5 a month for the whole account.'
  if (/UNABLE_TO_(?:VERIFY|GET)|SELF_SIGNED|self.signed certificate/i.test(output)) return 'Your network replaces TLS certificates, which some companies do. Set NODE_EXTRA_CA_CERTS to your company\'s certificate file and run this command again.'
  // Wrangler tells what it was doing, the error, how to report it and where its log is. Only the error matters here.
  const plain = stripVTControlCharacters(output)
  const error = /\[ERROR\] ([\s\S]+?)(?=\n\s*(?:If you think this is a bug|🪵)|$)/.exec(plain)?.[1]
  return (error ?? plain).trim().split('\n').map((line) => line.trimEnd()).filter(Boolean).slice(-25).join('\n')
}

let who
/** Who is signed in to Cloudflare, and with which accounts. Signs in when nobody is. */
export async function login() {
  if (who) return who
  const look = async () => {
    const {stdout} = await wrangler(['whoami', '--json'], {allowFailure: true})
    try {
      const found = JSON.parse(stdout.slice(stdout.indexOf('{')))
      return found.loggedIn ? found : undefined
    } catch {}
  }
  who = await waiting('Checking your Cloudflare login', look)
  if (!who) {
    if (!interactive()) throw new Refused('You are not signed in to Cloudflare. Run "npx wrangler login", or set CLOUDFLARE_API_TOKEN.', {code: 2, missing: 'CLOUDFLARE_API_TOKEN'})
    say('You are not signed in to Cloudflare yet.')
    const remote = await choose('How do you want to sign in to Cloudflare?', [[false, 'In the browser on this computer'], [true, 'With a code on another device']], {start: Boolean(process.env.SSH_CONNECTION)})
    await wrangler(['login', ...(remote ? ['--device'] : [])], {show: true, allowFailure: true})
    who = await look()
    if (!who) throw new Refused('Could not sign in to Cloudflare. Try "npx wrangler login". If your browser is on another computer, try "npx wrangler login --device".')
    done(`Signed in to Cloudflare${who.email ? ` as ${who.email}` : ''}`)
  }
  return who
}

let token
// Without its log: Wrangler writes what it prints to a file, and here that is the key itself.
const bearer = () => (token ??= process.env.CLOUDFLARE_API_TOKEN ? Promise.resolve(process.env.CLOUDFLARE_API_TOKEN) : wrangler(['auth', 'token'], {log: false}).then(({stdout}) => stdout.trim().split('\n').at(-1).trim()).catch((error) => { token = undefined; throw error }))

export class CloudflareError extends Refused {}

/** One call to Cloudflare's API: its result. */
export async function cloudflare(path, options = {}) {
  const used = await bearer()
  try {
    return await asked(used, path, options)
  } catch (error) {
    // Wrangler's key lives for an hour, and any of its commands can replace it.
    const refused = error instanceof CloudflareError && ([401, 403].includes(error.more.status) || [7403, 9109, 10000].includes(error.more.reason))
    if (!refused || process.env.CLOUDFLARE_API_TOKEN) throw error
    if ((await token) === used) token = undefined
    const next = await bearer()
    if (next === used) throw error
    return asked(next, path, options)
  }
}

async function asked(key, path, {method = 'GET', body, headers} = {}) {
  let answer
  try {
    answer = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
      method, headers: {authorization: `Bearer ${key}`, ...(body !== undefined && {'content-type': 'application/json'}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
  } catch (error) {
    throw new Refused(explained(String(error.cause?.code ?? error.message)) + '\nCould not reach the Cloudflare API.')
  }
  const json = await answer.json().catch(() => ({}))
  if (answer.ok && json.success !== false) return json.result
  const [{code, message} = {}] = json.errors ?? []
  throw new CloudflareError(`Cloudflare returned an error: ${message ?? answer.status}${code ? ` (${code})` : ''}`, {status: answer.status, reason: code})
}

/** --account, or Wrangler's own setting. */
export const wantedAccount = () => process.env.CLOUDLAKE_ACCOUNT || process.env.CLOUDFLARE_ACCOUNT_ID

/** The account to make something in. Never a guess: it decides who pays. */
export async function chooseAccount(wanted = wantedAccount()) {
  const {accounts} = await login()
  if (wanted) {
    const found = accounts.find(({id, name}) => id === wanted || name.toLowerCase() === wanted.toLowerCase())
    if (found) return found
    throw new Refused(`Your Cloudflare login has no account "${wanted}". Its accounts are:\n${accounts.map(({id, name}) => `  ${name}  ${id}`).join('\n')}`, {code: 2})
  }
  if (accounts.length === 1) return accounts[0]
  if (!interactive()) throw new Refused(`Add --account. Your Cloudflare login has several accounts:\n${accounts.map(({id, name}) => `  ${name}  ${id}`).join('\n')}`, {code: 2, missing: '--account'})
  const id = await choose('Which Cloudflare account do you want to use?', accounts.map(({id, name}) => [id, name]), {flag: '--account'})
  return accounts.find((one) => one.id === id)
}
