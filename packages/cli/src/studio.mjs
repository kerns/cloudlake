// Prepare a user-owned Studio. Only --deploy builds and publishes it.
import {cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, join, relative, resolve} from 'node:path'
import {parseEnv} from 'node:util'
import {installPackages, run as program} from '@kerns/cloudlake-server/install'
import {setUp, state} from './ai.mjs'
import {cloudflare} from './cloudflare.mjs'
import {VERSION, deployStudio} from './deploy.mjs'
import {answers, attach, studioHost} from './domains.mjs'
import {addressIn, nameOf, pick, subdomainOf} from './lakes.mjs'
import {allow} from './manage.mjs'
import {checkout, examples, inCheckout, root} from './places.mjs'
import {shown as way} from './project.mjs'
import {ownPage} from './studio-page.mjs'
import {Refused, answer, aside, bold, browse, dim, done, during, interactive, note, pause, say, several, sure} from './ui.mjs'

export const options = {plugin: {type: 'string', multiple: true, default: []}, plugins: {type: 'string'}, deploy: {type: 'boolean'}, new: {type: 'boolean'}, 'no-open': {type: 'boolean'}}
export const help = `Creates a Sanity Studio on this computer, or checks one. To publish it, run: npx cloudlake deploy

  npx cloudlake studio --new                          Create a Studio in a new folder
  npx cloudlake studio --new --plugins media,vision   Create one with only these plugins
  npx cloudlake studio ./studio                       Check the Studio in this folder
  npx cloudlake studio --new --deploy                 Create one and publish it

  --plugins <names>  Plugins for a new Studio. Use "none" for no plugins.
                       media   A library of all images and files (sanity-plugin-media)
                       ai      Suggests titles, alternative texts, drafts and edits (@kerns/cloudlake-studio-ai)
                       vision  Runs GROQ queries and shows the results (@sanity/vision)
                     In a terminal, the default is all three. AI then uses Cloudflare Workers AI
                     until you choose another model with "npx cloudlake ai setup".
                     Without a terminal, the default is media and vision, plus ai if a model is set.
  --plugin <file>    An npm archive of @kerns/cloudlake-studio-connect or @kerns/cloudlake-studio-ai. You can use it twice.
  --no-open          Do not open the browser.

  To connect a Studio you already have, run: npx cloudlake connect <folder>
  You can also build the Studio and host it anywhere else.`

// What a new Studio can have from the start. They are ordinary plugins: a line in
// sanity.config.ts, and out again without anything left behind.
const PLUGINS = {
  media: {title: 'Media browser', hint: 'A library of all images and files, with tags and search', package: 'sanity-plugin-media', version: '^7.1.3'},
  ai: {title: 'AI', hint: 'Suggests titles, alternative texts, drafts and edits. Needs no API key', package: '@kerns/cloudlake-studio-ai', version: VERSION},
  // Its own AI buttons need Sanity's service.
  vision: {title: 'Vision', hint: 'Runs GROQ queries and shows the results', package: '@sanity/vision', version: '7.1.0', name: 'visionTool', options: '{ai: false}'},
}
// From a checkout, a new Studio gets these as a file, so that it has the code as it is here.
const OURS = {'@kerns/cloudlake-studio-connect': 'studio-connect', '@kerns/cloudlake-studio-ai': 'studio-ai'}
const file = (name) => name.slice(1).replace('/', '-')

/** Which plugins a new Studio gets. `possible`: whether AI can be had here at all. */
async function chosen(given, possible) {
  if (given.plugins !== undefined) {
    const names = given.plugins.split(',').map((one) => one.trim()).filter((one) => one && one !== 'none')
    const wrong = names.find((one) => !Object.hasOwn(PLUGINS, one))
    if (wrong) throw new Refused(`There is no plugin "${wrong}" to choose here. Use ${Object.keys(PLUGINS).join(', ')} or none. Add any other plugin in sanity.config.ts.`, {code: 2})
    return Object.keys(PLUGINS).filter((one) => names.includes(one))
  }
  const offered = Object.keys(PLUGINS).filter((one) => one !== 'ai' || possible)
  if (interactive()) return several('Which plugins do you want? All are recommended', offered.map((one) => [one, PLUGINS[one].title, PLUGINS[one].hint]), {flag: '--plugins', start: offered})
  const model = possible && (await state().catch(() => undefined))?.provider
  return offered.filter((one) => one !== 'ai' || model)
}

const configured = (folder) => existsSync(folder) && readdirSync(folder).some((name) => /^sanity\.config\.[cm]?[jt]sx?$/.test(name))

/** Where a new Studio goes: beside the source code of Cloudlake, not in it. */
function folderFor(name, path, what = 'studio') {
  const folder = resolve(path ?? join(inCheckout() ? join(checkout, '..') : '.', `${name.replace(/-(?:studio|cloudlake)$/, '')}-${what}`))
  return {folder, shown: way(folder)}
}
const unreleased = () => !checkout && JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).private

/**
 * Makes a new Studio with its packages and, when somebody is there, a model for AI.
 * `files`: only its files. Whoever made the project around it does the rest.
 */
export async function make(lake, given = {}, path) {
  const {folder, shown} = folderFor(lake.name, path)
  if (existsSync(folder) && readdirSync(folder).length) throw new Refused(`The folder ${shown} already exists and is not empty.`)
  // Keep the plugins outside the core package. Private builds never look
  // up an unreleased package name on a public registry.
  const archives = Object.fromEntries((given.plugin ?? []).map((path) => {
    const name = Object.keys(OURS).find((one) => basename(path).startsWith(file(one)))
    if (!name || !path.endsWith('.tgz') || !statSync(resolve(path), {throwIfNoEntry: false})?.isFile()) throw new Refused(`${path} is not an npm archive of ${Object.keys(OURS).join(' or ')}. Create one with npm pack.`)
    return [name, resolve(path)]
  }))
  const missing = (name) => unreleased() && !archives[name]
  if (missing('@kerns/cloudlake-studio-connect')) throw new Refused('This private build needs --plugin <file.tgz>. To create the archive, run npm pack in packages/studio-connect/.')
  const plugins = given.all ? Object.keys(PLUGINS).filter((one) => one !== 'ai' || !missing('@kerns/cloudlake-studio-ai')) : await chosen(given, !missing('@kerns/cloudlake-studio-ai'))
  if (plugins.includes('ai') && missing('@kerns/cloudlake-studio-ai')) throw new Refused('Add --plugin <file.tgz> for AI too. To create the archive, run npm pack in packages/studio-ai/.')
  cpSync(join(root, 'starter'), folder, {recursive: true})
  // `site`: the demo website, whose Studio has a schema and a config of its own.
  if (given.site) {
    rmSync(join(folder, 'schema'), {recursive: true})
    for (const name of ['schema', 'structure.ts', 'sanity.config.ts', '_headers']) cpSync(join(examples, 'studio', name), join(folder, name), {recursive: true})
  }
  // npm leaves files called .gitignore out of a package.
  renameSync(join(folder, 'gitignore'), join(folder, '.gitignore'))
  const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
  manifest.name = basename(folder)
  if (given.site) manifest.dependencies['@sanity/icons'] = JSON.parse(readFileSync(join(examples, 'studio/package.json'), 'utf8')).dependencies['@sanity/icons']
  for (const one of plugins) manifest.dependencies[PLUGINS[one].package] = PLUGINS[one].version
  for (const [name, source] of Object.entries(OURS)) {
    if (!manifest.dependencies[name]) continue
    let archive
    if (archives[name]) cpSync(archives[name], join(folder, (archive = basename(archives[name]))))
    else if (checkout) {
      const packed = await program('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', folder], {cwd: join(checkout, 'packages', source)})
      if (packed.status !== 0) throw new Refused(`Could not package ${name}. ${packed.output}`)
      archive = JSON.parse(packed.stdout)[0].filename
    } else continue
    manifest.dependencies[name] = `file:${archive}`
  }
  manifest.dependencies = Object.fromEntries(Object.entries(manifest.dependencies).sort(([a], [b]) => (a < b ? -1 : 1)))
  writeFileSync(join(folder, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  const config = join(folder, 'sanity.config.ts')
  const text = titled(readFileSync(config, 'utf8'), lake.title)
  writeFileSync(config, given.site ? text : withPlugins(text, plugins))
  writeFileSync(join(folder, '.env'), `# The address of the Cloudlake. Not a secret.\nSANITY_STUDIO_CLOUDLAKE_URL=${lake.url}\n${given.site ? `# The website in the Preview tool.\nSANITY_STUDIO_PREVIEW_URL=${given.site}\n` : ''}`)
  if (given.files) return {folder, plugins}
  done(`Created the Studio in ${shown}${plugins.length ? ` with ${plugins.map((one) => PLUGINS[one].title).join(', ')}` : ''}`)
  await install(folder)

  // The menu is there from now on; without a model it can only say so.
  let modelMissing = false
  if (plugins.includes('ai')) {
    const now = await state().catch(() => undefined)
    modelMissing = !now?.provider
    // The one that needs nothing from anybody. `cloudlake ai setup` has the others.
    if (now && modelMissing && interactive() && lake.account) {
      modelMissing = !(await turnOn(lake))
    }
  }
  return {folder, plugins, modelMissing}
}

/** AI with the model that needs nothing from anybody. `cloudlake ai setup` has the others. */
export async function turnOn(lake) {
  const now = await state().catch(() => undefined)
  // What an admin turned off stays off.
  if (!now || now.off || now.provider) return Boolean(now?.provider)
  try {
    await during('Turning on AI suggestions', async () => {
      await setUp(now, {provider: 'cloudflare'})
      return 'Turned on AI suggestions with Cloudflare Workers AI'
    })
    aside('To use another model or your own API key, or to turn AI off, open AI in the dashboard')
    return true
  } catch (error) {
    // The Studio is made; the model can come later.
    if (!(error instanceof Refused) || error.code === 130) throw error
    note(error.message)
    return false
  }
}

export async function install(folder) {
  const other = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].find((name) => existsSync(join(folder, name)))
  if (other) throw new Refused(`${folder} has a ${other}. Install its packages with that package manager first.`)
  await during('Installing the Studio packages, which takes about a minute', async () => {
    const {ok, output} = await installPackages(folder, {stdio: 'pipe'})
    if (!ok) throw new Refused(`npm could not install the packages in ${folder}:\n${output.slice(-1500)}`)
    return 'Installed the Studio packages'
  })
}

export async function run({values: given, positionals: [path]}) {
  let folder = resolve(path ?? '.')
  let made
  const lake = await pick()
  if (given.new || (!path && !configured(folder))) {
    const place = folderFor(lake.name, path)
    folder = place.folder
    if (configured(folder)) note(`${relative(process.cwd(), folder) || 'This folder'} already has a Studio. Nothing was created.`)
    else {
      if (!given.new && !(await sure(`This folder has no Studio. Create one in ${place.shown}?`, {flag: '--new, or the folder of your Studio'}))) throw new Refused('Nothing was created.')
      const title = await nameOf(lake).catch(() => undefined)
      made = await make({...lake, title}, given, path)
    }
  }
  if (!configured(folder)) throw new Refused(`There is no sanity.config.ts in ${folder}.`, {code: 2})
  if (!made && given.plugins !== undefined) throw new Refused(`--plugins only works with a new Studio. For ${folder}, add plugins in sanity.config.ts.`, {code: 2})
  if (!made && !installed(folder)) await install(folder)
  const {plugins = [], modelMissing = false} = made ?? {}

  if (!given.deploy) {
    const dashboard = new URL('/admin', lake.url).href
    const at = relative(process.cwd(), folder) || '.'
    return answer({folder, dashboard, deployed: false, ...(made && {plugins, aiModelMissing: modelMissing})}, `
${bold('Next')}
  ${at === '.' ? '' : `cd ${at}\n  `}npm run dev
    ${dim('Start the Studio on this computer, at http://localhost:3333')}
  npx cloudlake deploy
    ${dim('Publish the Studio to your Cloudflare account')}${modelMissing ? `
  npx cloudlake ai -c ${lake.name}
    ${dim('Choose a model for the AI menu')}` : ''}

Manage people, tokens and CORS origins at ${dashboard}`)
  }

  const {url, problem} = await publish(lake, folder)
  if (problem) note(problem)
  if (interactive() && !given['no-open']) await browse(url)
  answer({url, folder, deployed: true, ...(made && {plugins, aiModelMissing: modelMissing})}, `${modelMissing ? `\nThe AI menu needs a model. To choose one, run: ${dim(`npx cloudlake ai -c ${lake.name}`)}` : ''}${made ? `\nTo start it on this computer, run: ${dim(`cd ${relative(process.cwd(), folder) || '.'} && npm run dev`)}` : ''}\nTo publish changes, run: ${dim(`npx cloudlake deploy ${path || made ? relative(process.cwd(), folder) || '.' : ''}`.trim())}`)
}

/** `cloudlake deploy`: what `sanity deploy` is to a Studio at Sanity. */
export const deploy = {
  options: {'no-open': options['no-open']},
  help: `Publishes your Studio to your Cloudflare account, so that editors can use it in any browser.
It builds the Studio on this computer and uploads the result. Run it again after you change
the code of the Studio or update its packages. Changes to content do not need it.

  npx cloudlake deploy             Publish the Studio in this folder, or in ./studio
  npx cloudlake deploy ./studio    Publish the Studio in another folder

  The address is <id>-studio at workers.dev. A Cloudlake with a domain of your own, such as
  cms.example.com, also gives the Studio cms-studio.example.com.

  --no-open  Do not open the browser.`,
  async run({values: given, positionals: [path]}) {
    const folder = [path ?? '.', ...(path ? [] : ['studio'])].map((one) => resolve(one)).find(configured)
    if (!folder) throw new Refused(`There is no sanity.config.ts in ${path ? resolve(path) : 'this folder or in ./studio'}. Give the folder of your Studio: npx cloudlake deploy <folder>`, {code: 2})
    // The one the Studio is connected to, which its own folder knows.
    const at = process.env.CLOUDLAKE ?? addressIn(folder)
    if (at) process.env.CLOUDLAKE = at
    await run({values: {...given, deploy: true}, positionals: [folder]})
  },
}

/** Builds a Studio and puts it online as a Worker of its own, for editors anywhere. `problem`: what is not as it should be. */
export async function publish(lake, folder) {
  const {name, account} = {name: `${lake.name}-studio`, account: lake.account}
  if (!lake.studio && (await cloudflare(`/accounts/${account.id}/workers/scripts`)).some(({id}) => id === name)) {
    throw new Refused(`${account.name} already has a Worker ${name} that Cloudlake did not create. Rename or delete it first.`)
  }
  const host = lake.domains?.[0] && studioHost(lake.domains[0])
  const workersUrl = `https://${name}.${await subdomainOf(account)}.workers.dev`
  let url = lake.studio?.url ?? workersUrl
  let problem
  const out = mkdtempSync(join(tmpdir(), 'cloudlake-studio-'))
  try {
    await during('Building the Studio', async () => {
      const {status, output} = await program(process.execPath, [sanity(folder), 'build', out, '--yes'], {
        cwd: folder,
        env: {...process.env, SANITY_STUDIO_CLOUDLAKE_URL: lake.url, SANITY_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', CI: '1'},
      })
      if (status !== 0) throw new Refused(`Could not build the Studio:\n${output.slice(-3000)}`)
      if (!connected(out, new URL(lake.url).hostname)) throw new Refused(`This Studio still uses Sanity. To connect it, run: npx cloudlake connect -c ${lake.name} ${relative(process.cwd(), folder) || '.'}`)
      ownPage(folder, out, lake.url, previewed(folder), [...(lake.domains ?? []).map((one) => `https://${one}`), lake.workersUrl])
      return 'Built the Studio'
    })
    await during('Uploading the Studio', async () => {
      await deployStudio({name, of: lake.name, account}, out)
      return 'Uploaded the Studio'
    })
  } finally {
    rmSync(out, {recursive: true, force: true})
  }
  if (host) {
    await attach(account, name, host).then(() => (url = `https://${host}`), (error) => {
      if (!(error instanceof Refused)) throw error
      problem = `${error.message}\nThe Studio is at ${url}.`
    })
  }
  // Somebody may open it at either address.
  for (const one of new Set([url, workersUrl])) await allow(new URL(one).origin)
  await during('Waiting for its address', async () => ((await answers(url)) && (await complete(url)) ? `The Studio is at ${bold(url)}` : `The Studio will be at ${bold(url)} in a few minutes`))
  lake.studio = {name, url}
  return {url, problem}
}

/**
 * For about a minute, Cloudflare can give out the page of a new site and not
 * yet the script in it. Somebody who looks then sees an empty page.
 */
export async function complete(url, {wait = 2000, tries = 60, get = fetch} = {}) {
  const text = async (address) => {
    const answer = await get(address, {signal: AbortSignal.timeout(15_000)}).catch(() => undefined)
    return answer?.ok ? answer.text() : undefined
  }
  // One place after another gets it, so one good answer says little.
  for (let n = 0, good = 0; n < tries; n++) {
    const scripts = [...((await text(url)) ?? '').matchAll(/<script[^>]+src="(\/[^"]+)"/g)].map(([, path]) => new URL(path, url).href)
    good = scripts.length && (await Promise.all(scripts.map(text))).every((one) => one !== undefined) ? good + 1 : 0
    if (good === 5) return true
    await pause(wait)
  }
  return false
}

/** The starter's sanity.config.ts with the name people know: Studio shows it at the top. */
const titled = (text, title) => (title ? text.replace("title: 'Content'", () => `title: '${title.replace(/[\\']/g, '\\$&').replace(/\s+/g, ' ')}'`) : text)

/** The starter's sanity.config.ts with these plugins in it. */
export function withPlugins(text, names) {
  if (!names.length) return text
  const imports = names.map((one) => `import {${PLUGINS[one].name ?? one}} from '${PLUGINS[one].package}'\n`).join('')
  const calls = names.map((one) => `${PLUGINS[one].name ?? one}(${PLUGINS[one].options ?? ''})`).join(', ')
  const changed = text.replace(/^import \{structureTool\}/m, () => `${imports}import {structureTool}`).replace('[structureTool()]', () => `[structureTool(), ${calls}]`)
  if (changed.split('\n').length !== text.split('\n').length + names.length || !changed.includes(calls)) throw new Error('The starter has changed: plugins cannot be added')
  return changed
}

/** The website in the Preview tool, from where the build itself reads it. */
export const previewed = (folder) => [process.env, ...['.env.production.local', '.env.production', '.env.local', '.env'].map((name) => join(folder, name)).filter(existsSync).map((file) => parseEnv(readFileSync(file, 'utf8')))]
  .map((one) => one.SANITY_STUDIO_PREVIEW_URL).find((one) => one !== undefined)

/** In a workspace the packages can be in a folder above. */
function installed(folder) {
  try {
    return Boolean(sanity(folder))
  } catch {
    return false
  }
}
function sanity(folder) {
  for (let at = folder; ; at = resolve(at, '..')) {
    const file = join(at, 'node_modules/sanity/package.json')
    if (existsSync(file)) {
      const {bin} = JSON.parse(readFileSync(file, 'utf8'))
      return join(at, 'node_modules/sanity', typeof bin === 'string' ? bin : bin.sanity)
    }
    if (at === resolve(at, '..')) throw new Refused(`The package "sanity" is not installed in ${folder}. Run npm install there.`)
  }
}

/** Whether a built Studio uses this Cloudlake. The build lists all its settings, also those that the code never reads. */
export const connected = (folder, host) => readdirSync(folder, {recursive: true}).some((name) => {
  if (!/\.(?:js|html)$/.test(name) || !statSync(join(folder, name)).isFile()) return false
  const code = readFileSync(join(folder, name), 'utf8').replace(/SANITY_STUDIO_CLOUDLAKE_URL["'`]?\s*:\s*["'`]https?:[^"'`]*["'`]/g, '')
  return code.includes(host) || code.includes('SANITY_STUDIO_CLOUDLAKE_URL')
})
