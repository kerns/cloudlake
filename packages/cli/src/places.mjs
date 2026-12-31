// Where things are: this package, and the source code of Cloudlake when it runs from there.
import {existsSync, realpathSync} from 'node:fs'
import {join, relative, resolve, sep} from 'node:path'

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
