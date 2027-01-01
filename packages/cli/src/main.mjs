// Finds the command, reads its options, and says what went wrong in one way.
import {parseArgs} from 'node:util'
import {localProject} from './places.mjs'
import {VERSION, newer} from './version.mjs'
import {Refused, bold, choose, dim, failing, interactive, mode, note} from './ui.mjs'

// [load, line, group]. Loaded when needed: most of them bring packages along.
const manage = (name) => () => import('./manage.mjs').then((all) => all[name])
const COMMANDS = {
  create: [() => import('./create.mjs'), 'Create a Cloudlake in your Cloudflare account', 'Start'],
  import: [() => import('./import.mjs'), 'Import content', 'Start'],
  connect: [() => import('./connect.mjs'), 'Connect an existing website or Studio', 'Start'],
  studio: [() => import('./studio.mjs'), 'Create a Sanity Studio', 'Start'],
  demo: [() => import('./demo.mjs'), 'Add a demo website with sample content', 'Start'],
  dev: [() => import('./dev.mjs'), 'Start the website and the Studio on this computer', 'Use'],
  deploy: [() => import('./studio.mjs').then(({deploy}) => deploy), 'Publish your Studio to your Cloudflare account', 'Use'],
  list: [manage('list'), 'List your Cloudlakes', 'Use'],
  open: [manage('open'), 'Open the dashboard, signed in', 'Use'],
  status: [manage('status'), 'Show the state of a Cloudlake and what to do next', 'Use'],
  log: [() => import('./log.mjs'), 'Show requests and webhooks from the last week', 'Use'],
  query: [() => import('./query.mjs'), 'Run a GROQ query', 'Use'],
  people: [manage('people'), 'Manage who can sign in', 'Use'],
  keys: [manage('keys'), 'Manage API tokens', 'Use'],
  webhooks: [() => import('./webhooks.mjs'), 'Notify a website when content changes', 'Use'],
  ai: [() => import('./ai.mjs'), 'Choose the AI model for editors and see its use', 'Maintain'],
  update: [manage('update'), 'Update a Cloudlake to the version of this package', 'Maintain'],
  domain: [manage('domain'), 'Use your own domain', 'Maintain'],
  export: [() => import('./dataset.mjs').then(({save}) => save), 'Save a dataset to a file', 'Maintain'],
  remove: [manage('remove'), 'Delete a Cloudlake', 'Maintain'],
}
// What people try first, coming from other tools.
const ALSO = {
  start: 'dev', serve: 'dev', run: 'dev', new: 'create', example: 'demo', sample: 'demo', website: 'demo', init: 'create', setup: 'create', ls: 'list', dashboard: 'open', login: 'open', logs: 'log', groq: 'query', explain: 'query', llm: 'ai', model: 'ai', tail: 'log', users: 'people', members: 'people', invite: 'people',
  tokens: 'keys', token: 'keys', key: 'keys', hooks: 'webhooks', webhook: 'webhooks', hook: 'webhooks', upgrade: 'update', publish: 'deploy', domains: 'domain', backup: 'export', rm: 'remove', delete: 'remove', move: 'import', restore: 'import',
}
const GLOBAL = {
  cloudlake: {type: 'string', short: 'c'}, account: {type: 'string'}, json: {type: 'boolean'}, yes: {type: 'boolean', short: 'y'}, help: {type: 'boolean', short: 'h'}, version: {type: 'boolean', short: 'v'},
}
const EVERYWHERE = `  -c, --cloudlake <id>  The Cloudlake to use, by project ID. You can leave it out if you
                        have only one, or in a folder that is connected to one.
  --account <name>      The Cloudflare account to use, if your login has several.
  --json                Print JSON and never ask a question.
  -y, --yes             Confirm without asking.`

const overview = () => `${bold('cloudlake')} ${dim(VERSION)}  Store the content of your website in your own Cloudflare account

  npx cloudlake <command>
${[...new Set(Object.values(COMMANDS).map(([, , group]) => group))].map((group) => `
${bold(group)}
${Object.entries(COMMANDS).filter(([, one]) => one[2] === group).map(([name, [, line]]) => `  ${name.padEnd(10)} ${dim(line)}`).join('\n')}`).join('\n')}

${bold('Options for every command')}
${EVERYWHERE}

  For more about a command, run: npx cloudlake <command> --help`

/** What `npx cloudlake` offers. The rest is in --help. */
const MENU = [
  ['open', 'Open the dashboard', 'signed in'],
  ['dev', 'Start working on it', 'starts the website and the Studio on this computer'],
  ['status', 'Show its status', 'online and on this computer'],
  ['log --follow', 'Watch the log', 'every request, as it happens'],
  ['people add', 'Add a person', 'gives you a link to send them'],
  ['deploy', 'Publish the Studio', 'after you change its code'],
  ['ai', 'Set up AI', 'the model for editors, and its use'],
  ['connect', 'Connect a website or Studio', 'one you already have'],
  ['studio', 'Create a Studio', 'on this computer'],
  ['import', 'Import content', 'from a backup or another project'],
  ['update', 'Update it', 'to the version of this command'],
  ['create', 'Create another Cloudlake', 'for another project'],
  ['', 'Nothing, I am done'],
]
export const AGAIN = 'To get back to this menu, run: npx cloudlake'

/** Without a command: the first one is made, or there is something to choose. Nothing when somebody is done. */
async function home() {
  const {lakes, pick} = await import('./lakes.mjs')
  if (!(await lakes()).length) return ['create']
  const lake = await pick()
  process.env.CLOUDLAKE = lake.name
  process.env.CLOUDLAKE_ACCOUNT = lake.account.id
  const chosen = await choose(`What do you want to do with ${bold(lake.name)}?`, MENU.filter(([one]) => one !== 'dev' || localProject(undefined, {inside: true}))).catch((error) => { if (error.code !== 130) throw error })
  if (!chosen) return void console.log(`\n${AGAIN}`)
  return chosen.split(' ')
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
    const chosen = await home()
    if (!chosen) return
    await command([...args, ...chosen])
    // Setup ends with this itself.
    if (chosen[0] !== 'create') console.log(`\n${dim(AGAIN)}`)
    return
  }
  if (asked === 'help') {
    const about = tokens.filter(({kind}) => kind === 'positional')[1]?.value
    return about ? command([about, '--help']) : console.log(overview())
  }
  const name = ALSO[asked] ?? asked
  if (!Object.hasOwn(COMMANDS, name)) {
    const near = Object.keys(COMMANDS).filter((one) => distance(one, asked) <= 2)
    throw new Refused(`Unknown command "${asked}".${near.length ? ` Did you mean ${near.join(' or ')}?` : ''}\nTo list all commands, run: npx cloudlake --help`, {code: 2})
  }
  const it = await COMMANDS[name][0]()
  const rest = [...args.toSpliced(first.index, 1), ...(asked === 'tail' ? ['--follow'] : [])]
  if (has('help')) return console.log(`${bold(`cloudlake ${name}`)}\n\n${it.help}\n\nOptions for every command:\n${['create', 'list'].includes(name) ? EVERYWHERE.slice(EVERYWHERE.indexOf('  --account')) : EVERYWHERE}`)
  const {values, positionals} = parseArgs({args: rest, options: {...GLOBAL, ...it.options}, allowPositionals: true})
  use(values)
  // These two put this very version online, so it has to be known before. Otherwise it can wait until the work is done.
  const early = ['create', 'update'].includes(name)
  const update = interactive() ? newer() : undefined
  const tell = (version) => version && note(`Cloudlake ${version} is out, and this is ${VERSION}. To use it, run: npx cloudlake@latest ${name}`)
  if (early) tell(await update)
  await it.run({values, positionals})
  if (!early) tell(await update)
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
    const message = usage ? `${error.message.split('. To specify')[0]}\nFor help, run: npx cloudlake ${args.find((one) => !one.startsWith('-')) ?? ''} --help` : error.message
    if (mode.json) console.log(JSON.stringify({error: message, ...error.more}, null, 2))
    else if (ours) failing(`${message}${mode.stopped ? `\n${mode.stopped}` : ''}`, {asked: error.code === 130})
    else failing(`Cloudlake failed unexpectedly: ${error.stack}`)
    if (!ours && mode.json) console.error(error.stack)
    process.exitCode = usage ? 2 : ours ? error.code : 1
  } finally {
    await leave()
  }
  // Nothing may keep the program alive that a command left open; but what is
  // still on its way to a slow reader has to arrive first.
  if (!leaving) process.stdout.write('', () => process.stderr.write('', () => process.exit()))
}
