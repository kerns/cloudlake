// cloudlake import: copies the content of a project at Sanity, which is only read, or of an export file.
// What people read here names no other service (DECISIONS 106); docs/moving.md says what it works with.
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {home} from './cloudflare.mjs'
import {backup, clientFor, load} from './dataset.mjs'
import {call, connection, forFiles} from './lakes.mjs'
import {apply, plan, prove, readDataset, readExport} from './move/copy.mjs'
import {readProject} from './move/project.mjs'
import {survey} from './move/survey.mjs'
import {planWebhooks} from './move/webhooks.mjs'
import {Refused, answer, ask, bold, choose, done as good, during, interactive, note, pause, say, secret, sure} from './ui.mjs'

export const options = {
  site: {type: 'string', multiple: true, default: []}, project: {type: 'string'}, dataset: {type: 'string'}, to: {type: 'string'},
  check: {type: 'boolean', default: false}, private: {type: 'boolean', default: false}, replace: {type: 'boolean', default: false},
}
export const help = `Imports documents, drafts, images and files from a project or from a file. It changes
nothing in that project. After copying, it compares every document and file.

  npx cloudlake import                              Ask for everything it needs
  npx cloudlake import --site ../my-site --check    Check the project without copying
  npx cloudlake import --project abc12345 --yes     Copy the content without asking

  --site <folder>    The code of your website or Studio. You can use it twice.
  --project <id>     The ID of the project to copy.
  --dataset <name>   The dataset to copy. The default is production.
  --to <name>        The dataset in Cloudlake. The default is the same name.
  --private          Require an API token or a sign-in to read the copy.

  Set IMPORT_TOKEN to an API token of that project with the role Viewer.
  Run the command again to copy later changes. It does not overwrite documents that were
  edited in Cloudlake.

To import a backup or another dataset export:

  npx cloudlake import backup.tar.gz [dataset]             Add documents that are missing
  npx cloudlake import backup.tar.gz [dataset] --replace   Also overwrite documents with the same ID

  What can be imported: https://github.com/kerns/cloudlake/blob/main/docs/moving.md`

const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1e6))} MB`
const list = (items, show = (item) => item, most = 12) => {
  for (const item of items.slice(0, most)) say(`    ${show(item)}`)
  if (items.length > most) say(`    and ${items.length - most} more`)
}

export async function run({values: given, positionals: [file, dataset]}) {
  if (file) {
    const wrong = ['check', 'private', 'project'].find((name) => given[name]) ?? (given.site.length ? 'site' : undefined)
    if (wrong) throw new Refused(`--${wrong} does not work with a file.`, {code: 2})
    const names = [...new Set([dataset, given.to, given.dataset].filter(Boolean))]
    if (names.length > 1) throw new Refused(`You gave several datasets: ${names.join(' and ')}. Use only one.`, {code: 2})
    return load(file, names[0], given)
  }
  const asked = interactive() && !given.site.length && !given.project && !given.check && !given.private
  if (asked && (await choose('What do you want to import?', [['file', 'A backup', 'or another dataset export'], ['project', 'Another project', 'through its API']])) === 'file') {
    const plain = (text) => text.trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\\ /g, ' ').replace(/^~(?=\/)/, process.env.HOME ?? '~')
    const path = plain(await ask('Which file? You can drag it here', {check: (text) => (existsSync(plain(text)) ? undefined : 'There is no such file')}))
    const into = given.to ?? given.dataset ?? (await ask('Which dataset should it go into?', {start: 'production'}))
    return load(path, into, given)
  }
  return move(given)
}

async function move(given) {
  // 1. The code: which project, and whether it is recent enough.
  if (!given.site.length && !given.project && interactive()) {
    const folder = await ask('Folder with the code of your website or Studio', {start: readProject(process.cwd(), {shallow: true}).project ? '.' : '', hint: 'leave empty to copy only content'})
    if (folder) given.site.push(folder)
  }
  const sites = given.site.map((path) => {
    const folder = resolve(path.replace(/^~(?=\/)/, process.env.HOME ?? '~'))
    if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Refused(`The folder ${folder} does not exist`, {code: 2})
    return {folder, ...readProject(folder)}
  })
  for (const site of sites) {
    say(`\n${bold(site.folder)}`)
    if (!site.packages) throw new Refused('This folder has no package.json. Use the folder of your website or Studio.', {code: 2})
    if (site.old.length) {
      throw new Refused(`This code uses packages that are too old:\n${site.old.map(({file, name, version, oldest, current}) => `    ${name} ${version} in ${file}. Use ${oldest} or ${current}`).join('\n')}

Nothing was copied. Update the packages first and check that the site still works.
Then run this command again.`, {old: site.old})
    }
    good('Its package versions are supported')
    for (const {name, version, tested} of site.untested) note(`${name} ${version} is older than ${tested}, the version that Cloudlake is tested with`)
    for (const {name, why} of site.plugins) note(`${name}: ${why}`)
  }
  const project = given.project ?? sites.find((site) => site.project)?.project ?? (await ask('ID of the project to copy (8 letters and digits)', {flag: '--project'}))
  if (!/^[a-z0-9]{8}$/.test(project ?? '')) throw new Refused('Add --project with the ID of the project to copy. It has 8 letters and digits. You find it in the settings of that project.', {code: 2, missing: '--project'})
  const dataset = given.dataset ?? sites.find((site) => site.dataset)?.dataset ?? 'production'

  // 2. What is there.
  const token = process.env.IMPORT_TOKEN?.trim() || (await secret('API token of that project, with the role Viewer (it is not saved)', {flag: 'IMPORT_TOKEN, an API token of the project to copy, to the environment'}))
  if (!token) throw new Refused('Enter an API token. You create one in the settings of that project, with the role Viewer.', {code: 2})
  say(`\n${bold(`Project ${project}, dataset ${dataset}`)}`)
  const found = await survey({project, dataset, token}).catch((error) => { throw new Refused(error.message) })
  good(`${some(found.documents, 'document')}, including ${some(found.drafts, 'draft')}, and ${some(found.assets, 'file')} (${megabytes(found.bytes)})`)
  if (found.versions) note(`${some(found.versions, 'document')} in releases will not be copied. To copy them, publish the releases first.`)
  if (found.scheduled) note(`${some(found.scheduled, 'scheduled publication')} will not be copied`)
  if (found.large.length) note(`${some(found.large.length, 'image')} over 20 MB cannot be resized`)
  if (found.tooLarge.length) throw new Refused(`Files over 100 MB cannot be copied:\n${found.tooLarge.map((name) => `    ${name}`).join('\n')}`)
  if (found.webhooks?.length) good(`${some(found.webhooks.length, 'webhook')}`)
  if (found.webhooks === undefined) note('This API token cannot read webhooks and CORS origins. Check them in the settings of that project.')
  if (found.people) note(`${some(found.people, 'person has', 'people have')} access to that project. Invite them again in Cloudlake.`)
  note('History and comments will not be copied')
  const {large, tooLarge, webhooks, ...counts} = found
  if (given.check) return finish({checked: true, found: counts})

  // 3. This server.
  const our = await connection()
  const {url, project: own, key} = our
  const to = given.to ?? dataset
  const cloudlake = {url: await forFiles(our), token: key, dataset: to, projectId: own}
  const wanted = given.private || found.private ? 'private' : 'public'
  const existing = (await call('/v1/datasets')).find(({name}) => name === to)
  say(`\n${bold(`${url}, dataset ${to}`)}`)
  if (!existing) await call(`/v1/datasets/${to}`, 'PUT', {aclMode: wanted})
  else if (wanted === 'private' && existing.aclMode !== 'private') {
    await call(`/v1/datasets/${to}`, 'PATCH', {aclMode: 'private'})
    // Until every location knows, somebody could still read without a key.
    await pause(11_000)
  }
  good(wanted === 'private' || existing?.aclMode === 'private' ? 'Private. Reading it needs an API token or a sign-in' : 'Public. Anyone can read published documents')

  // 4. Fetch, compare, copy.
  const place = home('imports', `${project}-${dataset}`)
  const [folder, stateFile, archive, unpacked] = [join(place, 'content'), join(place, `state-${own}-${to}.json`), join(place, 'export.tar.gz'), join(place, 'unpacking')]
  mkdirSync(place, {recursive: true, mode: 0o700})
  const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {seen: {}, writing: []}
  const save = () => writeFileSync(stateFile, JSON.stringify(state), {mode: 0o600})
  // The fetched copy can be large, and holds drafts.
  const clean = () => [archive, folder, unpacked].forEach((path) => rmSync(path, {recursive: true, force: true}))
  clean()
  try {
    let source
    await during('Fetching the content', async (step) => {
      await backup({url: 'https://api.sanity.io', atSanity: true, projectId: project, dataset, token, say: (what) => step(`Fetching the content: ${what.toLowerCase()}`)}, archive)
      mkdirSync(unpacked)
      execFileSync('tar', ['-xzf', archive, '-C', unpacked])
      renameSync(join(unpacked, readdirSync(unpacked)[0]), folder)
      source = readExport(folder)
      return `Fetched ${some(source.documents.length, 'document')} and ${some(source.files.length, 'file')}`
    })
    const damaged = source.files.filter(({intact}) => !intact)
    if (damaged.length) {
      note(`${some(damaged.length, 'file')} did not arrive unchanged:`)
      list(damaged, ({id}) => id)
    }
    const huge = source.documents.filter((doc) => Buffer.byteLength(JSON.stringify(doc)) > 1_900_000)
    if (huge.length) throw new Refused(`Documents over 1.9 MB cannot be copied:\n${huge.map(({_id}) => `    ${_id}`).join('\n')}`)

    const todo = plan(source, await readDataset(cloudlake), state.seen, new Set(state.writing))
    say(`\nTo copy: ${some(todo.add.length, 'new document')}, ${todo.update.length} changed, ${todo.remove.length} deleted, ${some(todo.files.length, 'file')}. Already the same: ${todo.equal}`)
    if (todo.keep.length) {
      note('These documents will not be changed:')
      list(todo.keep, ({id, why}) => `${id}: ${why}`)
    }
    if (todo.add.length + todo.update.length + todo.remove.length + todo.files.length) {
      if (!(await sure('Start copying?'))) throw new Refused('Nothing was copied.')
      state.writing = [...new Set([...state.writing, ...todo.add, ...todo.update].map((one) => one._id ?? one))]
      save()
      const began = Date.now()
      let warnings
      await during('Copying', async () => {
        warnings = await apply(todo, {folder, assets: source.assets, client: clientFor(cloudlake)})
        return `Copied in ${Math.round((Date.now() - began) / 1000)} seconds`
      })
      warnings.forEach(note)
    }

    // 5. The proof, and what the next run has to know.
    const here = await readDataset(cloudlake)
    const kept = new Set(todo.keep.map(({id}) => id))
    const result = prove({documents: source.documents.filter(({_id}) => !kept.has(_id)), files: source.files}, here)
    const revisions = new Map(here.map(({_id, _rev}) => [_id, _rev]))
    const there = new Map(source.documents.map(({_id, _rev}) => [_id, _rev]))
    for (const [id, rev] of there) if (!kept.has(id) && revisions.has(id)) state.seen[id] = {there: rev, here: revisions.get(id)}
    for (const id of Object.keys(state.seen)) if (!there.has(id) && !kept.has(id)) delete state.seen[id]
    state.writing = result.documents.map((one) => one.split(' ')[1])
    save()
    say(`\n${bold('Compared with the original')}`)
    const documents = source.documents.length - kept.size
    if (result.documents.length) {
      note(`${some(result.documents.length, 'document')} of ${documents} ${result.documents.length === 1 ? 'is' : 'are'} different:`)
      list(result.documents)
    } else good(`All ${documents} documents match`)
    if (result.files.length) {
      note(`${some(result.files.length, 'file')} of ${source.files.length} ${result.files.length === 1 ? 'is' : 'are'} different:`)
      list(result.files)
    } else good(`All ${source.files.length} files match byte for byte`)
    if (result.dangling.length) {
      note(`${some(result.dangling.length, 'link')} to a document that does not exist in the original either:`)
      list(result.dangling)
    }
    await copyWebhooks()
    finish({url, dataset: to, documents, files: source.files.length, different: [...result.documents, ...result.files], kept: todo.keep, dangling: result.dangling})
  } finally {
    clean()
  }

  /** What to change in the code, and the end. */
  function finish(result) {
    const at = process.env.CLOUDLAKE ? ` -c ${process.env.CLOUDLAKE}` : ''
    for (const {folder, changes} of sites) {
      if (!changes.length) continue
      say(`\n${bold(`To change in ${folder}`)}`)
      list(changes, ({file, line, what}) => `${file}:${line}  ${what}`, 40)
      say(`  To get a prompt for your coding agent, run: npx cloudlake connect${at} ${folder}`)
    }
    const failed = result.different?.length
    answer(result, result.checked ? '\nThe check is finished. Nothing was copied.' : failed ? '' : '\nCopied the content. To copy later changes, run this command again. The original was not changed.')
    if (failed) throw new Refused('Some content did not arrive. Run this command again.')
  }

  /** The website may still read from the other project, so they wait until somebody switches them on. */
  async function copyWebhooks() {
    if (!found.webhooks?.length) return
    const path = `/v2025-02-19/hooks/projects/${own}`
    say(`\n${bold('Webhooks')}`)
    const existing = await call(path).catch((error) => (error instanceof Refused ? undefined : Promise.reject(error)))
    if (!existing) return note('Only an admin can create webhooks. To manage them, run: npx cloudlake webhooks')
    const {make, unsigned, skip} = planWebhooks(found.webhooks, {dataset, to, existing})
    let made = 0
    for (const hook of make) {
      await call(path, 'POST', hook).then(() => made++, (error) => note(`${hook.name} could not be created: ${error.message}`))
    }
    if (made) good(`Created ${some(made, 'webhook')}, turned off. When your website uses Cloudlake, run: npx cloudlake webhooks on <name>`)
    if (unsigned.length) note(`The project did not give a secret for ${unsigned.join(', ')}. If your website checks signatures, create the webhook again with HOOK_SECRET`)
    for (const {name, why} of skip) note(`${name}: ${why}`)
  }
}
