// cloudlake dev: the website and the Studio on this computer. The same as `npm run dev` in the project's folder.
import {spawn} from 'node:child_process'
import {existsSync, statSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {localProject, root, running} from './places.mjs'
import {Refused, say} from './ui.mjs'

export const options = {verbose: {type: 'boolean', default: false}}
export const help = `Starts the website and the Studio on this computer, to work on their code. They run
until you stop them. The ones online are not affected.

  npx cloudlake dev             Start the project in this folder
  npx cloudlake dev <folder>    Start the project in another folder

  --verbose   Show everything the two programs say.`

export async function run({values: given, positionals: [path]}) {
  const from = resolve(path ?? '.')
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new Refused(`The folder ${from} does not exist`, {code: 2})
  const it = localProject(from, {inside: true})
  if (!it) throw new Refused(`There is no project in ${from}. Go to the folder that "npx cloudlake create" made, or give it: npx cloudlake dev <folder>`, {code: 2})
  const up = await running(it.folder)
  if (up) return say(`It is running already:\n${[up.website, up.studio].filter(Boolean).map((url) => `  ${url}`).join('\n')}`)
  if (!existsSync(join(it.folder, 'node_modules'))) throw new Refused(`Its packages are not installed. In ${it.folder}, run: npm install`, {code: 2})
  const code = await new Promise((resolve) => spawn(process.execPath, [...(it.alone ? [join(root, 'project/dev.mjs'), it.folder] : [join(it.folder, 'dev.mjs')]), ...(given.verbose ? ['--verbose'] : [])], {cwd: it.folder, stdio: 'inherit'}).on('exit', resolve))
  // It has said itself what went wrong.
  if (code) process.exitCode = code
}
