// Only for the Deploy to Cloudflare button: Cloudflare has made what is in
// wrangler.jsonc, and runs this in its own build. Everybody else: npx cloudlake
import {spawnSync} from 'node:child_process'
import {VERSION, prepare} from '../index.mjs'

await prepare()
for (const args of [['d1', 'migrations', 'apply', 'DB', '--remote'], ['deploy', '--var', `CLOUDLAKE_VERSION:${VERSION}`]]) {
  const {status} = spawnSync('npx', ['wrangler', ...args], {stdio: 'inherit', env: {...process.env, WRANGLER_SEND_METRICS: 'false'}})
  if (status !== 0) process.exit(status ?? 1)
}
