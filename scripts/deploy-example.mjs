// Puts the example website online, next to a Cloudlake:
//   npm run example -- cloudlake-demo [--name my-website] [--sample]
// --sample adds the sample content (documents "sample-…"). The site gets a
// viewer's token, so that it can show drafts in the Studio's Preview.
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {cloudflare, wrangler} from '../packages/cli/src/cloudflare.mjs'
import {call, connection, giveBack, subdomainOf} from '../packages/cli/src/lakes.mjs'
import {installPackages} from '@cloudlake/server/install'

const {values: given, positionals: [wanted]} = parseArgs({allowPositionals: true, options: {name: {type: 'string'}, sample: {type: 'boolean'}}})
if (wanted) process.env.CLOUDLAKE = wanted
try {
  const {url, project, key, lake} = await connection()
  const cwd = join(import.meta.dirname, '../examples/website')
  const name = given.name ?? `${lake.name}-example`
  const account = lake.account.id
  // Ours has the project's ID in its settings; anything else stays as it is.
  const there = await cloudflare(`/accounts/${account}/workers/scripts/${name}/settings`).catch(() => undefined)
  if (there && !there.bindings?.some((one) => one.name === 'PROJECT_ID' && one.text === project)) throw new Error(`There is already another Worker called ${name}. Choose a different --name.`)
  if (!(await installPackages(cwd)).ok) throw new Error('npm ci failed in examples/website/')
  if (given.sample && spawnSync(process.execPath, ['seed.mjs'], {cwd, stdio: 'inherit', env: {...process.env, API_TOKEN: key, API_URL: url, PROJECT_ID: project}}).status !== 0) throw new Error('The sample content could not be added.')
  await wrangler(['deploy', '--name', name, '-c', 'wrangler.jsonc', '--var', `API_URL:${url}`, '--var', `PROJECT_ID:${project}`], {cwd, account})
  if (!there) {
    const token = await call(`/v1/projects/${project}/tokens`, 'POST', {label: 'Example website, preview', roleName: 'viewer'})
    await wrangler(['secret', 'put', 'API_READ_TOKEN', '--name', name], {input: token.key, account, cwd})
  }
  console.log(`The example website: https://${name}.${await subdomainOf(lake.account)}.workers.dev`)
} finally {
  await giveBack()
}
