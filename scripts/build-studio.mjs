// Builds the demo Studio for one address: node scripts/build-studio.mjs [address] [outDir]
// Without an address, for the local server of `npm run dev`.
import {spawnSync} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {ownPage} from '../packages/cli/src/studio-page.mjs'

const LOCAL = 'https://cloudlake-demo.localhost:8443'
const [url = LOCAL, out = 'dist'] = process.argv.slice(2)
// The website the Studio's Preview shows; without one there is no Preview.
const site = process.env.SANITY_STUDIO_PREVIEW_URL ?? (url === LOCAL ? 'https://example.localhost:8443' : '')
const studio = fileURLToPath(new URL('../examples/studio', import.meta.url))
const {status} = spawnSync('node_modules/.bin/sanity', ['build', out, '--yes'], {
  cwd: studio, stdio: 'inherit',
  env: {...process.env, SANITY_STUDIO_CLOUDLAKE_URL: url, SANITY_STUDIO_PREVIEW_URL: site, SANITY_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', CI: '1'},
})
if (status !== 0) process.exit(status ?? 1)
ownPage(studio, resolve(studio, out), url, site)
