// Prepare a user-owned Studio. Only --deploy builds and publishes it.
import {spawnSync} from 'node:child_process'
import {cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, join, relative, resolve} from 'node:path'
import {parseEnv} from 'node:util'
import {installPackages} from '@cloudlake/server/install'
import {cloudflare} from './cloudflare.mjs'
import {deployStudio} from './deploy.mjs'
import {answers, attach, studioHost} from './domains.mjs'
import {pick, subdomainOf} from './lakes.mjs'
import {allow} from './manage.mjs'
import {checkout, inCheckout, root} from './places.mjs'
import {ownPage} from './studio-page.mjs'
import {Refused, answer, bold, browse, dim, done, during, interactive, pause, say, sure} from './ui.mjs'

export const options = {plugin: {type: 'string'}, deploy: {type: 'boolean'}, new: {type: 'boolean'}, 'no-open': {type: 'boolean'}}
export const help = `Prepares an official Sanity Studio locally. Only --deploy puts it online.

  npx cloudlake studio --new              create a separate project and install from npm
  npx cloudlake studio --new --plugin ./cloudlake-studio-0.1.0.tgz  use a local plugin archive
  npx cloudlake studio ./studio           check the local installation
  npx cloudlake studio ./studio --deploy  build and upload to your Cloudflare account

  Connect an existing Studio first with npx cloudlake connect <folder>.
  You can also build and host the Studio yourself. Use npx cloudlake open for project settings.`

const configured = (folder) => existsSync(folder) && readdirSync(folder).some((name) => /^sanity\.config\.[cm]?[jt]sx?$/.test(name))

export async function run({values: given, positionals: [path]}) {
  let folder = resolve(path ?? '.')
  let made = false
  const lake = await pick()
  if (given.new || (!path && !configured(folder))) {
    // Beside the source code of Cloudlake, not in it.
    folder = resolve(path ?? join(inCheckout() ? join(checkout, '..') : '.', `${lake.name}-studio`))
    if (existsSync(folder) && readdirSync(folder).length && !configured(folder)) throw new Refused(`${folder} is not empty, and has no Studio.`)
    if (!configured(folder)) {
      if (!given.new && !(await sure(`There is no Studio in this folder. Make a new one in ${relative(process.cwd(), folder)}?`, {flag: '--new, or the folder of your Studio'}))) throw new Refused('Nothing was made.')
      // Keep the plugin outside the core package. Private builds never look
      // up an unreleased package name on a public registry.
      const source = checkout && join(checkout, 'packages/studio-plugin')
      const local = given.plugin && resolve(given.plugin)
      if (local && (!local.endsWith('.tgz') || !statSync(local, {throwIfNoEntry: false})?.isFile())) throw new Refused('Give --plugin the path of a local @cloudlake/studio .tgz archive.')
      if (!local && !source && JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).private) {
        throw new Refused('Use --plugin <path-to-plugin.tgz> with the private core package. Run npm pack in packages/studio-plugin/ to create the archive.')
      }
      cpSync(join(root, 'starter'), folder, {recursive: true})
      // npm leaves files called .gitignore out of a package.
      renameSync(join(folder, 'gitignore'), join(folder, '.gitignore'))
      const file = join(folder, 'package.json')
      const manifest = JSON.parse(readFileSync(file, 'utf8'))
      manifest.name = basename(folder)
      if (local) {
        cpSync(local, join(folder, 'cloudlake-studio.tgz'))
        manifest.dependencies['@cloudlake/studio'] = 'file:cloudlake-studio.tgz'
      } else if (source) {
        const packed = spawnSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', folder], {cwd: source, encoding: 'utf8'})
        if (packed.status !== 0) throw new Refused('Could not package @cloudlake/studio. ' + packed.stderr)
        const [plugin] = JSON.parse(packed.stdout)
        manifest.dependencies['@cloudlake/studio'] = 'file:' + plugin.filename
      }
      writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')
      writeFileSync(join(folder, '.env'), `# The address of the Cloudlake. Not a secret.\nSANITY_STUDIO_CLOUDLAKE_URL=${lake.url}\n`)
      made = true
      done(`Made ${relative(process.cwd(), folder)}, with two document types to change in schema/`)
    }
  }
  if (!configured(folder)) throw new Refused(`There is no sanity.config.ts in ${folder}.`, {code: 2})
  if (made || !installed(folder)) {
    const other = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'].find((name) => existsSync(join(folder, name)))
    if (other) throw new Refused(`Install the packages of ${folder} first. It has a ${other}.`)
    await during('Installing the Studio\'s packages, about a minute', async () => {
      const {ok, output} = installPackages(folder, {stdio: 'pipe'})
      if (!ok) throw new Refused(`npm could not install the packages of ${folder}:\n${output.slice(-1500)}`)
      return 'Installed the Studio\'s packages'
    })
  }

  if (!given.deploy) {
    const dashboard = new URL('/admin', lake.url).href
    const at = relative(process.cwd(), folder) || '.'
    return answer({folder, dashboard, deployed: false}, `
${bold('Next')}
  ${at === '.' ? '' : `cd ${at} && `}npm run dev
    ${dim('The Studio on this computer, at http://localhost:3333')}
  npx cloudlake studio ${at} --deploy -c ${lake.name}
    ${dim('The Studio online, in your Cloudflare account')}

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
      const {status, stdout, stderr} = spawnSync(process.execPath, [sanity(folder), 'build', out, '--yes'], {
        cwd: folder, encoding: 'utf8', maxBuffer: 64 << 20,
        env: {...process.env, SANITY_STUDIO_CLOUDLAKE_URL: lake.url, SANITY_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', CI: '1'},
      })
      if (status !== 0) throw new Refused(`The Studio did not build:\n${`${stdout}${stderr}`.slice(-3000)}`)
      if (!mentions(out, new URL(lake.url).hostname)) throw new Refused(`This Studio still talks to Sanity. Connect it first: npx cloudlake connect -c ${lake.name} ${relative(process.cwd(), folder) || '.'}`)
      ownPage(folder, out, lake.url, previewed(folder))
      return 'Built the Studio'
    })
    await during('Uploading the Studio', async () => {
      deployStudio({name, of: lake.name, account}, out)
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
  answer({url, folder, deployed: true}, `${made ? `\nOn this computer: ${dim(`cd ${relative(process.cwd(), folder) || '.'} && npm run dev`)}` : ''}\nPut changes online: ${dim(`npx cloudlake studio ${relative(process.cwd(), folder) || '.'} --deploy`)}`)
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
