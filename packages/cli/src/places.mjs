// Where things are: this package, and the source code of Cloudlake when it runs from there.
import {spawnSync} from 'node:child_process'
import {appendFileSync, existsSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {connect} from 'node:net'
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

const addressOf = (studio) => {
  const file = join(studio, '.env')
  return existsSync(file) ? /^SANITY_STUDIO_CLOUDLAKE_URL=(https:\/\/\S+)$/m.exec(readFileSync(file, 'utf8'))?.[1].replace(/\/$/, '') : undefined
}
const projectAt = (folder) => {
  const whole = existsSync(join(folder, 'dev.mjs')) && addressOf(join(folder, 'studio'))
  if (whole) return {folder, address: whole}
  const alone = existsSync(join(folder, 'sanity.config.ts')) && addressOf(folder)
  return alone ? {folder, alone: true, address: alone} : undefined
}
/** What `create` put on this computer: in this folder or around it, and with `inside` also the only one in it. `address` is its Cloudlake. */
export function localProject(from = process.cwd(), {inside: deeper = false} = {}) {
  const around = [from, resolve(from, '..'), resolve(from, '../..')].map(projectAt).filter(Boolean)
  // From inside its Studio, the whole project is meant.
  if (around.length) return around.find(({alone}) => !alone) ?? around[0]
  if (!deeper) return
  let inside = []
  try {
    inside = readdirSync(from, {withFileTypes: true}).filter((one) => one.isDirectory() && !/^\.|^node_modules$/.test(one.name)).map(({name}) => projectAt(join(from, name))).filter(Boolean)
  } catch {
    // A folder nobody may look into has none.
  }
  return inside.length === 1 ? inside[0] : undefined
}
/** Whether something listens at an address on this computer. */
const answersAt = (url) => new Promise((resolve) => {
  const socket = connect({host: 'localhost', port: Number(new URL(url).port)})
  socket.setTimeout(1000, () => socket.destroy())
  socket.on('connect', () => resolve(true)).on('error', () => resolve(false)).on('close', () => resolve(false))
  socket.on('connect', () => socket.destroy())
})
/**
 * What `npm run dev` of this folder runs: {pid, website, studio}. It leaves a note, which a crash can leave behind.
 * So its process has to be there, and its addresses have to answer.
 */
export async function running(folder) {
  try {
    const it = JSON.parse(readFileSync(join(folder, 'node_modules/.cloudlake-dev.json'), 'utf8'))
    process.kill(it.pid, 0)
    const all = await Promise.all([it.website, it.studio].filter(Boolean).map(answersAt))
    return all.every(Boolean) ? it : undefined
  } catch {}
}
