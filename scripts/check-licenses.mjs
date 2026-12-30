// Verify the artefacts a recipient gets. No login, publish or deployment.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

process.chdir(join(import.meta.dirname, '..'))
const read = (file) => readFileSync(file, 'utf8')
function contains(file, needles) {
  const text = read(file)
  for (const needle of needles) assert(text.includes(needle), file + ' is missing ' + needle)
  assert(!text.includes('Review required. No licence text found'), 'Missing licence in ' + file)
}

const studio = process.argv[2] ?? 'examples/studio/dist'
const inventory = JSON.parse(read(join(studio, 'cloudlake-licenses.json')))
const editor = join(studio, 'cloudlake-notices.txt')
contains(editor, [...inventory.map(({name, version}) => '===== ' + name + '@' + version + ' ('),
  'Copyright (c) 2016 - 2026 Sanity.io', 'Bundled theme licenses', 'ExifReader.coffee',
  'GNU GENERAL PUBLIC LICENSE', 'GNU LESSER GENERAL PUBLIC LICENSE', 'Mozilla Public License Version 2.0'])
contains(join(studio, '_headers'), ['Link: </cloudlake-notices.txt>; rel="license"'])
contains('packages/server/public/ui/dashboard/LICENSES.md', ['Copyright (c) 2023 shadcn', 'Wombosvideo',
  'Tailwind Labs', 'JetBrains Mono Project Authors', 'Inter Project Authors', 'Cole Bemis', 'Phosphor Icons'])
contains('examples/website/public/cloudlake-notices.txt', ['@sanity/client@', 'Mozilla Public License Version 2.0',
  'Inter Project Authors', 'Copyright (c) Microsoft Corporation'])
const rust = read('packages/server/engine/LICENSES.txt')
for (const [, name, version] of read('packages/server/engine/Cargo.lock').matchAll(/name = "([^"]+)"\nversion = "([^"]+)"\nsource = "registry/g)) {
  assert(rust.includes('/' + name + '-' + version + '.crate'), 'Regenerate notices for ' + name)
}
const licence = read('LICENSE').trim()
for (const folder of ['packages/server', 'packages/cli', 'packages/cli/starter', 'packages/studio-plugin', 'packages/studio-ai']) assert.equal(read(join(folder, 'LICENSE')).trim(), licence, folder)
contains('packages/server/connect/cloudlake.mjs', [licence])

/** What npm would publish of one package. */
function pack(folder) {
  const [{name, version, files}] = JSON.parse(execFileSync('npm', ['pack', './' + folder, '--json', '--dry-run', '--ignore-scripts'], {encoding: 'utf8'}))
  const paths = files.map(({path}) => path)
  for (const path of paths) {
    assert(!/(^|\/)(?:\.env|\.cloudlake|\.wrangler|\.dev\.vars|node_modules|private|dist|\.cache)\b|\.(?:pem|key|log|ndjson|tgz|gz)$/i.test(path), path)
  }
  return {name, version, paths, json: JSON.parse(read(join(folder, 'package.json')))}
}
const needs = ({name, paths}, wanted) => {
  for (const path of wanted) assert(paths.includes(path), 'Missing from ' + name + ': ' + path)
}

const plugin = pack('packages/studio-plugin')
assert.deepEqual(plugin.paths.toSorted(), ['LICENSE', 'README.md', 'index.d.ts', 'index.js', 'package.json', 'vite.d.ts', 'vite.js'])
const ai = pack('packages/studio-ai')
assert.deepEqual(ai.paths.toSorted(), ['LICENSE', 'README.md', 'index.d.ts', 'index.js', 'package.json', 'text.js'])
const server = pack('packages/server')
needs(server, ['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', 'wrangler.jsonc', 'connect/cloudlake.mjs', 'engine/LICENSES.txt', 'engine/Cargo.lock',
  'engine/vendor/LICENSE', 'engine/vendor/liberty-mutate/THIRD-PARTY-NOTICES', 'engine/vendor/liberty-mutate/AUTHORS',
  'public/ui/fonts/inter-OFL.txt', 'public/ui/fonts/jetbrains-mono-OFL.txt', 'public/ui/dashboard/LICENSES.md', 'public/ui/dashboard/app.js'])
const cli = pack('packages/cli')
needs(cli, ['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', 'starter/LICENSE', 'licenses/GPL-3.0.txt', 'licenses/supplements.json',
  ...Object.values(JSON.parse(read('packages/cli/licenses/supplements.json'))).flatMap(({file, extra}) =>
    [file, extra].filter(Boolean).map((name) => 'licenses/' + name))])
for (const {json} of [server, cli]) {
  assert(!json.dependencies?.[plugin.name] && !json.dependencies?.sanity && !json.bundledDependencies && !json.bundleDependencies, 'Studio must be installed separately')
}
for (const path of cli.paths) assert(!/^starter\/.*\.(js|wasm|html)$|tasks-address\./.test(path), 'Unexpected Studio artefact: ' + path)

// The four packages are one release: the command line puts exactly its own server online.
assert.equal(server.version, cli.version)
assert.equal(plugin.version, cli.version)
assert.equal(ai.version, cli.version)
assert.equal(JSON.parse(read('package.json')).version, cli.version)
assert.equal(cli.json.dependencies[server.name], cli.version)
assert.equal(JSON.parse(read('packages/cli/starter/package.json')).dependencies[plugin.name], cli.version)

console.log('Notice checks passed for', inventory.length, 'Studio entries;', server.paths.length, 'files in', server.name + ',', cli.paths.length, 'in', cli.name + ',', plugin.paths.length, 'in', plugin.name + ',', ai.paths.length, 'in', ai.name + '.')
console.log('Open review: Stega source availability, ExifReader relinking, attribution and service terms. See docs/licensing.md.')
