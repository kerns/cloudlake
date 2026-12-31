// Builds the dashboard (dashboard/) into public/ui/dashboard, where the Worker
// serves it. `npm run dev`, `npm test` and packing do this first.
import {spawnSync} from 'node:child_process'
import {existsSync, readdirSync, statSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {installPackages} from '../install.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const folder = join(root, 'dashboard')
const out = join(root, 'public/ui/dashboard')

const newest = (path) =>
  statSync(path).isDirectory() ? Math.max(0, ...readdirSync(path).map((name) => newest(join(path, name)))) : statSync(path).mtimeMs

/** Does nothing when the last build is newer than everything it was made from. */
export async function buildDashboard() {
  const run = (command, args) => {
    const {status, stdout, stderr} = spawnSync(command, args, {cwd: folder, encoding: 'utf8'})
    if (status !== 0) throw new Error(`The dashboard did not build:\n${stdout}${stderr}`)
  }
  const sources = ['src', 'package-lock.json', 'vite.config.ts', 'tsconfig.json'].map((name) => newest(join(folder, name)))
  if (existsSync(join(out, 'LICENSES.md')) && existsSync(join(out, 'app.js')) && statSync(join(out, 'app.js')).mtimeMs > Math.max(...sources)) return
  console.log('Building the dashboard')
  const {ok, output} = await installPackages(folder, {stdio: 'pipe'})
  if (!ok) throw new Error(`npm ci failed in dashboard/:\n${output}`)
  run('npm', ['run', '-s', 'build'])
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildDashboard()
