// cloudlake connect: everything a website or Studio needs to use a Cloudlake,
// short of editing somebody's code. That is for them, or their coding agent,
// where they can read the changes before they keep them.
import {spawnSync} from 'node:child_process'
import {copyFileSync, existsSync, readFileSync, statSync} from 'node:fs'
import {basename, join, relative, resolve} from 'node:path'
import {folder as server} from '@kerns/cloudlake-server'
import {agentPrompt} from '@kerns/cloudlake-server/connect/prompt.mjs'
import {call, connection} from './lakes.mjs'
import {allow, setting} from './manage.mjs'
import {readProject} from './move/project.mjs'
import {Refused, answer, bold, clip, dim, done, interactive, mode, note, say, sure} from './ui.mjs'

export const options = {dataset: {type: 'string'}, write: {type: 'boolean'}, check: {type: 'boolean'}, origin: {type: 'string', multiple: true, default: []}}
export const help = `Connects an existing website or Studio. It adds the address of your Cloudlake to the
settings of the project. Then it gives you a prompt that tells your coding agent what to
change in the code.

  npx cloudlake connect              Connect the project in this folder
  npx cloudlake connect ../my-site   Connect the project in another folder

  --write              Add cloudlake.mjs and the settings without asking.
  --check              Only check the project. Write nothing.
  --dataset <name>     The dataset to use. The default is production.
  --origin <address>   Allow people to sign in to a Studio at this address. You can use it twice.`

/** Whether Git would leave this file alone. True without Git: then there is nothing to commit. */
const ignored = (folder, file) => spawnSync('git', ['check-ignore', '-q', file], {cwd: folder}).status !== 1

export async function run({values: given, positionals: [at]}) {
  const path = at ?? '.'
  const {url, project, lake} = await connection()
  const datasets = await call('/v1/datasets')
  const dataset = datasets.find(({name}) => name === (given.dataset ?? 'production')) ?? datasets[0]
  if (!dataset || (given.dataset && dataset.name !== given.dataset)) throw new Refused(`There is no dataset "${given.dataset ?? 'production'}". The datasets are: ${datasets.map(({name}) => name).join(', ')}`)
  for (const origin of given.origin) done((await allow(new URL(origin).origin)) ? `${origin} may sign people in` : `${origin} was allowed already`)
  if (given.origin.length && !at) return answer({origins: given.origin}, '')

  const folder = resolve(path)
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Refused(`The folder ${folder} does not exist`, {code: 2})
  // In the code, the project ID is what the address begins with.
  const about = {url, project: new URL(url).hostname.split('.')[0], dataset: dataset.name, private: dataset.aclMode === 'private'}
  const found = existsSync(join(folder, 'package.json')) ? readProject(folder) : undefined
  if (!found?.uses) {
    // Nothing here to change, but what to change is useful all the same.
    if (path !== '.') throw new Refused(`${folder} does not use Sanity's packages. Give the folder of the website or Studio.`)
    return finish(agentPrompt(about), about, `This folder has no code that uses Sanity packages. This prompt works for a project that does:`)
  }
  say(`\n${bold(basename(folder))}  ${dim([found.next && 'Next.js', found.studio && `Studio in ${found.studio}`, found.project && `Sanity project ${found.project}`].filter(Boolean).join(', '))}`)
  if (found.old.length) throw new Refused(`This code uses packages that are too old:\n${found.old.map(({file, name, version, oldest, current}) => `  ${name} ${version} in ${file}. Use ${oldest} or ${current}`).join('\n')}\nUpdate them first and check that the project still works with Sanity.`, {old: found.old})
  for (const {name, version, tested} of found.untested) note(`${name} ${version} is a little older than what Cloudlake was tested with (${tested})`)
  for (const {name, why} of found.plugins) note(`${name}: ${why}`)
  const places = found.changes.map(({file, line, what}) => `${file}:${line}  ${what}`)
  if (places.length) say(`${places.length} ${places.length === 1 ? 'place' : 'places'} to change`)

  // A Studio in a folder of its own takes its settings from there.
  const alone = found.studio && !found.next
  const name = found.next ? 'NEXT_PUBLIC_CLOUDLAKE_URL' : alone ? 'SANITY_STUDIO_CLOUDLAKE_URL' : 'CLOUDLAKE_URL'
  const connector = join(folder, 'cloudlake.mjs')
  const wrote = []
  if (!given.check && (given.write || (interactive() && (await sure(`Add cloudlake.mjs and ${name} to this folder? This does not change your code`))))) {
    if (!existsSync(connector)) {
      copyFileSync(join(server, 'connect/cloudlake.mjs'), connector)
      wrote.push('cloudlake.mjs')
    }
    const file = join(folder, '.env.local')
    // A token of another Cloudlake is of no use here.
    const same = existsSync(file) && readFileSync(file, 'utf8').split('\n').includes(`${name}=${url}`)
    setting(file, name, url)
    wrote.push(`${name} in .env.local`)
    if (about.private) {
      if (!ignored(folder, '.env.local')) note('No API token was added, because Git does not ignore .env.local. Add it to .gitignore and run this command again.')
      else if (!same || !/^CLOUDLAKE_READ_TOKEN=./m.test(readFileSync(file, 'utf8'))) {
        const {key} = await call(`/v1/projects/${project}/tokens`, 'POST', {label: `${basename(folder)}, reading`, roleName: 'viewer'})
        setting(file, 'CLOUDLAKE_READ_TOKEN', key)
        wrote.push('CLOUDLAKE_READ_TOKEN in .env.local, a new API token with the role viewer')
      }
    }
    // Where these run on somebody's own computer.
    if (found.studio) await allow(found.next ? 'http://localhost:3000' : 'http://localhost:3333')
    for (const one of wrote) done(`Added ${one}`)
  }
  await finish(agentPrompt({...about, places}), {...about, folder: relative(process.cwd(), folder) || '.', places, wrote}, `\n${bold('For your coding agent')}`)

  async function finish(prompt, all, title) {
    if (mode.json) return answer({...all, name: lake?.name, prompt})
    const copied = interactive() && (await clip(prompt))
    if (copied) {
      done('Copied the prompt to your clipboard. Paste it into your coding agent in that folder.')
      say(dim(`  To read it here, run: npx cloudlake connect${path === '.' ? '' : ` ${path}`} --check | cat`))
    } else say(`${title}\n\n${prompt}`)
  }
}
