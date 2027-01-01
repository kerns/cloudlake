import {readFileSync} from 'node:fs'
import {checkout} from './places.mjs'

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

/** -1, 0 or 1. A copy without a version is older than all that have one. */
export function compare(a = '0.0.0', b = '0.0.0') {
  const [x, y] = [a, b].map((one) => one.split(/[.-]/).slice(0, 3).map(Number))
  const at = x.findIndex((n, i) => n !== y[i])
  return at < 0 ? 0 : x[at] < y[at] ? -1 : 1
}

/** The version on npm when it is newer than this one. npx keeps what it once downloaded and does not look again. */
export async function newer(get = fetch) {
  if (checkout || process.env.CI || process.env.NO_UPDATE_NOTIFIER) return
  const found = await get('https://registry.npmjs.org/cloudlake/latest', {signal: AbortSignal.timeout(2000)}).then((answer) => (answer.ok ? answer.json() : undefined)).catch(() => undefined)
  return found && compare(VERSION, found.version) < 0 ? found.version : undefined
}
