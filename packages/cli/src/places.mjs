// Where things are: this package, and the source code of Cloudlake when it runs from there.
import {spawnSync} from 'node:child_process'
import {appendFileSync, existsSync, readFileSync, realpathSync} from 'node:fs'
import {basename, dirname, join, relative, resolve, sep} from 'node:path'

export const root = resolve(import.meta.dirname, '..')

const above = resolve(root, '../..')
/** The checkout this runs from. Not set in an installed copy. */
export const checkout = resolve(above, 'packages/cli') === root && existsSync(join(above, 'packages/server/package.json')) ? above : undefined
/** The demo website and its Studio. `npm pack` puts a copy into the package. */
export const examples = join(checkout ?? root, 'examples')
/** Whether somebody stands in Cloudlake's own source code, which is nobody's website. */
export const inCheckout = (folder = process.cwd()) => {
  if (!checkout) return false
  const way = relative(checkout, realpathSync(folder))
  return way === '' || !(way === '..' || way.startsWith(`..${sep}`) || resolve(way) === way)
}

/** Whether Git would commit this file, or has it already. Never where there is no Git. */
export const inGit = (file) => spawnSync('git', ['check-ignore', '-q', basename(file)], {cwd: dirname(resolve(file))}).status === 1
/** Has Git leave a file alone that it would commit. Says whether that took a new line in .gitignore. */
export function ignore(file) {
  if (!inGit(file)) return false
  const list = join(dirname(resolve(file)), '.gitignore')
  const text = existsSync(list) ? readFileSync(list, 'utf8') : ''
  if (text.split(/\r?\n/).includes(basename(file))) return false
  appendFileSync(list, `${text && !text.endsWith('\n') ? '\n' : ''}${basename(file)}\n`)
  return true
}
