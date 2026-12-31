// Installs the packages of a folder when there are none, or when an update of
// Cloudlake brought another list of them.
import {spawn} from 'node:child_process'
import {existsSync, statSync} from 'node:fs'
import {join} from 'node:path'

/** Runs a program to its end, while this one goes on: a line that shows progress keeps moving. */
export function run(command, args, {input, stdio = [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], ...options} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {...options, stdio})
    const said = {stdout: '', output: ''}
    const hear = (stream, name) => stream?.setEncoding('utf8').on('data', (text) => {
      said.output += text
      if (name) said.stdout += text
    })
    hear(child.stdout, true)
    hear(child.stderr)
    // It does not outlive this program.
    const stop = () => child.kill()
    process.on('exit', stop)
    child.on('error', reject)
    child.on('close', (status) => {
      process.off('exit', stop)
      resolve({status, ...said})
    })
    // It may end without reading all of it.
    child.stdin?.on('error', () => {})
    if (input !== undefined) child.stdin.end(input)
  })
}

const changed = (file) => statSync(file, {throwIfNoEntry: false})?.mtimeMs ?? 0

/** False when npm failed. What it said is in `output` when it is not shown. */
export async function installPackages(cwd, {stdio = 'inherit'} = {}) {
  const locked = existsSync(join(cwd, 'package-lock.json'))
  // npm writes the first one when it is done.
  if (locked && changed(join(cwd, 'node_modules/.package-lock.json')) >= changed(join(cwd, 'package-lock.json'))) return {ok: true, output: ''}
  const {status, output} = await run('npm', [locked ? 'ci' : 'install', '--no-audit', '--no-fund'], {cwd, stdio, shell: process.platform === 'win32'})
  return {ok: status === 0, output}
}
