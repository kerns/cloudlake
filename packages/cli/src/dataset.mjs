// Backup and restore, in Sanity's standard dataset export format.
import {createReadStream, existsSync} from 'node:fs'
import {createClient} from '@sanity/client'
import {exportDataset} from '@sanity/export'
import {sanityImport} from '@sanity/import'
import {call, connection, forFiles} from './lakes.mjs'
import {inGit} from './places.mjs'
import {Refused, answer, bold, during, note, sure} from './ui.mjs'

export const clientFor = ({url, token, dataset, projectId, atSanity}) =>
  atSanity ? createClient({projectId, dataset, token, useCdn: false, apiVersion: '2025-02-19'}) : createClient({
    projectId: projectId ?? new URL(url).hostname.split('.')[0], dataset, token,
    apiHost: url, useProjectHostname: false, useCdn: false, apiVersion: '2025-02-19',
  })

const progress = (say) => {
  let step
  return (event) => {
    if (event.step !== step) say(event.step)
    step = event.step
  }
}

export async function backup({say = () => {}, ...where}, file, options = {}) {
  const client = clientFor(where)
  // The exporter can skip an unavailable binary and still resolve. Check full
  // Cloudlake backups against asset records, including unreferenced uploads.
  const check = !where.atSanity && !options.raw && !options.types && options.assets !== false && options.drafts !== false
  const expected = check && await client.fetch('count(*[_type in ["sanity.imageAsset", "sanity.fileAsset"]])', {}, {perspective: 'raw'})
  const result = await exportDataset({client, dataset: where.dataset, outputPath: file, onProgress: progress(say), ...options})
  if (check && result.assetCount !== expected) {
    throw new Refused(`The archive may be incomplete. It has ${result.assetCount} images and files, but the dataset has ${expected}. A file may be missing in the storage, or someone edited content during the export. Run the export again with a new file name.`)
  }
  return result
}

export async function restore({say = () => {}, ...where}, file, {replace = false} = {}) {
  const client = clientFor(where)
  // Nothing in a scheduled release can be overwritten. The file says which of them are scheduled again.
  const scheduled = replace ? await client.fetch('*[_type == "system.release" && state == "scheduled"].name', {}, {perspective: 'raw'}) : []
  for (const releaseId of scheduled) await client.releases.unschedule({releaseId})
  // And nothing can be added to one, so the releases come after all documents.
  const act = client.action.bind(client)
  const releases = new Map()
  client.action = async (action, options) => {
    if (action.actionType !== 'sanity.action.release.import') return act(action, options)
    releases.set(action.releaseId, action)
  }
  const existing = replace ? 'replace' : 'ignore'
  const result = await sanityImport(createReadStream(file), {
    client, operation: replace ? 'createOrReplace' : 'createIfNotExists',
    onProgress: progress(say), releasesOperation: existing, variantsOperation: existing,
  })
  for (const release of releases.values()) await act(release)
  return result
}

export const save = {
  help: `Saves the documents, drafts, images and files of a dataset to a file. The file does not
include history, people or settings. It has the same format as "sanity datasets export".

  npx cloudlake export                          Save production to <id>-production-<date>.tar.gz
  npx cloudlake export staging staging.tar.gz   Save staging to this file

  To move to Sanity, import the file into an empty private dataset there:
  npx sanity@latest datasets import <file> --dataset <target>`,
  async run({positionals: [dataset = 'production', file]}) {
    const {at: url, key: token, project: projectId, lake} = await connection()
    await known(dataset)
    file ??= `${lake?.name ?? projectId}-${dataset}-${new Date().toISOString().slice(0, 10)}.tar.gz`
    if (existsSync(file)) throw new Refused(`${file} already exists. Give another name: npx cloudlake export ${dataset} <file>`)
    let result
    await during(`Saving ${dataset}`, async (step) => {
      result = await backup({url, token, projectId, dataset, say: (what) => step(`Saving ${dataset}: ${what.toLowerCase()}`)}, file)
      return `${result.documentCount} documents and ${result.assetCount} files are in ${bold(file)}`
    })
    if (inGit(file)) note(`Git does not ignore ${file}, and it has drafts in it. Move it somewhere else, or add it to .gitignore before you commit.`)
    answer({dataset, file, documents: result.documentCount, files: result.assetCount}, `To import it again, run: npx cloudlake import ${file} ${dataset}`)
  },
}

/** `cloudlake import <file> <dataset>`. */
export async function load(file, dataset = 'production', {replace = false} = {}) {
  if (!existsSync(file)) throw new Refused(`The file ${file} does not exist`, {code: 2})
  const to = await connection()
  const {key: token, project: projectId} = to
  const url = await forFiles(to)
  if (!(await call('/v1/datasets')).some(({name}) => name === dataset)) {
    if (!(await sure(`There is no dataset "${dataset}". Create it as a private dataset?`))) throw new Refused('Nothing was imported.')
    await call(`/v1/datasets/${dataset}`, 'PUT', {aclMode: 'private'})
  }
  if (replace && !(await sure(`Overwrite documents in ${dataset} that have the same ID as a document in the file?`))) throw new Refused('Nothing was imported.')
  let result
  await during(`Importing into ${dataset}`, async (step) => {
    result = await restore({url, token, projectId, dataset, say: (what) => step(`Importing into ${dataset}: ${what.toLowerCase()}`)}, file, {replace})
    return `Imported ${result.numDocs} documents into ${dataset}`
  })
  for (const {message} of result.warnings) note(message)
  answer({dataset, file, documents: result.numDocs, warnings: result.warnings.map(({message}) => message)}, replace ? '' : 'Existing documents were not changed. To overwrite them, use --replace.')
}

async function known(dataset) {
  const all = (await call('/v1/datasets')).map(({name}) => name)
  if (!all.includes(dataset)) throw new Refused(`There is no dataset "${dataset}". The datasets are: ${all.join(', ')}`, {code: 2})
}
