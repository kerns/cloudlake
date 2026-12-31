// Prepare a user-owned Studio. Only --deploy builds and publishes it.
import {cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, join, relative, resolve} from 'node:path'
import {parseEnv} from 'node:util'
import {installPackages, run as program} from '@cloudlake/server/install'
import {setUp, state} from './ai.mjs'
import {cloudflare} from './cloudflare.mjs'
import {VERSION, deployStudio} from './deploy.mjs'
import {answers, attach, studioHost} from './domains.mjs'
import {nameOf, pick, subdomainOf} from './lakes.mjs'
import {allow} from './manage.mjs'
import {checkout, inCheckout, root} from './places.mjs'
import {ownPage} from './studio-page.mjs'
import {Refused, answer, aside, bold, browse, dim, done, during, interactive, note, pause, say, several, sure} from './ui.mjs'

export const options = {plugin: {type: 'string', multiple: true, default: []}, plugins: {type: 'string'}, deploy: {type: 'boolean'}, new: {type: 'boolean'}, 'no-open': {type: 'boolean'}}
export const help = `Prepares an official Sanity Studio locally. Only --deploy puts it online.

  npx cloudlake studio --new              create a separate project and install from npm
  npx cloudlake studio --new --plugins media,vision   with these plugins; "none" for a bare one
  npx cloudlake studio ./studio           check the local installation
  npx cloudlake studio ./studio --deploy  build and upload to your Cloudflare account

  --plugins <names>   media  a library of all images and files (sanity-plugin-media)
                      ai     proposes titles, alternative texts, drafts and edits (@cloudlake/ai)
                      vision runs GROQ queries and shows the results (@sanity/vision)
                      All are recommended. Without a terminal and this option: media, vision,
                      and ai when a model is set up. With one, AI gets Cloudflare's Workers AI
                      when nothing is set up yet; change it with npx cloudlake ai setup
  --plugin <file>     a local archive of @cloudlake/studio or @cloudlake/ai; can be given twice

  Connect an existing Studio first with npx cloudlake connect <folder>.
  You can also build and host the Studio yourself. Use npx cloudlake open for project settings.`

// What a new Studio can have from the start. They are ordinary plugins: a line in
// sanity.config.ts, and out again without anything left behind.
const PLUGINS = {
  media: {title: 'Media browser', hint: 'a library of all images and files, with tags and search', package: 'sanity-plugin-media', version: '^7.1.3'},
  ai: {title: 'AI', hint: 'proposes titles, alternative texts, drafts and edits; runs on Cloudflare, no key needed', package: '@cloudlake/ai', version: VERSION},
  // Its own AI buttons need Sanity's service.
  vision: {title: 'Vision', hint: 'runs GROQ queries and shows the results; the log in the dashboard opens queries in it', package: '@sanity/vision', version: '7.1.0', name: 'visionTool', options: '{ai: false}'},
}
// Not on npm yet, so a new Studio gets these as a file.
const OURS = {'@cloudlake/studio': 'studio-plugin', '@cloudlake/ai': 'studio-ai'}
const file = (name) => name.slice(1).replace('/', '-')

/** Which plugins a new Studio gets. `possible`: whether AI can be had here at all. */
async function chosen(given, possible) {
  if (given.plugins !== undefined) {
    const names = given.plugins.split(',').map((one) => one.trim()).filter((one) => one && one !== 'none')
    const wrong = names.find((one) => !Object.hasOwn(PLUGINS, one))
    if (wrong) throw new Refused(`There is no plugin "${wrong}" to choose here. There is: ${Object.keys(PLUGINS).join(', ')}, or none. Any other goes into sanity.config.ts, as in every Studio.`, {code: 2})
    return Object.keys(PLUGINS).filter((one) => names.includes(one))
  }
  const offered = Object.keys(PLUGINS).filter((one) => one !== 'ai' || possible)
  if (interactive()) return several('Which plugins? All are recommended', offered.map((one) => [one, PLUGINS[one].title, PLUGINS[one].hint]), {flag: '--plugins', start: offered})
  const model = possible && (await state().catch(() => undefined))?.provider
  return offered.filter((one) => one !== 'ai' || model)
}

const configured = (folder) => existsSync(folder) && readdirSync(folder).some((name) => /^sanity\.config\.[cm]?[jt]sx?$/.test(name))

/** Where a new Studio goes: beside the source code of Cloudlake, not in it. */
export function folderFor(name, path) {
  const folder = resolve(path ?? join(inCheckout() ? join(checkout, '..') : '.', `${name.replace(/-studio$/, '')}-studio`))
  const way = relative(process.cwd(), folder)
  return {folder, shown: way.startsWith('..') ? way : `./${way}`}
}
/** The same, or the next one with nothing in it. */
export function freeFolder(name) {
  for (let n = 1; ; n++) {
    const place = folderFor(name, n === 1 ? undefined : `${folderFor(name).folder}-${n}`)
    if (!existsSync(place.folder) || !readdirSync(place.folder).length) return place
  }
}
const unreleased = () => !checkout && JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).private

/** Makes a new Studio with its packages and, when somebody is there, a model for AI. */
export async function make(lake, given = {}, path) {
  const {folder, shown} = folderFor(lake.name, path)
  if (existsSync(folder) && readdirSync(folder).length) throw new Refused(`${shown} is there already, and not empty.`)
  // Keep the plugins outside the core package. Private builds never look
  // up an unreleased package name on a public registry.
  const archives = Object.fromEntries((given.plugin ?? []).map((path) => {
    const name = Object.keys(OURS).find((one) => basename(path).startsWith(file(one)))
    if (!name || !path.endsWith('.tgz') || !statSync(resolve(path), {throwIfNoEntry: false})?.isFile()) throw new Refused(`${path} is not an archive of ${Object.keys(OURS).join(' or ')}, as npm pack makes them.`)
    return [name, resolve(path)]
  }))
  const missing = (name) => unreleased() && !archives[name]
  if (missing('@cloudlake/studio')) throw new Refused('Use --plugin <file.tgz> with the private core package. Run npm pack in packages/studio-plugin/ to create the archive.')
  const plugins = given.all ? Object.keys(PLUGINS).filter((one) => one !== 'ai' || !missing('@cloudlake/ai')) : await chosen(given, !missing('@cloudlake/ai'))
  if (plugins.includes('ai') && missing('@cloudlake/ai')) throw new Refused('Add --plugin <file.tgz> for AI too. Run npm pack in packages/studio-ai/ to create the archive.')
  cpSync(join(root, 'starter'), folder, {recursive: true})
  // npm leaves files called .gitignore out of a package.
  renameSync(join(folder, 'gitignore'), join(folder, '.gitignore'))
  const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
  manifest.name = basename(folder)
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
  writeFileSync(config, withPlugins(titled(readFileSync(config, 'utf8'), lake.title), plugins))
  writeFileSync(join(folder, '.env'), `# The address of the Cloudlake. Not a secret.\nSANITY_STUDIO_CLOUDLAKE_URL=${lake.url}\n`)
  done(`Made the Studio in ${shown}${plugins.length ? `, with ${plugins.map((one) => PLUGINS[one].title).join(', ')}` : ''}`)
  await install(folder)

  // The menu is there from now on; without a model it can only say so.
  let modelMissing = false
  if (plugins.includes('ai')) {
    const now = await state().catch(() => undefined)
    modelMissing = !now?.provider
    // The one that needs nothing from anybody. `cloudlake ai setup` has the others.
    if (now && modelMissing && interactive() && lake.account) {
      await setUp(lake, now, {provider: 'cloudflare'}).then(() => (modelMissing = false), (error) => {
        // The Studio is made; the model can come later.
        if (!(error instanceof Refused) || error.code === 130) throw error
        note(error.message)
        modelMissing = !error.more.kept
      })
      if (!modelMissing) aside(`Another model: npx cloudlake ai setup -c ${lake.name}`)
    }
  }
  return {folder, plugins, modelMissing}
}

async function install(folder) {
  const other = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].find((name) => existsSync(join(folder, name)))
  if (other) throw new Refused(`Install the packages of ${folder} first. It has a ${other}.`)
  await during('Installing the Studio\'s packages, about a minute', async () => {
    const {ok, output} = await installPackages(folder, {stdio: 'pipe'})
    if (!ok) throw new Refused(`npm could not install the packages of ${folder}:\n${output.slice(-1500)}`)
    return 'Installed the Studio\'s packages'
  })
}

export async function run({values: given, positionals: [path]}) {
  let folder = resolve(path ?? '.')
  let made
  const lake = await pick()
  if (given.new || (!path && !configured(folder))) {
    const place = folderFor(lake.name, path)
    folder = place.folder
    if (configured(folder)) note(`${relative(process.cwd(), folder) || 'This folder'} has a Studio already. Nothing new was made.`)
    else {
      if (!given.new && !(await sure(`There is no Studio in this folder. Make a new one in ${place.shown}?`, {flag: '--new, or the folder of your Studio'}))) throw new Refused('Nothing was made.')
      const title = await nameOf(lake).catch(() => undefined)
      made = await make({...lake, title}, given, path)
    }
  }
  if (!configured(folder)) throw new Refused(`There is no sanity.config.ts in ${folder}.`, {code: 2})
  if (!made && given.plugins !== undefined) throw new Refused(`--plugins is for a new Studio. In ${folder}, plugins go into sanity.config.ts.`, {code: 2})
  if (!made && !installed(folder)) await install(folder)
  const {plugins = [], modelMissing = false} = made ?? {}

  if (!given.deploy) {
    const dashboard = new URL('/admin', lake.url).href
    const at = relative(process.cwd(), folder) || '.'
    return answer({folder, dashboard, deployed: false, ...(made && {plugins, aiModelMissing: modelMissing})}, `
${bold('Next')}
  ${at === '.' ? '' : `cd ${at}\n  `}npm run dev
    ${dim('The Studio on this computer, at http://localhost:3333')}
  npx cloudlake studio . --deploy -c ${lake.name}
    ${dim('The Studio online, in your Cloudflare account')}${modelMissing ? `
  npx cloudlake ai -c ${lake.name}
    ${dim('The model behind the AI menu. Until then it says that it is not set up')}` : ''}

People, tokens and CORS: ${dashboard}`)
  }

  const {name, account} = {name: `${lake.name}-studio`, account: lake.account}
  if (!lake.studio && (await cloudflare(`/accounts/${account.id}/workers/scripts`)).some(({id}) => id === name)) {
    throw new Refused(`There is already a Worker ${name} in ${account.name}, which this command did not make. It stays as it is; rename or delete it first.`)
  }
  const host = lake.domains[0] && studioHost(lake.domains[0])
  const workersUrl = `https://${name}.${await subdomainOf(account)}.workers.dev`
  let url = lake.studio?.url ?? workersUrl
  const out = mkdtempSync(join(tmpdir(), 'cloudlake-studio-'))
  try {
    await during('Building the Studio', async () => {
      const {status, output} = await program(process.execPath, [sanity(folder), 'build', out, '--yes'], {
        cwd: folder,
        env: {...process.env, SANITY_STUDIO_CLOUDLAKE_URL: lake.url, SANITY_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', CI: '1'},
      })
      if (status !== 0) throw new Refused(`The Studio did not build:\n${output.slice(-3000)}`)
      if (!mentions(out, new URL(lake.url).hostname)) throw new Refused(`This Studio still talks to Sanity. Connect it first: npx cloudlake connect -c ${lake.name} ${relative(process.cwd(), folder) || '.'}`)
      ownPage(folder, out, lake.url, previewed(folder))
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
      say(`${error.message}\nThe Studio works at ${url}.`)
    })
  }
  // Somebody may open it at either address.
  for (const one of new Set([url, workersUrl])) await allow(new URL(one).origin)
  await during('Waiting for its address', async () => ((await answers(url)) && (await complete(url)) ? `The Studio is at ${bold(url)}` : `The Studio will be at ${bold(url)} in a few minutes`))
  if (interactive() && !given['no-open']) await browse(url)
  answer({url, folder, deployed: true, ...(made && {plugins, aiModelMissing: modelMissing})}, `${modelMissing ? `\nThe AI menu needs a model: ${dim(`npx cloudlake ai -c ${lake.name}`)}` : ''}${made ? `\nOn this computer: ${dim(`cd ${relative(process.cwd(), folder) || '.'} && npm run dev`)}` : ''}\nPut changes online: ${dim(`npx cloudlake studio ${relative(process.cwd(), folder) || '.'} --deploy`)}`)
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

const mentions = (folder, text) => readdirSync(folder, {recursive: true}).some((name) => /\.(?:js|html)$/.test(name) && statSync(join(folder, name)).isFile() && readFileSync(join(folder, name), 'utf8').includes(text))
