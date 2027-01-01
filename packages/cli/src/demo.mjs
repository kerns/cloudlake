// The demo: a small website with sample content, and a Studio whose schema and
// Preview fit it. Both become folders of the person's own.
import {cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, join, relative} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createClient} from '@sanity/client'
import {installPackages} from '@kerns/cloudlake-server/install'
import {cloudflare, wrangler} from './cloudflare.mjs'
import {WEBSITE_OF} from './deploy.mjs'
import {answers} from './domains.mjs'
import {call, connection, nameOf, pick, subdomainOf} from './lakes.mjs'
import {allow} from './manage.mjs'
import {examples} from './places.mjs'
import {folderFor, freeFolder, install, make} from './studio.mjs'
import {Refused, answer, bold, browse, dim, done, during, interactive, mode, note, sure} from './ui.mjs'

const DATASET = 'production'

export const options = {'no-open': {type: 'boolean'}}
export const help = `Adds a demo website to a Cloudlake, with a Studio to edit it. Use it to try the editor, the
live preview, images and CORS, or as the start of your own website.

  npx cloudlake demo
  npx cloudlake demo -c <id>

It creates two folders on this computer, one for the website and one for the Studio. It adds
sample content to the dataset "${DATASET}": 10 notes, 6 lakes and 3 pages, with images. It
publishes the website to your Cloudflare account as <id>-website and adds its address to the
CORS origins.

  --no-open  Do not open the browser.

To delete the website, run: npx wrangler delete --name <id>-website
"npx cloudlake remove" also deletes it, together with the Cloudlake.`

/** The folder an earlier run made, by what it wrote into `file`; so that one that stopped goes on in the same place. */
function begun(name, what, file, text) {
  const {folder} = folderFor(name, undefined, what)
  for (let n = 1, at = folder; existsSync(at); at = `${folder}-${++n}`) {
    const path = join(at, file)
    if (existsSync(path) && readFileSync(path, 'utf8').includes(text)) return folderFor(name, at, what)
  }
}

/** The settings of the website's Worker, for this Cloudlake. The person's own file from now on. */
export function settingsFor(text, {name, account, url, project, of}) {
  const put = (all, [from, to]) => {
    if (!all.includes(from)) throw new Error(`The demo website has changed: its settings have no ${from}`)
    return all.replace(from, () => to)
  }
  return [
    ['"name": "cloudlake-example",', `"name": "${name}",\n  "account_id": "${account}",`],
    ['https://cloudlake-demo.example.workers.dev', url],
    ['"PROJECT_ID": "cloudlake-demo"', `"PROJECT_ID": "${project}"`],
    ['"DATASET": "production"', `"DATASET": "${DATASET}",\n    // Tells Cloudlake whose website this is.\n    "${WEBSITE_OF}": "${of}"`],
  ].reduce(put, text)
}

// Only for Cloudlake's repository, or built again in the folder.
const NOT_COPIED = new Set(['node_modules', '.wrangler', '.dev.vars', 'content', 'seed.mjs', 'licences.mjs'])

function copyWebsite(folder, lake, name, account) {
  const from = join(examples, 'website')
  cpSync(from, folder, {recursive: true, filter: (path) => !NOT_COPIED.has(relative(from, path).split(/[\\/]/)[0])})
  writeFileSync(join(folder, '.gitignore'), 'node_modules\n.wrangler\n.dev.vars*\n')
  for (const file of ['package.json', 'package-lock.json']) {
    const text = readFileSync(join(folder, file), 'utf8')
    writeFileSync(join(folder, file), text.replaceAll('"cloudlake-example"', JSON.stringify(basename(folder))).replace('node licences.mjs', 'node build.mjs').replace(/^ *"seed": .*\n/m, ''))
  }
  const settings = join(folder, 'wrangler.jsonc')
  writeFileSync(settings, settingsFor(readFileSync(settings, 'utf8'), {name, account: account.id, url: lake.url, project: lake.project, of: lake.name}))
}

/** Makes all of it. The Worker comes last, so that a run that stopped can be started again. */
export async function add(lake, {title} = {}) {
  const {account} = lake
  const name = `${lake.name}-website`
  if ((await cloudflare(`/accounts/${account.id}/workers/scripts`)).some(({id}) => id === name)) {
    throw new Refused(lake.website ? `${lake.name} already has a website at ${lake.website.url}. To publish changes, run "npm run deploy" in its folder.` : `${account.name} already has a Worker ${name} that Cloudlake did not create. Rename or delete it first.`)
  }
  const url = `https://${name}.${await subdomainOf(account)}.workers.dev`
  const {at, key, project} = await connection()

  const datasets = await call('/v1/datasets')
  if (datasets.find((one) => one.name === DATASET)?.aclMode === 'private') throw new Refused(`The dataset ${DATASET} is private, so visitors of the website could not read it. Make it public in the dashboard first.`)

  const old = begun(lake.name, 'website', 'wrangler.jsonc', `"${WEBSITE_OF}": "${lake.name}"`)
  const {folder, shown} = old ?? freeFolder(lake.name, 'website')
  if (old) note(`Continuing with the website in ${shown}`)
  else {
    copyWebsite(folder, lake, name, account)
    done(`Created the website in ${shown}`)
  }
  await during('Installing the packages of the website', async () => {
    const {ok, output} = await installPackages(folder, {stdio: 'pipe'})
    if (!ok) throw new Refused(`npm could not install the packages in ${folder}:\n${output.slice(-1500)}`)
    return 'Installed the packages of the website'
  })
  const its = begun(lake.name, 'studio', '.env', `SANITY_STUDIO_PREVIEW_URL=${url}\n`)
  if (its) {
    note(`Continuing with the Studio in ${its.shown}`)
    await install(its.folder)
  }
  const studio = its ?? (await make({...lake, title}, {all: true, site: url}, freeFolder(lake.name).folder))

  await during('Adding the sample content', async (step) => {
    const {seed} = await import(pathToFileURL(join(examples, 'website/seed.mjs')))
    const client = createClient({projectId: project, dataset: DATASET, token: key, apiHost: at, useProjectHostname: false, useCdn: false, apiVersion: '2025-02-19'})
    // Documents that are there stay as they are: somebody may have worked on them.
    const made = await seed(client, {said: (what) => step(`Adding the sample content: ${what}`), keep: true}).catch((error) => {
      throw new Refused(`The sample content could not be added: ${error.message}`)
    })
    return `Added ${made.documents} documents and ${made.pictures} images to ${DATASET}`
  })
  await during('Publishing the website', async () => {
    // Its search asks the API from the browser. Nobody signs in there, so it gets no credentials.
    await allow(url, false)
    // For drafts in the Preview. The website keeps it as a secret; browsers never get it.
    const {id, key: token} = await call(`/v1/projects/${project}/tokens`, 'POST', {label: 'Demo website, preview', roleName: 'viewer'})
    const dir = mkdtempSync(join(tmpdir(), 'cloudlake-'))
    try {
      writeFileSync(join(dir, 'secrets.json'), JSON.stringify({API_READ_TOKEN: token}), {mode: 0o600})
      await wrangler(['deploy', '-c', join(folder, 'wrangler.jsonc'), '--secrets-file', join(dir, 'secrets.json')], {account: account.id, cwd: folder})
    } catch (error) {
      await call(`/v1/projects/${project}/tokens/${id}`, 'DELETE').catch(() => {})
      throw error
    } finally {
      rmSync(dir, {recursive: true, force: true})
    }
    return (await answers(url)) ? `The website is at ${bold(url)}` : `The website will be at ${bold(url)} in a few minutes`
  })
  return {url, folder, studio: studio.folder}
}

export async function run({values: given}) {
  const lake = await pick()
  const {project} = await connection()
  const {result} = await call(`/v2025-02-19/data/query/${DATASET}?query=${encodeURIComponent('count(*[!string::startsWith(_id, "sample-") && _id != "settings" && !string::startsWith(_type, "system.") && !string::startsWith(_type, "sanity.")])')}`)
  if (result && !(await sure(`The dataset ${DATASET} of ${project} already has ${result} ${result === 1 ? 'document' : 'documents'}. Add the sample content to it?`, {start: false}))) throw new Refused('Nothing was created.')
  mode.stopped = `To continue where it stopped, run: npx cloudlake demo -c ${lake.name}`
  const made = await add(lake, {title: await nameOf(lake).catch(() => undefined)})
  mode.stopped = undefined
  if (interactive() && !given['no-open']) await browse(made.url)
  answer({...made, dataset: DATASET}, `\n${bold('Next')}\n${next(lake.name, made).map(([command, why]) => `  ${command}\n    ${dim(why)}`).join('\n')}`)
}

/** What to do with it, for here and for `cloudlake create`. */
export function next(name, {folder, studio}) {
  const way = (path) => relative(process.cwd(), path)
  return [
    [`cd ${way(studio)} && npm run dev`, 'Start the Studio on this computer, at http://localhost:3333. Open Preview to edit the website'],
    [`npx cloudlake studio ${way(studio)} --deploy -c ${name}`, 'Publish the Studio to your Cloudflare account'],
    [`cd ${way(folder)} && npm run deploy`, 'Publish the website again after you change its code'],
  ]
}
