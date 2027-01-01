// The demo: a small website with sample content, and a Studio whose schema and
// Preview fit it. Both become folders of the person's own.
import {cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, relative} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createClient} from '@sanity/client'
import {installPackages} from '@kerns/cloudlake-server/install'
import {cloudflare, wrangler} from './cloudflare.mjs'
import {WEBSITE_OF} from './deploy.mjs'
import {answers, attach, inspect, websiteHost, zones} from './domains.mjs'
import {call, connection, forFiles, nameOf, pick, subdomainOf} from './lakes.mjs'
import {allow} from './manage.mjs'
import {examples} from './places.mjs'
import {freeName, makeProject, placeOf, shown} from './project.mjs'
import {make, publish, turnOn} from './studio.mjs'
import {Refused, answer, bold, browse, done, during, interactive, mode, note, sure} from './ui.mjs'

const DATASET = 'production'
/** Where it runs on somebody's own computer: on the first port that is free. */
const LOCAL = 'http://localhost:*'

export const options = {'no-open': {type: 'boolean'}}
export const help = `Adds a demo website to a Cloudlake, with a Studio to edit it. Use it to try the editor, the
live preview, images and CORS, or as the start of your own website.

  npx cloudlake demo
  npx cloudlake demo -c <id>

It creates a folder on this computer with the website and the Studio. It adds sample content to
the dataset "${DATASET}": 10 notes, 6 lakes and 3 pages, with images. It publishes the website and
the Studio to your Cloudflare account, as <id>-website and <id>-studio, and adds their addresses
to the CORS origins. If the Cloudlake has an address under your own domain, they get one too.

  --no-open  Do not open the browser.

To delete the website, run: npx wrangler delete --name <id>-website
"npx cloudlake remove" also deletes it, together with the Cloudlake.`

/** The folder an earlier run made, by whose website is in it; so that one that stopped goes on in the same place. */
function begun(name, path) {
  for (let n = 1, at = placeOf(path); existsSync(at); at = `${placeOf(path)}-${++n}`) {
    const file = join(at, 'website/wrangler.jsonc')
    if (existsSync(file) && readFileSync(file, 'utf8').includes(`"${WEBSITE_OF}": "${name}"`)) return at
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
    // Its own npm would only add warnings when somebody uses another package manager.
    ['npm run build', 'node build.mjs'],
    ['"DATASET": "production"', `"DATASET": "${DATASET}",\n    // Tells Cloudlake whose website this is.\n    "${WEBSITE_OF}": "${of}"`],
  ].reduce(put, text)
}

// Only for Cloudlake's repository, or built again in the folder.
const NOT_COPIED = new Set(['package-lock.json', 'node_modules', '.wrangler', '.dev.vars', 'content', 'seed.mjs', 'licences.mjs'])

function copyWebsite(folder, lake, name, account) {
  const from = join(examples, 'website')
  cpSync(from, folder, {recursive: true, filter: (path) => !NOT_COPIED.has(relative(from, path).split(/[\\/]/)[0])})
  const manifest = join(folder, 'package.json')
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('"cloudlake-example"', '"website"').replace('node licences.mjs', 'node build.mjs').replace(/^ *"seed": .*\n/m, ''))
  const settings = join(folder, 'wrangler.jsonc')
  writeFileSync(settings, settingsFor(readFileSync(settings, 'utf8'), {name, account: account.id, url: lake.url, project: lake.project, of: lake.name}))
}

/** Makes all of it. The Worker comes last, so that a run that stopped can be started again. */
export async function add(lake, {title = lake.name, path = lake.name.replace(/-cloudlake$/, '')} = {}) {
  const {account} = lake
  const name = `${lake.name}-website`
  if ((await cloudflare(`/accounts/${account.id}/workers/scripts`)).some(({id}) => id === name)) {
    throw new Refused(lake.website ? `${lake.name} already has a website at ${lake.website.url}. To publish changes, run "npm run deploy" in its folder.` : `${account.name} already has a Worker ${name} that Cloudlake did not create. Rename or delete it first.`)
  }
  const workersUrl = `https://${name}.${await subdomainOf(account)}.workers.dev`
  // Next to an address of their own, when that is free.
  let host = lake.domains?.[0] && websiteHost(lake.domains[0])
  const domains = host && (await zones(account))
  if (host) {
    const {taken} = await inspect(account, name, host, domains)
    if (taken) {
      note(`${taken}\nThe website will be at ${workersUrl}.`)
      host = undefined
    }
  }
  let url = host ? `https://${host}` : workersUrl
  const to = await connection()
  const {key, project} = to

  const datasets = await call('/v1/datasets')
  if (datasets.find((one) => one.name === DATASET)?.aclMode === 'private') throw new Refused(`The dataset ${DATASET} is private, so visitors of the website could not read it. Make it public in the dashboard first.`)

  const old = begun(lake.name, path)
  const folder = old ?? placeOf(freeName(path))
  if (old) note(`Continuing in ${shown(folder)}`)
  else {
    makeProject(folder, {title, name: lake.name})
    await make({...lake, title}, {all: true, site: url, files: true}, join(folder, 'studio'))
    // Last, because this is how the folder is found again.
    copyWebsite(join(folder, 'website'), lake, name, account)
    done(`Created ${shown(folder)}`)
  }
  await during('Installing the packages, which takes about a minute', async () => {
    const {ok, output} = await installPackages(folder, {stdio: 'pipe'})
    if (!ok) throw new Refused(`npm could not install the packages in ${folder}:\n${output.slice(-1500)}`)
    return 'Installed the packages'
  })
  if (interactive()) await turnOn(lake)

  await during('Adding the sample content', async (step) => {
    const {seed} = await import(pathToFileURL(join(examples, 'website/seed.mjs')))
    const client = createClient({projectId: project, dataset: DATASET, token: key, apiHost: await forFiles(to), useProjectHostname: false, useCdn: false, apiVersion: '2025-02-19'})
    // Documents that are there stay as they are: somebody may have worked on them.
    const made = await seed(client, {said: (what) => step(`Adding the sample content: ${what}`), keep: true}).catch((error) => {
      throw new Refused(`The sample content could not be added: ${error.message}`)
    })
    return `Added ${made.documents} documents and ${made.pictures} images to ${DATASET}`
  })
  await during('Publishing the website', async () => {
    // Its search asks the API from the browser. Nobody signs in there, so it gets no credentials.
    for (const one of new Set([url, workersUrl])) await allow(one, false)
    await allow(LOCAL, false)
    // For drafts in the Preview. The website keeps it as a secret; browsers never get it.
    const {id, key: token} = await call(`/v1/projects/${project}/tokens`, 'POST', {label: 'Demo website, preview', roleName: 'viewer'})
    const dir = mkdtempSync(join(tmpdir(), 'cloudlake-'))
    try {
      writeFileSync(join(dir, 'secrets.json'), JSON.stringify({API_READ_TOKEN: token}), {mode: 0o600})
      // The same for the website on this computer. Git ignores this file.
      writeFileSync(join(folder, 'website/.dev.vars'), `API_READ_TOKEN=${token}\n`, {mode: 0o600})
      await wrangler(['deploy', '-c', join(folder, 'website/wrangler.jsonc'), '--secrets-file', join(dir, 'secrets.json')], {account: account.id, cwd: join(folder, 'website')})
    } catch (error) {
      await call(`/v1/projects/${project}/tokens/${id}`, 'DELETE').catch(() => {})
      throw error
    } finally {
      rmSync(dir, {recursive: true, force: true})
    }
    if (host) {
      await attach(account, name, host, domains).catch((error) => {
        if (!(error instanceof Refused)) throw error
        // Somebody took it in this very minute. The Studio looks for the website there.
        const settings = join(folder, 'studio/.env')
        writeFileSync(settings, readFileSync(settings, 'utf8').replace(url, () => workersUrl))
        url = workersUrl
      })
    }
    return (await answers(url)) ? 'Published the website' : `Published the website. ${url} works in a few minutes`
  })
  // The website is there, whatever happens to the Studio.
  let studio, failed
  try {
    await during('Publishing the Studio', async () => {
      const made = await publish(lake, join(folder, 'studio'))
      studio = made.url
      return `Published the Studio${made.problem ? `\n${made.problem}` : ''}`
    })
  } catch (error) {
    if (!(error instanceof Refused) || error.code === 130) throw error
    failed = {error: error.message, retry: `npx cloudlake deploy ${shown(join(folder, 'studio'))} -c ${lake.name}`}
    note(`${error.message}\nThe website is ready, and the Studio works on this computer. To publish the Studio again, run: ${failed.retry}`)
  }
  return {url, folder, ...(studio && {studio}), ...(failed && {failed})}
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
  answer({...made, dataset: DATASET}, `
${bold('Website')}  ${made.url}${made.studio ? `
${bold('Studio')}   ${made.studio}` : ''}

To work on it, run: cd ${relative(process.cwd(), made.folder) || '.'} && npm run dev`)
}
