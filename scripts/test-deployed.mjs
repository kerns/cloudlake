// Runs the API and browser tests against a Cloudlake that is online.
// They make their own datasets, documents and people, and remove them again.
//   npm run test:deployed -- cloudlake-demo [api|browser [more arguments for the test runner]]
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {pick, subdomainOf} from '../packages/cli/src/lakes.mjs'

const root = join(import.meta.dirname, '..')
const [wanted, which, ...rest] = process.argv.slice(2)
const lake = await pick(wanted)
const site = process.env.SITE_URL ?? `https://${lake.name}-example.${await subdomainOf(lake.account)}.workers.dev`
const env = {...process.env, API_URL: lake.workersUrl, ...(lake.url !== lake.workersUrl && {OWN_URL: lake.url}), STUDIO_URL: lake.studio?.url, PROJECT_ID: lake.project, SITE_URL: site}
const run = (tool, args) => spawnSync(join(root, 'node_modules/.bin', tool), [...args, ...rest], {cwd: root, stdio: 'inherit', env}).status ?? 1
let failed = 0
if (which !== 'browser') failed ||= run('vitest', ['run'])
if (which !== 'api') failed = run('playwright', ['test']) || failed
process.exit(failed)
