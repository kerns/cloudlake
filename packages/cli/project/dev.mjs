// Starts the website and the Studio together: npm run dev
// To see everything the two programs say: npm run dev -- --verbose
import {spawn} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {connect} from 'node:net'
import {dirname, join} from 'node:path'
import {styleText, stripVTControlCharacters} from 'node:util'

// The website takes the next port that is free. The Studio keeps this one, because people sign in
// to it: to use another, also add its address to the CORS origins in the dashboard, with credentials.
const WEBSITE = 8787
const STUDIO = 3333

const verbose = process.argv.includes('--verbose')
const running = []
let stopping = false

const stop = (code = 0) => {
  if (stopping) return
  stopping = true
  for (const child of running) child.kill()
  process.exitCode = code
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop())

/** Starts a program of a package, and gives the address it says it is at. */
function start(folder, name, args, address, env = {}) {
  const at = join(import.meta.dirname, folder)
  const manifest = createRequire(join(at, 'package.json')).resolve(`${name}/package.json`)
  const {bin} = JSON.parse(readFileSync(manifest, 'utf8'))
  const child = spawn(process.execPath, [join(dirname(manifest), typeof bin === 'string' ? bin : bin[name]), ...args], {cwd: at, env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']})
  running.push(child)
  let said = ''
  let problem = false
  return new Promise((resolve) => {
    const hear = (chunk) => {
      const text = stripVTControlCharacters(String(chunk))
      said = (said + text).slice(-20_000)
      if (verbose) process.stdout.write(chunk)
      else {
        // Only what went wrong, with the lines that belong to it.
        for (const line of text.split('\n')) {
          if (/✘|\berror\b/i.test(line)) problem = true
          else if (!line.trim()) problem = false
          if (problem) console.error(`${styleText('red', folder)}  ${line}`)
        }
      }
      const found = address.exec(said)?.[1]
      if (found) resolve(found.replace(/\/$/, ''))
    }
    child.stdout.on('data', hear)
    child.stderr.on('data', hear)
    child.on('exit', (code) => {
      if (stopping) return
      console.error(`\nThe ${folder} stopped${code ? `. This is the last it said:\n\n${said.trim().split('\n').slice(-25).join('\n')}` : '.'}`)
      stop(code || 1)
    })
  })
}

const used = (port) => Promise.all(['127.0.0.1', '::1'].map((host) => new Promise((resolve) => {
  const socket = connect({host, port})
  socket.on('connect', () => resolve(true)).on('error', () => resolve(false)).on('close', () => resolve(false))
  socket.setTimeout(1000, () => socket.destroy())
  socket.on('connect', () => socket.destroy())
}))).then((all) => all.includes(true))

if (await used(STUDIO)) {
  console.error(`\n  ${styleText('red', '✗')} The Studio needs port ${STUDIO}, and another program is using it. It may be the Studio of another project.\n    Stop that program, then run: npm run dev\n`)
  process.exit(1)
}
let port = WEBSITE
while (await used(port)) port++

console.log(styleText('dim', '\n  Starting the website and the Studio…'))
const website = await start('website', 'wrangler', ['dev', '--port', port, '--show-interactive-dev-session=false'], /Ready on (http:\/\/[^\s]+)/)
// The Preview in the Studio shows the website on this computer, so that changes in its code are there too.
const studio = await start('studio', 'sanity', ['dev', '--port', STUDIO], /running at (http:\/\/[^\s]+)/, {SANITY_STUDIO_PREVIEW_URL: website})

const dashboard = existsSync(join(import.meta.dirname, 'studio/.env')) && /^SANITY_STUDIO_CLOUDLAKE_URL=(.+)$/m.exec(readFileSync(join(import.meta.dirname, 'studio/.env'), 'utf8'))?.[1]
console.log(`
  Website    ${styleText('cyan', website)}
  Studio     ${styleText('cyan', studio)}${dashboard ? `
  Dashboard  ${styleText('cyan', `${dashboard}/admin`)}` : ''}

  ${styleText('dim', 'Press Ctrl+C to stop')}
`)
