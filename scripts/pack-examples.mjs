// Before `npm pack` of the command line: what `cloudlake demo` copies goes into
// the package. In this repository it reads examples/ itself.
import {execFileSync} from 'node:child_process'
import {cpSync, rmSync} from 'node:fs'
import {join, relative} from 'node:path'

const root = join(import.meta.dirname, '..')
const to = join(root, 'packages/cli/examples')
execFileSync('npm', ['run', 'build', '--prefix', join(root, 'examples/website')], {stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32'})
rmSync(to, {recursive: true, force: true})
const LEFT = /^(?:node_modules|dist|\.[^/\\]*|licences\.mjs)$/
for (const [name, only] of [['website'], ['studio', /^(?:schema|structure\.ts|sanity\.config\.ts|_headers|package\.json)$/]]) {
  const from = join(root, 'examples', name)
  cpSync(from, join(to, name), {recursive: true, filter: (path) => {
    const [first] = relative(from, path).split(/[\\/]/)
    return !first || (!LEFT.test(first) && (!only || only.test(first)))
  }})
}
