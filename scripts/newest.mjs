// Does Cloudlake still work with what Sanity published last?
//   node scripts/newest.mjs             tries the newest versions, then puts everything back
//   node scripts/newest.mjs --keep      leaves them in place: the start of an upgrade
//   node scripts/newest.mjs --tag next  Studio's coming version, or maintenance-v6 for an older one
// Every Monday GitHub runs the first (.github/workflows/newest.yml).
import {execFileSync, spawnSync} from 'node:child_process'
import {appendFileSync, existsSync, readFileSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {installPackages} from '@cloudlake/server/install'

const {keep, tag} = parseArgs({options: {keep: {type: 'boolean', default: false}, tag: {type: 'string', default: 'latest'}}}).values
const root = fileURLToPath(new URL('..', import.meta.url))
const FOLDERS = {
  '.': ['@sanity/webhook'],
  'packages/cli': ['@sanity/client', '@sanity/export', '@sanity/import'],
  'examples/studio': ['sanity', '@sanity/vision', '@sanity/client', 'sanity-plugin-media'],
  'examples/website': ['@sanity/client', '@sanity/image-url', '@sanity/preview-url-secret', '@sanity/visual-editing'],
}
const STUDIO = ['sanity', '@sanity/vision']
// The command line is a workspace: what it uses is locked in the root.
const lock = (folder) => join(folder === 'packages/cli' ? '.' : folder, 'package-lock.json')
const files = [...new Set(Object.keys(FOLDERS).flatMap((folder) => [join(folder, 'package.json'), lock(folder)]))]
const run = (command, args, {cwd = root, env} = {}) => spawnSync(command, args, {cwd, stdio: 'inherit', env: {...process.env, ...env}}).status === 0
const text = (command, args) => execFileSync(command, args, {cwd: root, encoding: 'utf8'}).trim()

/** The names of the browser tests that failed. They say what an editor can no longer do. */
const broken = ({suites = [], specs = []}) => [...specs.filter(({ok}) => !ok).map(({title}) => title), ...suites.flatMap(broken)]

const newest = {}
for (const name of new Set(Object.values(FOLDERS).flat())) newest[name] = text('npm', ['view', `${name}@${STUDIO.includes(name) ? tag : 'latest'}`, 'version'])
const changes = Object.entries(FOLDERS).map(([folder, names]) => {
  const {packages} = JSON.parse(readFileSync(join(root, lock(folder)), 'utf8'))
  return {folder, news: names.map((name) => ({name, from: packages[`node_modules/${name}`].version, to: newest[name]})).filter(({from, to}) => from !== to)}
}).filter(({news}) => news.length)

const pinned = /'(v[\d.]+)'/.exec(readFileSync(join(root, 'scripts/check.mjs'), 'utf8').match(/^const SUITE = .+$/m)[0])[1]
// The public list of tags: no account, no key.
const suite = text('git', ['ls-remote', '--tags', '--refs', '--sort=-v:refname', 'https://github.com/sanity-io/groq-test-suite.git', 'v*']).split('\n')[0].split('refs/tags/')[1]

const report = []
const say = (line) => {
  report.push(line)
  console.log(line)
}
for (const line of new Set(changes.flatMap(({news}) => news.map(({name, from, to}) => `- ${name} ${from} → ${to}`)))) say(line)
if (suite !== pinned) say(`- GROQ test suite ${pinned} → ${suite}`)
if (!report.length) say('Nothing new since the versions this repository is tested with.')

const failed = []
if (changes.length) {
  // Putting back must not take somebody's own changes along.
  if (!keep && text('git', ['status', '--porcelain', '--', ...files])) throw new Error('package.json or package-lock.json has changes. Commit them first.')
  rmSync(join(root, 'examples/studio/dist'), {recursive: true, force: true})
  try {
    let installed = true
    for (const {folder, news} of changes) {
      const args = ['install', '--save-exact', '--no-audit', '--no-fund', ...news.map(({name, to}) => `${name}@${to}`)]
      const cwd = join(root, folder)
      // Our plugins name the versions they are made for, and a preview or an older Studio is none of them.
      if (tag !== 'latest') args.push('--force')
      if (run('npm', args, {cwd})) continue
      // A new major version, most likely. Whether it works all the same is worth knowing.
      failed.push(`npm refuses the new versions in ${folder}: our plugins or another package do not allow them`)
      installed = run('npm', [...args, '--force'], {cwd}) && installed
    }
    // Nothing new for Studio itself, and a computer that never had it.
    installed &&= installPackages(join(root, 'examples/studio')).ok
    if (!installed) failed.push('the packages do not install')
    else {
      let tasks = 'on'
      if (!run('node', ['scripts/build-studio.mjs'])) {
        // Our change to Studio's own code for Tasks stops the build when that code
        // looks different. That must not hide what else works or does not.
        tasks = 'off'
        failed.push(run('node', ['scripts/build-studio.mjs'], {env: {SANITY_STUDIO_TASKS: tasks}})
          ? 'the Studio builds only without Tasks (packages/studio-plugin/vite.js)'
          : 'the Studio does not build')
      }
      const results = join(root, 'test-results/browser.json')
      rmSync(results, {force: true})
      for (const check of ['types', 'unit', 'api', 'browser']) {
        if (run('npm', ['test', '--', check], {env: {SANITY_STUDIO_TASKS: tasks, RETRIES: '1'}})) continue
        failed.push(`npm test -- ${check}`)
        if (check === 'browser' && existsSync(results)) failed.push(...broken(JSON.parse(readFileSync(results, 'utf8'))).map((title) => `  ${title}`))
      }
    }
  } finally {
    if (!keep) {
      run('git', ['checkout', '--', ...files])
      rmSync(join(root, 'examples/studio/dist'), {recursive: true, force: true})
    }
  }
}
if (suite !== pinned && !run('npm', ['test', '--', 'groq'], {env: {GROQ_SUITE: suite}})) failed.push(`GROQ test suite ${suite}`)

if (failed.length) {
  say(`\nDoes not work with them:\n${failed.map((line) => line.replace(/^( *)/, '$1- ')).join('\n')}`)
  say('\nCloudlakes and Studios in use are not affected: they keep the versions they have. To repair it, start with `node scripts/newest.mjs --keep`.')
} else if (changes.length || suite !== pinned) say('\nEverything works with them.')
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report.join('\n')}\n`)
process.exit(failed.length ? 1 : 0)
