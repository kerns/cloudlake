// cloudlake ai: which language model writes for the editors, with whose key. The
// server tries it, keeps the key and never shows it again. The dashboard has the
// same under AI. The menu itself is the Studio plugin @kerns/cloudlake-studio-ai.
import {join} from 'node:path'
import {LIMIT, MODELS, PROVIDERS, titled} from '@kerns/cloudlake-server/connect/models.mjs'
import {wrangler} from './cloudflare.mjs'
import {call, connection} from './lakes.mjs'
import {checkout} from './places.mjs'
import {Refused, answer, aside, ask, bold, choose, dim, during, interactive, mode, say, secret, sure, table} from './ui.mjs'

export const options = {provider: {type: 'string'}, model: {type: 'string'}, limit: {type: 'string'}, url: {type: 'string'}}
export const help = `Chooses the AI model that suggests titles, summaries, alternative texts, drafts and edits
to editors. The editor decides what to use. You can also choose the model in the dashboard,
under AI. The AI menu in the Studio is the plugin
@kerns/cloudlake-studio-ai.

  npx cloudlake ai                            Show the model and its use, or set one up
  npx cloudlake ai setup                      Choose another model
  npx cloudlake ai --model claude-haiku-5-5   Use this model
  npx cloudlake ai --limit 1000               Allow 1000 requests a day
  npx cloudlake ai off                        Turn AI off and delete the API key

  --provider <name>   One of ${Object.keys(PROVIDERS).join(', ')}.
  --model <id>        One of these, or another model of the provider:
                        ${MODELS.map(([, id]) => id).join('\n                        ')}
  --limit <number>    Requests a day for all editors together. The default is ${LIMIT}.
  --url <address>     A gateway that supports the provider's API.

  Without a terminal, set the API key in CLOUDLAKE_AI_KEY. There is no option for it, because
  other programs on this computer can read options.`

const providerOf = (model = '') => MODELS.find(([, id]) => id === model)?.[0] ?? (model.startsWith('claude-') ? 'anthropic' : model.startsWith('gpt-') ? 'openai' : model.startsWith('@') ? 'cloudflare' : undefined)

/** What the server says about AI; nothing when it is from before there was any. */
export async function state() {
  const {project} = await connection()
  return call(`/v1/projects/${project}/ai`).catch((error) => {
    if (error.more?.status === 404) return undefined
    throw error
  })
}

export async function run({values: given, positionals: [action]}) {
  if (action && !['setup', 'off'].includes(action)) throw new Refused(help, {code: 2})
  const {lake} = await connection()
  const now = await state()
  if (!now) throw tooOld(lake)
  const change = action || Object.keys(options).some((name) => given[name] !== undefined)
  if (!change && (now.provider || now.broken || !interactive())) return show(now, lake)
  if (action === 'off') {
    if (!now.provider && !now.broken) return answer({provider: null}, 'AI is already turned off.')
    if (!(await sure(`Turn AI off${lake ? ` for ${lake.name}` : ''}? This deletes the API key. Your content stays as it is.`))) throw new Refused('Nothing was changed.')
    await during('Deleting the key and the settings', async () => {
      await send(lake, 'DELETE')
      await forgetOld(lake)
      return 'Turned AI off and deleted the API key. The AI menu stays in the Studio until you remove the plugin.'
    })
    if (mode.json) answer({provider: null})
    return
  }
  const settings = await setUp(lake, now, given, action === 'setup')
  await forgetOld(lake)
  if (mode.json) return answer(settings)
  say(`\n${bold('In the Studio')}\n${toStudio()}`)
}

const tooOld = (lake) => new Refused(`${lake?.name ?? 'This Cloudlake'} is too old for this command. To update it, run: npx cloudlake update${lake ? ` -c ${lake.name}` : ''}`)

async function send(lake, method, body) {
  const {project} = await connection()
  return call(`/v1/projects/${project}/ai`, method, body).catch((error) => {
    throw error.more?.status === 405 ? tooOld(lake) : error
  })
}

/** Up to 0.1.3 the key was a secret of the Worker. The server has its own now, so nothing should be left there. */
async function forgetOld(lake) {
  if (!lake?.account) return
  const {stdout} = await wrangler(['secret', 'list', '--name', lake.name, '--format', 'json'], {account: lake.account.id})
  const old = JSON.parse(stdout).map(({name}) => name).filter((name) => ['AI_SETTINGS', 'AI_KEY'].includes(name))
  if (old.length) await wrangler(['secret', 'bulk', '--name', lake.name], {account: lake.account.id, input: JSON.stringify(Object.fromEntries(old.map((name) => [name, null])))})
}

/** Asks for what is not given. The server tries the model, and keeps it only when it works. */
export async function setUp(lake, now, given = {}, again = false) {
  const settings = await wanted(now, given, again)
  const {provider, model, url} = settings
  const {name, keys, bill} = PROVIDERS[provider]
  let key
  if (keys) {
    // A key only ever goes to the address it was given for.
    const fits = now.key && now.provider === provider && (now.url ?? undefined) === url
    key = process.env.CLOUDLAKE_AI_KEY?.trim()
    if (!key && !(fits && (!again || (await sure(`Keep using the current ${name} API key?`))))) {
      say(dim(`  Create an API key at ${keys}`))
      key = await secret(`${name} API key`, {flag: 'the key, in CLOUDLAKE_AI_KEY'})
      if (!key) throw new Refused('No API key was entered. Nothing was changed.')
    }
  }
  await during(`Testing ${titled(model)}`, async () => {
    const {proposal} = await send(lake, 'PUT', {...settings, ...(key && {key})})
    return `Editors can use ${titled(model)}, up to ${settings.limit} requests a day.${proposal ? ` For a test text about seals it suggested "${proposal}"` : ''}`
  })
  aside(`When an editor uses AI, the document text or the image is sent to ${url ?? name}. ${bill}.`)
  return settings
}

async function wanted(now, given, again) {
  if (given.provider && !Object.hasOwn(PROVIDERS, given.provider)) throw new Refused(`Unknown provider. Use one of ${Object.keys(PROVIDERS).join(', ')}.`, {code: 2})
  let {model} = given
  let provider = given.provider ?? (model && (providerOf(model) ?? now.provider))
  if (model && !provider) throw new Refused(`Add --provider to say which company offers ${model}.`, {code: 2, missing: '--provider'})
  if (!provider && now.provider && !again) ({provider, model} = now)
  if (!provider) {
    ;[provider, model] = await choose('Which AI model do you want to use?', [
      ...MODELS.map((one) => [one, `${one[2]}, ${PROVIDERS[one[0]].name}`, one[3]]), [['other'], 'Another model'],
    ], {flag: '--provider or --model', start: MODELS.find(([, id]) => id === now.model) ?? MODELS[0]})
    if (provider === 'other') {
      provider = await choose('Which provider offers it?', Object.entries(PROVIDERS).map(([id, {name}]) => [id, name]), {flag: '--provider'})
      model = await ask('Model ID', {flag: '--model', hint: MODELS.find(([one]) => one === provider)[1], check: (text) => (text.trim() ? undefined : 'Enter the model ID from the provider')})
    }
  }
  const same = provider === now.provider
  model ??= same ? now.model : MODELS.find(([one]) => one === provider)[1]
  const url = given.url === undefined ? (same ? now.url ?? undefined : undefined) : given.url.replace(/\/+$/, '') || undefined
  if (url && provider === 'cloudflare') throw new Refused('--url does not work with Workers AI.', {code: 2})
  if (url && !(URL.canParse(url) && new URL(url).protocol === 'https:')) throw new Refused('--url must start with https://', {code: 2})
  const limit = Number(given.limit ?? now.limit ?? LIMIT)
  if (!Number.isInteger(limit) || limit < 1) throw new Refused('--limit must be 1 or more. To turn AI off, run: npx cloudlake ai off', {code: 2})
  return {provider, model, url, limit}
}

function show(now, lake) {
  const at = lake ? ` -c ${lake.name}` : ''
  if (now.broken) return answer(now, `The AI settings of this server are not valid. To choose a model again, run: npx cloudlake ai setup${at}\nTo delete the settings, run: npx cloudlake ai off${at}`)
  if (!now.provider) return answer(now, `AI is turned off. To use Cloudflare Workers AI, run: npx cloudlake ai${at} --provider cloudflare\nTo choose from all models in a terminal, run: npx cloudlake ai${at}`)
  const day = now.days.find((one) => one.day === new Date().toISOString().slice(0, 10))
  const sum = (key) => now.days.reduce((all, one) => all + one[key], 0).toLocaleString('en')
  answer(now, `${table([
    [dim('Model'), `${titled(now.model)}  ${dim(now.url ?? PROVIDERS[now.provider].name)}`],
    [dim('Today'), `${day?.requests ?? 0} of ${now.limit} requests`],
    ...(now.days.length ? [[dim('Total'), `${sum('requests')} requests, ${sum('inputTokens')} input tokens and ${sum('outputTokens')} output tokens on ${now.days.length === 1 ? '1 day' : `${now.days.length} days`}`]] : []),
  ])}\n\n${bold('To change it')}\n  In the dashboard, under AI, or:\n  npx cloudlake ai setup${at}\n  npx cloudlake ai off${at}\n\n${bold('In the Studio')}\n${toStudio()}`)
}

/** For a Studio that does not have the plugin yet. */
const toStudio = () => `  npm install ${checkout ? `--install-links ${join(checkout, 'packages/studio-ai')}` : '@kerns/cloudlake-studio-ai'}
    ${dim("In sanity.config.ts, add: import {ai} from '@kerns/cloudlake-studio-ai' and plugins: [ai()]")}
    ${dim('Studios that Cloudlake creates can already have this plugin.')}`
