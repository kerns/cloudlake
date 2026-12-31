// cloudlake import: moves a Sanity project to a Cloudlake. Sanity is only read,
// never changed. With a file it restores a dataset export instead.
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {home} from './cloudflare.mjs'
import {backup, clientFor, load} from './dataset.mjs'
import {call, connection} from './lakes.mjs'
import {apply, plan, prove, readDataset, readExport} from './move/copy.mjs'
import {readProject} from './move/project.mjs'
import {survey} from './move/survey.mjs'
import {planWebhooks} from './move/webhooks.mjs'
import {Refused, answer, ask, bold, done as good, during, interactive, note, pause, say, secret, sure} from './ui.mjs'

export const options = {
  site: {type: 'string', multiple: true, default: []}, project: {type: 'string'}, dataset: {type: 'string'}, to: {type: 'string'},
  check: {type: 'boolean', default: false}, private: {type: 'boolean', default: false}, replace: {type: 'boolean', default: false},
}
export const help = `Copies the content of a Sanity project: documents, drafts, images and files. Sanity is
only read. Every document and file is compared afterwards.

  npx cloudlake import                                 asks for what it needs
  npx cloudlake import --site ../my-site --check       only looks, copies nothing
  npx cloudlake import --project abc12345 --yes        content only, no questions

  --site <folder>    code of the website or Studio; can be given twice
  --dataset <name>   which dataset to copy (production)
  --to <name>        its name here (the same)
  --private          only people with a key can read the copy

  Run it again for what changed since. Documents edited here stay as they are.
  SANITY_TOKEN is an API token of the Sanity project; "Viewer" is enough.

From a file that "cloudlake export" or "sanity dataset export" made:

  npx cloudlake import backup.tar.gz [dataset]             only adds what is missing
  npx cloudlake import backup.tar.gz [dataset] --replace   overwrites documents with the same ID`

const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1e6))} MB`
const list = (items, show = (item) => item, most = 12) => {
  for (const item of items.slice(0, most)) say(`    ${show(item)}`)
  if (items.length > most) say(`    and ${items.length - most} more`)
}

export async function run({values: given, positionals: [file, dataset]}) {
  if (file) {
    const wrong = ['check', 'private', 'project'].find((name) => given[name]) ?? (given.site.length ? 'site' : undefined)
    if (wrong) throw new Refused(`--${wrong} is for a Sanity project, not for a file.`, {code: 2})
    const names = [...new Set([dataset, given.to, given.dataset].filter(Boolean))]
    if (names.length > 1) throw new Refused(`Into which dataset: ${names.join(' or ')}?`, {code: 2})
    return load(file, names[0], given)
  }
  return move(given)
}

async function move(given) {
  // 1. The code: which project, and whether it is recent enough.
  if (!given.site.length && !given.project && interactive()) {
    const folder = await ask('Folder with the code of your website or Studio', {start: readProject(process.cwd(), {shallow: true}).project ? '.' : '', hint: 'leave empty for content only'})
    if (folder) given.site.push(folder)
  }
  const sites = given.site.map((path) => {
    const folder = resolve(path.replace(/^~(?=\/)/, process.env.HOME ?? '~'))
    if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Refused(`There is no folder ${folder}`, {code: 2})
    return {folder, ...readProject(folder)}
  })
  for (const site of sites) {
    say(`\n${bold(site.folder)}`)
    if (!site.packages) throw new Refused('No package.json here. Give the folder of the website or Studio.', {code: 2})
    if (site.old.length) {
      throw new Refused(`This code is too old to move:\n${site.old.map(({file, name, version, oldest, current}) => `    ${name} ${version} in ${file}; it needs ${oldest} or ${current}`).join('\n')}

Nothing was copied or changed. Update the packages first, and see that the
site works with Sanity as it should. Then run this again.`, {old: site.old})
    }
    good('Its versions are recent enough')
    for (const {name, version, tested} of site.untested) note(`${name} ${version} is a little older than what Cloudlake was tested with (${tested})`)
    for (const {name, why} of site.plugins) note(`${name}: ${why}`)
  }
  const project = given.project ?? sites.find((site) => site.project)?.project ?? (await ask('Sanity project ID (8 letters and digits)', {flag: '--project'}))
  if (!/^[a-z0-9]{8}$/.test(project ?? '')) throw new Refused('Which project? Give --project, the 8 letters and digits from sanity.io/manage.', {code: 2, missing: '--project'})
  const dataset = given.dataset ?? sites.find((site) => site.dataset)?.dataset ?? 'production'

  // 2. What is at Sanity.
  const token = process.env.SANITY_TOKEN?.trim() || (await secret('API token of that Sanity project, "Viewer" is enough. Not saved', {flag: 'SANITY_TOKEN, an API token of the Sanity project, to the environment'}))
  if (!token) throw new Refused('An API token is needed. Make one at sanity.io/manage, under API, with "Viewer" permission.', {code: 2})
  say(`\n${bold(`Sanity project ${project}, dataset ${dataset}`)} (only reading)`)
  const found = await survey({project, dataset, token}).catch((error) => { throw new Refused(error.message) })
  good(`${some(found.documents, 'document')}, ${some(found.drafts, 'draft')} among them, and ${some(found.assets, 'file')} (${megabytes(found.bytes)})`)
  if (found.versions) note(`${some(found.versions, 'document')} in releases will not be copied. Publish or undo the releases first.`)
  if (found.scheduled) note(`${some(found.scheduled, 'scheduled publication')} will not be copied`)
  if (found.large.length) note(`${some(found.large.length, 'image')} over 20 MB that is not a PNG will be shown at full size only`)
  if (found.tooLarge.length) throw new Refused(`Files over 100 MB cannot be uploaded:\n${found.tooLarge.map((name) => `    ${name}`).join('\n')}`)
  if (found.webhooks?.length) good(`${some(found.webhooks.length, 'webhook')}, which will be made here switched off`)
  if (found.webhooks === undefined) note('This token cannot see webhooks and allowed addresses. Look at sanity.io/manage, under API.')
  if (found.people) note(`${some(found.people, 'person has', 'people have')} access. Passwords stay at Sanity: invite them again here.`)
  note('History and comments stay at Sanity')
  const {large, tooLarge, webhooks, ...counts} = found
  if (given.check) return finish({checked: true, found: counts})

  // 3. This server.
  const {url, at, project: own, key} = await connection()
  const to = given.to ?? dataset
  const cloudlake = {url: at, token: key, dataset: to, projectId: own}
  const wanted = given.private || found.private ? 'private' : 'public'
  const existing = (await call('/v1/datasets')).find(({name}) => name === to)
  say(`\n${bold(`${url}, dataset ${to}`)}`)
  if (!existing) await call(`/v1/datasets/${to}`, 'PUT', {aclMode: wanted})
  else if (wanted === 'private' && existing.aclMode !== 'private') {
    await call(`/v1/datasets/${to}`, 'PATCH', {aclMode: 'private'})
    // Until every location knows, somebody could still read without a key.
    await pause(11_000)
  }
  good(wanted === 'private' || existing?.aclMode === 'private' ? 'Private: reading needs a key' : 'Public: everyone can read what is published, as at Sanity')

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
    await during('Fetching from Sanity', async (step) => {
      await backup({url: 'https://api.sanity.io', atSanity: true, projectId: project, dataset, token, say: (what) => step(`Fetching from Sanity: ${what.toLowerCase()}`)}, archive)
      mkdirSync(unpacked)
      execFileSync('tar', ['-xzf', archive, '-C', unpacked])
      renameSync(join(unpacked, readdirSync(unpacked)[0]), folder)
      source = readExport(folder)
      return `Fetched ${some(source.documents.length, 'document')} and ${some(source.files.length, 'file')}`
    })
    const damaged = source.files.filter(({intact}) => !intact)
    if (damaged.length) {
      note(`${some(damaged.length, 'file')} did not arrive as the original:`)
      list(damaged, ({id}) => id)
    }
    const huge = source.documents.filter((doc) => Buffer.byteLength(JSON.stringify(doc)) > 1_900_000)
    if (huge.length) throw new Refused(`Documents over 1.9 MB do not fit:\n${huge.map(({_id}) => `    ${_id}`).join('\n')}`)

    const todo = plan(source, await readDataset(cloudlake), state.seen, new Set(state.writing))
    say(`\nTo do: ${todo.add.length} new, ${todo.update.length} changed, ${todo.remove.length} deleted, ${some(todo.files.length, 'file')}; ${todo.equal} already the same`)
    if (todo.keep.length) {
      note('Left as they are here:')
      list(todo.keep, ({id, why}) => `${id}: ${why}`)
    }
    if (todo.add.length + todo.update.length + todo.remove.length + todo.files.length) {
      if (!(await sure('Copy now?'))) throw new Refused('Nothing was copied.')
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
    say(`\n${bold('Compared with Sanity')}`)
    const documents = source.documents.length - kept.size
    if (result.documents.length) {
      note(`${some(result.documents.length, 'document')} of ${documents} not the same:`)
      list(result.documents)
    } else good(`All ${documents} documents are the same`)
    if (result.files.length) {
      note(`${some(result.files.length, 'file')} of ${source.files.length} not the same:`)
      list(result.files)
    } else good(`All ${source.files.length} files are the same, byte for byte`)
    if (result.dangling.length) {
      note(`${some(result.dangling.length, 'link')} to a document that does not exist (at Sanity neither):`)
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
      say(`  For your coding agent: npx cloudlake connect${at} ${folder}`)
    }
    const failed = result.different?.length
    answer(result, result.checked ? '\nThis was the check. Nothing was copied.' : failed ? '' : '\nDone. Run it again to fetch later changes. Sanity still has everything.')
    if (failed) throw new Refused('Not everything arrived. Run this again.')
  }

  /** The website may still read from Sanity, so they wait until somebody switches them on. */
  async function copyWebhooks() {
    if (!found.webhooks?.length) return
    const path = `/v2025-02-19/hooks/projects/${own}`
    say(`\n${bold('Webhooks')}`)
    const existing = await call(path).catch((error) => (error instanceof Refused ? undefined : Promise.reject(error)))
    if (!existing) return note('Only an admin can make them: npx cloudlake webhooks')
    const {make, unsigned, skip} = planWebhooks(found.webhooks, {dataset, to, existing})
    let made = 0
    for (const hook of make) {
      await call(path, 'POST', hook).then(() => made++, (error) => note(`${hook.name} could not be made: ${error.message}`))
    }
    if (made) good(`Made ${some(made, 'webhook')}, switched off. When the website reads from Cloudlake: npx cloudlake webhooks on <name>`)
    if (unsigned.length) note(`Without a secret, as Sanity did not give one: ${unsigned.join(', ')}. If the website checks signatures, make it again with HOOK_SECRET`)
    for (const {name, why} of skip) note(`${name}: ${why}`)
  }
}
