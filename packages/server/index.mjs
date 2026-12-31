// What `cloudlake` (packages/cli) needs to know to put this server online:
// where its files are, which version they are, and that they are complete.
import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

/** wrangler.jsonc, migrations/, public/ and connect/ are in here. */
export const folder = import.meta.dirname
export const VERSION = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version

/** In a checkout the dashboard is built when it is older than its source; the npm package brings it along. */
export async function prepare() {
  if (existsSync(join(folder, 'dashboard/src'))) await (await import('./scripts/build-dashboard.mjs')).buildDashboard()
}
