// The folder of a project: a website and its Studio next to each other, with
// one `npm run dev` for both. It belongs to the person from then on.
import {cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {basename, join, relative, resolve} from 'node:path'
import {checkout, inCheckout, root} from './places.mjs'

const empty = (folder) => !existsSync(folder) || readdirSync(folder).every((name) => name === '.git' || name === '.DS_Store')
/** As people type it: ./my-project */
export const shown = (folder) => {
  const way = relative(process.cwd(), folder)
  return !way ? '.' : way.startsWith('..') ? way : `./${way}`
}
/** Where somebody means. Beside the source code of Cloudlake, never in it. */
export const placeOf = (path) => resolve(inCheckout() ? join(checkout, '..') : '.', path)
/** A name for a folder that is not there yet. */
export function freeName(name) {
  for (let n = 1; ; n++) {
    const one = n === 1 ? name : `${name}-${n}`
    if (empty(placeOf(one))) return one
  }
}
export const folderProblem = (path) => (empty(placeOf(path)) ? undefined : 'This folder is not empty. Use another one')

export function makeProject(folder, {title, name}) {
  mkdirSync(folder, {recursive: true})
  const from = join(root, 'project')
  cpSync(join(from, 'dev.mjs'), join(folder, 'dev.mjs'))
  cpSync(join(from, 'gitignore'), join(folder, '.gitignore'))
  writeFileSync(join(folder, 'README.md'), readFileSync(join(from, 'README.md'), 'utf8').replace('TITLE', () => title).replaceAll('PROJECT', () => name))
  writeFileSync(join(folder, 'package.json'), `${JSON.stringify({
    name: basename(folder).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || name, private: true, type: 'module', workspaces: ['website', 'studio'],
    scripts: {dev: 'node dev.mjs', deploy: 'npm run deploy:website && npm run deploy:studio', 'deploy:website': 'npm run deploy --workspace website', 'deploy:studio': `npx cloudlake@latest deploy ./studio -c ${name}`},
  }, null, 2)}\n`)
}
