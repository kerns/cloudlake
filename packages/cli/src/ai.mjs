// cloudlake ai: which language model writes for the editors, with whose key. The
// key goes from the person to Cloudflare, as a secret of the Worker, and is
// never shown again. The menu itself is the Studio plugin @cloudlake/ai.
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {wrangler} from './cloudflare.mjs'
import {call, connection} from './lakes.mjs'
import {checkout} from './places.mjs'
import {Refused, answer, aside, ask, bold, choose, dim, done, during, interactive, mode, note, pause, say, secret, sure, table} from './ui.mjs'

const PROVIDERS = {
  anthropic: {
    name: 'Anthropic', keys: 'https://platform.claude.com/settings/keys', url: 'https://api.anthropic.com', bill: 'Anthropic bills the account of that key',
    headers: (key) => ({'x-api-key': key, 'anthropic-version': '2026-10-21'}),
  },
  openai: {
    name: 'OpenAI', keys: 'https://platform.openai.com/api-keys', url: 'https://api.openai.com', bill: 'OpenAI bills the account of that key',
    headers: (key) => ({authorization: `Bearer ${key}`}),
  },
  cloudflare: {name: 'Workers AI', bill: 'Cloudflare bills what goes over the 10,000 free Neurons a day'},
}
// The first of a provider is the one it gets when only the provider is given.
const MODELS = [
  ['cloudflare', '@cf/google/gemma-4-26b-a4b-it', 'Gemma 4', 'recommended: needs no key, and texts stay at Cloudflare'],
  ['anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 'writes better; needs a key'],
  ['anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5', 'smaller and cheaper'],
  ['anthropic', 'claude-opus-5-5', 'Claude Opus 5.5', 'larger, for difficult texts'],
  ['openai', 'gpt-6-luna', 'GPT-6 Luna', 'small and cheap'],
  ['openai', 'gpt-6.2-sol', 'GPT-6.2 Sol', 'larger'],
]
const titled = (model) => MODELS.find(([, id]) => id === model)?.[2] ?? model
const LIMIT = 500

export const options = {provider: {type: 'string'}, model: {type: 'string'}, limit: {type: 'string'}, url: {type: 'string'}}
export const help = `Chooses the language model that writes for editors: titles, summaries, alternative texts,
first drafts, and edits of what is there. Editors see a proposal and decide.
The menu in the Studio is a plugin of its own, @cloudlake/ai.

  npx cloudlake ai                              sets it up; later shows what is set and used
  npx cloudlake ai setup                        chooses again
  npx cloudlake ai --model claude-haiku-5-5     another model, with the key that is there
  npx cloudlake ai --limit 1000                 requests a day for everybody together, ${LIMIT} when left out
  npx cloudlake ai off

  --provider <name>   ${Object.keys(PROVIDERS).join(', ')}
  --model <id>        ${MODELS.map(([, id]) => id).join(',\n                      ')}, or another
  --url <address>     a gateway that speaks the provider's API

  Without a terminal, the key comes from CLOUDLAKE_AI_KEY. It is never an option: other
  programs can read those.`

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
  if (!now) throw new Refused(`${lake?.name ?? 'This Cloudlake'} is from before AI. Update it first: npx cloudlake update${lake ? ` -c ${lake.name}` : ''}`)
  const change = action || Object.keys(options).some((name) => given[name] !== undefined)
  if (!change && (now.provider || now.broken || !interactive())) return show(now, lake)
  if (!lake) throw new Refused('This needs a login at Cloudflare, not only CLOUDLAKE_URL and CLOUDLAKE_TOKEN: the settings are secrets of the Worker.')
  if (action === 'off') {
    if (!now.provider && !now.key && !now.broken) return answer({provider: null}, 'AI is not set up.')
    if (!(await sure(`Switch AI off for ${lake.name}? The key is deleted. What editors took over stays.`))) throw new Refused('Nothing was changed.')
    await during('Deleting the key and the settings', async () => {
      await store(lake, {AI_SETTINGS: null, AI_KEY: null})
      return 'AI is off, and the key is deleted. In the Studio, the menu says so until you remove the plugin.'
    })
    if (mode.json) answer({provider: null})
    return
  }
  const settings = await setUp(lake, now, given, action === 'setup')
  if (mode.json) return answer(settings)
  say(`\n${bold('In the Studio')}\n${toStudio()}`)
}

/** Asks for what is not given, keeps it, and tries it. An error with `kept` came after it was kept. */
export async function setUp(lake, now, given = {}, again = false) {
  const settings = await wanted(now, given, again)
  const {provider, model, url} = settings
  const {name, keys, bill} = PROVIDERS[provider]
  let key
  if (keys) {
    // A key only ever goes to the address it was given for.
    const fits = now.key && now.provider === provider && (now.url ?? undefined) === url
    key = process.env.CLOUDLAKE_AI_KEY?.trim()
    if (!key && !(fits && (!again || (await sure(`Go on with the ${name} key that is there?`))))) {
      say(dim(`  Make an API key at ${keys}`))
      key = await secret(`${name} API key`, {flag: 'the key, in CLOUDLAKE_AI_KEY'})
      if (!key) throw new Refused('Without a key, nothing was changed.')
    }
    if (key) await during(`Asking ${name} about ${model}`, () => known({...settings, key}))
  }
  const id = randomUUID()
  await during('Keeping it as a secret of the Worker', async () => {
    await store(lake, {AI_SETTINGS: JSON.stringify({...settings, id}), ...(key ? {AI_KEY: key} : !keys && now.key ? {AI_KEY: null} : {})})
    return `${titled(model)} writes for ${bold(lake.title ?? lake.name)}, at most ${settings.limit} times a day`
  })
  await trial(id)
  aside(`When an editor asks for a proposal, the text of the document goes to ${url ?? name}; for an alternative text, the picture. ${bill}.`)
  return settings
}

async function wanted(now, given, again) {
  if (given.provider && !Object.hasOwn(PROVIDERS, given.provider)) throw new Refused(`The provider is ${Object.keys(PROVIDERS).join(', ')}.`, {code: 2})
  let {model} = given
  let provider = given.provider ?? (model && (providerOf(model) ?? now.provider))
  if (model && !provider) throw new Refused(`Whose model is ${model}? Add --provider.`, {code: 2, missing: '--provider'})
  if (!provider && now.provider && !again) ({provider, model} = now)
  if (!provider) {
    ;[provider, model] = await choose('Which model should write?', [
      ...MODELS.map((one) => [one, `${one[2]}, ${PROVIDERS[one[0]].name}`, one[3]]), [['other'], 'Another model'],
    ], {flag: '--provider or --model', start: MODELS.find(([, id]) => id === now.model) ?? MODELS[0]})
    if (provider === 'other') {
      provider = await choose('Whose?', Object.entries(PROVIDERS).map(([id, {name}]) => [id, name]), {flag: '--provider'})
      model = await ask('Its ID', {flag: '--model', hint: MODELS.find(([one]) => one === provider)[1], check: (text) => (text.trim() ? undefined : 'The ID the provider gives it')})
    }
  }
  const same = provider === now.provider
  model ??= same ? now.model : MODELS.find(([one]) => one === provider)[1]
  const url = given.url === undefined ? (same ? now.url ?? undefined : undefined) : given.url.replace(/\/+$/, '') || undefined
  if (url && provider === 'cloudflare') throw new Refused('Workers AI has no --url.', {code: 2})
  if (url && !(URL.canParse(url) && new URL(url).protocol === 'https:')) throw new Refused('--url is an address with https://', {code: 2})
  const limit = Number(given.limit ?? now.limit ?? LIMIT)
  if (!Number.isInteger(limit) || limit < 1) throw new Refused('--limit is how many requests a day, 1 or more. To switch AI off: npx cloudlake ai off', {code: 2})
  return {provider, model, url, limit}
}

/** Whether the provider takes the key and has the model. Free of charge. */
async function known({provider, model, url, key}) {
  const {name, headers, url: own} = PROVIDERS[provider]
  let status
  try {
    ({status} = await fetch(`${url ?? own}/v1/models/${encodeURIComponent(model)}`, {headers: headers(key), signal: AbortSignal.timeout(20_000), redirect: 'error'}))
  } catch {
    throw new Refused(`${url ?? name} could not be reached. Nothing was changed.`)
  }
  if (status === 401 || status === 403) throw new Refused(`${name} does not accept this key. Nothing was changed.`)
  // A gateway need not have this list; the trial says whether it works.
  if (status === 404 && !url) throw new Refused(`${name} has no model ${model} for this key. Nothing was changed.`)
  return status < 300 ? `${name} accepts the key, and has ${titled(model)}` : `${url ?? name} answered ${status} about ${model}; trying it says more`
}

/** Through Wrangler's input, so the key is in no file and no list of programs. Null deletes. */
const store = (lake, secrets) => wrangler(['secret', 'bulk', '--name', lake.name], {account: lake.account.id, input: JSON.stringify(secrets)})

/** One real request, the way the Studio makes them. */
async function trial(id) {
  const datasets = await call('/v1/datasets')
  if (!datasets.length) return
  await during('Trying it', async () => {
    // Copies of the server learn of it one after another. Several good answers in a row, or
    // the request below would stand in the log as a failure.
    for (let n = 0, good = 0; good < 4; n++) {
      good = (await state())?.id === id ? good + 1 : 0
      if (n === 60) throw new Refused('It is kept, but the server does not know it yet. See in a minute: npx cloudlake ai', {kept: true})
      if (good < 4) await pause(process.env.VITEST ? 0 : 1000)
    }
    for (let n = 0; ; n++) {
      try {
        const {proposals} = await call(`/v2025-02-19/ai/write/${datasets[0].name}`, 'POST', {task: 'suggest', type: 'Post', document: 'Text: At low tide, seals rest on the sandbank.', field: {title: 'Title', long: false}})
        return `It works. For a text about seals it proposed “${proposals[0]}”`
      } catch (error) {
        // At another place, the server can still be without it.
        if (error.more?.status === 501 && n < 10) await pause(2000)
        else if (error.more?.status === 429) return 'Not tried: the requests of today are used up. It starts again at 00:00 UTC'
        else throw new Refused(`It is kept, but trying it did not work: ${error.message}\nChoose again: npx cloudlake ai setup`, {kept: true})
      }
    }
  })
}

function show(now, lake) {
  const at = lake ? ` -c ${lake.name}` : ''
  if (now.broken) return answer(now, `The AI settings of this server are not valid. Choose again: npx cloudlake ai setup${at}\nOr delete them: npx cloudlake ai off${at}`)
  if (!now.provider) return answer(now, `AI is not set up. A person can do that: npx cloudlake ai${at}\nWithout a terminal: CLOUDLAKE_AI_KEY=… npx cloudlake ai${at} --provider anthropic`)
  const day = now.days.find((one) => one.day === new Date().toISOString().slice(0, 10))
  const sum = (key) => now.days.reduce((all, one) => all + one[key], 0).toLocaleString('en')
  answer(now, `${table([
    [dim('Model'), `${titled(now.model)}  ${dim(now.url ?? PROVIDERS[now.provider].name)}`],
    [dim('Today'), `${day?.requests ?? 0} of ${now.limit} requests`],
    ...(now.days.length ? [[dim('In all'), `${sum('requests')} requests on the last ${now.days.length === 1 ? 'day' : `${now.days.length} days`} with any, ${sum('inputTokens')} tokens in and ${sum('outputTokens')} out`]] : []),
  ])}\n\n${bold('Change it')}\n  npx cloudlake ai setup${at}\n  npx cloudlake ai off${at}\n\n${bold('In the Studio')}\n${toStudio()}`)
}

/** For a Studio that does not have the plugin yet. */
const toStudio = () => `  npm install ${checkout ? `--install-links ${join(checkout, 'packages/studio-ai')}` : '@cloudlake/ai'}
    ${dim("Then in sanity.config.ts: import {ai} from '@cloudlake/ai' and plugins: [ai()]")}
    ${dim('A Studio made with "npx cloudlake studio --new" can have it from the start.')}`
