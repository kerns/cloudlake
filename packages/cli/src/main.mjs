// Finds the command, reads its options, and says what went wrong in one way.
import {parseArgs} from 'node:util'
import {VERSION} from './version.mjs'
import {Refused, bold, choose, dim, interactive, mode, red} from './ui.mjs'

// [load, line, group]. Loaded when needed: most of them bring packages along.
const manage = (name) => () => import('./manage.mjs').then((all) => all[name])
const COMMANDS = {
  create: [() => import('./create.mjs'), 'a new Cloudlake in your Cloudflare account', 'Start'],
  import: [() => import('./import.mjs'), 'content from Sanity, or from a file', 'Start'],
  connect: [() => import('./connect.mjs'), 'a website or Studio you have; writes the prompt for your coding agent', 'Start'],
  studio: [() => import('./studio.mjs'), 'prepare Studio locally, or publish it with --deploy', 'Start'],
  list: [manage('list'), 'your Cloudlakes', 'Every day'],
  open: [manage('open'), 'the dashboard, signed in', 'Every day'],
  status: [manage('status'), 'how it is doing, and what to do next', 'Every day'],
  log: [() => import('./log.mjs'), 'requests and webhooks of the last week; --follow for live', 'Every day'],
  query: [() => import('./query.mjs'), 'runs a GROQ query; --explain shows how', 'Every day'],
  people: [manage('people'), 'who may sign in', 'Every day'],
  keys: [manage('keys'), 'API tokens', 'Every day'],
  webhooks: [() => import('./webhooks.mjs'), 'messages to a website when content changes', 'Every day'],
  ai: [() => import('./ai.mjs'), 'which model writes for editors, and how much it is used', 'Look after'],
  update: [manage('update'), 'to the version of this package', 'Look after'],
  domain: [manage('domain'), 'an address of your own', 'Look after'],
  export: [() => import('./dataset.mjs').then(({save}) => save), 'saves a dataset in a file', 'Look after'],
  remove: [manage('remove'), 'deletes a Cloudlake', 'Look after'],
}
// What people try first, coming from other tools.
const ALSO = {
  new: 'create', init: 'create', setup: 'create', ls: 'list', dashboard: 'open', login: 'open', logs: 'log', groq: 'query', explain: 'query', llm: 'ai', model: 'ai', tail: 'log', users: 'people', members: 'people', invite: 'people',
  tokens: 'keys', token: 'keys', key: 'keys', hooks: 'webhooks', webhook: 'webhooks', hook: 'webhooks', upgrade: 'update', deploy: 'studio', domains: 'domain', backup: 'export', rm: 'remove', delete: 'remove', move: 'import', restore: 'import',
}
const GLOBAL = {
  cloudlake: {type: 'string', short: 'c'}, account: {type: 'string'}, json: {type: 'boolean'}, yes: {type: 'boolean', short: 'y'}, help: {type: 'boolean', short: 'h'}, version: {type: 'boolean', short: 'v'},
}
const EVERYWHERE = `  -c, --cloudlake <name>  which one; not needed when you have one, or in a folder that is connected
  --account <name>        which Cloudflare account, when the login has several
  --json                  the answer for programs; never asks
  -y, --yes               does not ask to confirm`

const overview = () => `${bold('cloudlake')} ${dim(VERSION)}  a backend for Sanity Studio in your own Cloudflare account

  npx cloudlake <command>
${[...new Set(Object.values(COMMANDS).map(([, , group]) => group))].map((group) => `
${bold(group)}
${Object.entries(COMMANDS).filter(([, one]) => one[2] === group).map(([name, [, line]]) => `  ${name.padEnd(10)} ${dim(line)}`).join('\n')}`).join('\n')}

${bold('Everywhere')}
${EVERYWHERE}

  npx cloudlake <command> --help tells more.`

/** Without a command: the first one is made, or there is something to choose. */
async function home() {
  const {lakes, pick} = await import('./lakes.mjs')
  if (!(await lakes()).length) return ['create']
  const lake = await pick()
  process.env.CLOUDLAKE = lake.name
  process.env.CLOUDLAKE_ACCOUNT = lake.account.id
  const name = await choose(`${bold(lake.name)}  ${lake.url}`, ['open', 'status', 'connect', 'studio', 'import', 'update', 'create'].map((one) => [one, `cloudlake ${one}`, COMMANDS[one][1]]))
  return [name]
}

async function command(args) {
  // The options can stand before the command, as in "cloudlake --json list".
  const {tokens} = parseArgs({args, options: GLOBAL, strict: false, allowPositionals: true, tokens: true})
  const first = tokens.find(({kind}) => kind === 'positional')
  const asked = first?.value
  const has = (name) => tokens.some((one) => one.kind === 'option' && one.name === name)
  mode.json = has('json')
  mode.yes = has('yes')
  if (!asked) {
    if (has('version')) return console.log(VERSION)
    if (has('help') || !interactive()) return console.log(overview())
    const {values} = parseArgs({args, options: GLOBAL})
    use(values)
    return command([...args, ...(await home())])
  }
  if (asked === 'help') {
    const about = tokens.filter(({kind}) => kind === 'positional')[1]?.value
    return about ? command([about, '--help']) : console.log(overview())
  }
  const name = ALSO[asked] ?? asked
  if (!Object.hasOwn(COMMANDS, name)) {
    const near = Object.keys(COMMANDS).filter((one) => distance(one, asked) <= 2)
    throw new Refused(`There is no command "${asked}".${near.length ? ` Did you mean ${near.join(' or ')}?` : ''}\nAll of them: npx cloudlake --help`, {code: 2})
  }
  const it = await COMMANDS[name][0]()
  const rest = args.toSpliced(first.index, 1)
  if (has('help')) return console.log(`${bold(`cloudlake ${name}`)}\n\n${it.help}\n\nEverywhere:\n${EVERYWHERE}`)
  const {values, positionals} = parseArgs({args: rest, options: {...GLOBAL, ...it.options}, allowPositionals: true})
  use(values)
  await it.run({values, positionals})
}

function use({cloudlake, account}) {
  if (cloudlake) process.env.CLOUDLAKE = cloudlake
  if (account) process.env.CLOUDLAKE_ACCOUNT = account
}

/** How many letters differ. */
export function distance(a, b) {
  let row = Array.from({length: b.length + 1}, (_, n) => n)
  for (let i = 1; i <= a.length; i++) {
    row = row.reduce((next, up, n) => [...next, n === 0 ? i : Math.min(up + 1, next[n - 1] + 1, row[n - 1] + (a[i - 1] === b[n - 1] ? 0 : 1))], [])
  }
  return row.at(-1)
}

/** The keys that commands made for themselves do not outlive them. */
const leave = () => import('./lakes.mjs').then(({giveBack}) => Promise.race([giveBack(), new Promise((resolve) => setTimeout(resolve, 5000).unref())])).catch(() => {})

export async function main(args) {
  let leaving
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      if (leaving) process.exit(130)
      console.error(`\nStopped. ${mode.stopped ?? ''}`)
      leaving = leave().then(() => process.exit(130))
    })
  }
  try {
    await command(args)
  } catch (error) {
    const usage = String(error.code).startsWith('ERR_PARSE_ARGS')
    const ours = error instanceof Refused || usage
    const message = usage ? `${error.message.split('. To specify')[0]}\nMore: npx cloudlake ${args.find((one) => !one.startsWith('-')) ?? ''} --help` : error.message
    if (mode.json) console.log(JSON.stringify({error: message, ...error.more}, null, 2))
    else if (ours) console.error(`${red('✗')} ${message}${mode.stopped ? `\n${mode.stopped}` : ''}`)
    else console.error(`${red('✗')} Something in Cloudlake went wrong: ${error.stack}`)
    if (!ours && mode.json) console.error(error.stack)
    process.exitCode = usage ? 2 : ours ? error.code : 1
  } finally {
    await leave()
  }
  // Nothing may keep the program alive that a command left open; but what is
  // still on its way to a slow reader has to arrive first.
  if (!leaving) process.stdout.write('', () => process.stderr.write('', () => process.exit()))
}
