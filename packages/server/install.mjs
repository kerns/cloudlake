// Installs the packages of a folder when there are none, or when an update of
// Cloudlake brought another list of them.
import {spawnSync} from 'node:child_process'
import {existsSync, statSync} from 'node:fs'
import {join} from 'node:path'

const changed = (file) => statSync(file, {throwIfNoEntry: false})?.mtimeMs ?? 0

/** False when npm failed. What it said is in `output` when it is not shown. */
export function installPackages(cwd, {stdio = 'inherit'} = {}) {
  const locked = existsSync(join(cwd, 'package-lock.json'))
  // npm writes the first one when it is done.
  if (locked && changed(join(cwd, 'node_modules/.package-lock.json')) >= changed(join(cwd, 'package-lock.json'))) return {ok: true, output: ''}
  const {status, stdout, stderr} = spawnSync('npm', [locked ? 'ci' : 'install', '--no-audit', '--no-fund'], {cwd, stdio, encoding: 'utf8', shell: process.platform === 'win32'})
  return {ok: status === 0, output: `${stdout ?? ''}${stderr ?? ''}`}
}
