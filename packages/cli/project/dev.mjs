// Starts the website and the Studio together: npm run dev
// It shows what the two programs say when something is wrong. To see all of it: npm run dev -- --verbose
import {spawn} from 'node:child_process'
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {connect} from 'node:net'
import {dirname, join, resolve} from 'node:path'
import {styleText, stripVTControlCharacters} from 'node:util'

// The website takes the next port that is free. The Studio keeps this one, because people sign in
// to it: to use another, also add its address to the CORS origins in the dashboard, with credentials.
const WEBSITE = 8787
const STUDIO = 3333

const verbose = process.argv.includes('--verbose')
// The setup of Cloudlake also starts a Studio alone with this, and comes back to its own menu.
const alone = process.argv.slice(2).find((one) => !one.startsWith('-'))
const back = process.env.CLOUDLAKE_SETUP
const both = alone ? 'the Studio' : 'the website and the Studio'
const places = {website: join(import.meta.dirname, 'website'), studio: alone ? resolve(alone) : join(import.meta.dirname, 'studio')}
const running = []
// `npx cloudlake status` reads it, to say whether this runs.
const sign = join(alone ? places.studio : import.meta.dirname, 'node_modules/.cloudlake-dev.json')
let stopping = false
let menu
const quiet = process.stdin.isTTY && process.stdout.isTTY && !verbose
const wait = (data) => { if (String(data).includes('\x03')) stop(back ? 130 : 0) }
/** Above the menu, which stays at the bottom. */
const print = (text) => { menu?.clear(); console.log(text); menu?.draw() }

const stop = (code = 0) => {
  if (stopping) return
  stopping = true
  rmSync(sign, {force: true})
  // Their addresses stay on the screen, so it has to say that nothing is there any more.
  if (menu) {
    menu.close()
    if (!code || code === 130) console.log(`  Stopped ${both}.${back ? '' : ' To start again, run: npm run dev'}\n`)
  } else if (quiet) process.stdin.off('data', wait).setRawMode(false).pause()
  for (const child of running) child.kill()
  process.exitCode = code
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop())

/**
 * Starts a program of a package. With `address`, it is quiet until it says that
 * it is ready, and this gives the address it says. What it says after that is shown.
 */
function start(folder, name, args, {address, env} = {}) {
  const at = places[folder]
  const manifest = createRequire(join(at, 'package.json')).resolve(`${name}/package.json`)
  const {bin} = JSON.parse(readFileSync(manifest, 'utf8'))
  const child = spawn(process.execPath, [join(dirname(manifest), typeof bin === 'string' ? bin : bin[name]), ...args], {cwd: at, env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']})
  running.push(child)
  let said = ''
  let shown = !address
  return new Promise((resolve) => {
    const listen = (stream) => {
      let rest = ''
      stream.on('data', (chunk) => {
        if (verbose) process.stdout.write(chunk)
        const text = stripVTControlCharacters(String(chunk))
        said = (said + text).slice(-20_000)
        // Only whole lines, so that the menu does not end up in the middle of one.
        const lines = (rest + text).split('\n')
        rest = lines.pop()
        if (shown && !verbose && lines.length) print(lines.join('\n'))
        const found = address?.exec(said)?.[1]
        if (!found) return
        shown = true
        resolve(found.replace(/\/$/, ''))
      })
    }
    listen(child.stdout)
    listen(child.stderr)
    child.on('exit', (code) => {
      if (stopping) return
      print(`\nThe ${folder} stopped${code && !shown ? `. This is the last it said:\n\n${said.trim().split('\n').slice(-25).join('\n')}` : '.'}`)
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

// Keys do nothing yet, and should not end up on the screen either.
if (quiet) process.stdin.setRawMode(true).on('data', wait).resume()

console.log(styleText('dim', `\n  Starting ${both}…`))
const website = alone ? undefined : `http://localhost:${port}`
if (website) {
  // At this level it says nothing but mistakes, and those in full.
  start('website', 'wrangler', ['dev', '--port', port, '--show-interactive-dev-session=false', ...(verbose ? [] : ['--log-level', 'warn'])], {env: verbose ? {} : {WRANGLER_HIDE_BANNER: 'true'}})
  while (!stopping && !(await used(port))) await new Promise((resolve) => setTimeout(resolve, 200))
  if (stopping) process.exit()
}
// The Preview in the Studio shows the website on this computer, so that changes in its code are there too.
const studio = await start('studio', 'sanity', ['dev', '--port', STUDIO], {address: /running at (http:\/\/[^\s]+)/, env: website && {SANITY_STUDIO_PREVIEW_URL: website}})

if (!stopping) writeFileSync(sign, JSON.stringify({pid: process.pid, website, studio}))

const settings = join(places.studio, '.env')
const server = existsSync(settings) && /^SANITY_STUDIO_CLOUDLAKE_URL=(.+)$/m.exec(readFileSync(settings, 'utf8'))?.[1]
const all = [['website', website], ['Studio', studio], ['dashboard', server && `${server}/admin`]].filter(([, url]) => url)
console.log(`\n${all.map(([name, url]) => `  ${(name[0].toUpperCase() + name.slice(1)).padEnd(9)}  ${styleText('cyan', url)}`).join('\n')}\n`)

/** Opens the browser. False when nobody sits at this computer. */
function browse(url) {
  if (process.env.CLOUDLAKE_NO_BROWSER || process.env.SSH_CONNECTION) return Promise.resolve(false)
  const [command, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '""', url] : ['xdg-open', url]
  return new Promise((resolve) => spawn(command, args, {stdio: 'ignore'}).on('error', () => resolve(false)).on('exit', (code) => resolve(code === 0)))
}

/** What to do meanwhile, with the arrow keys and Enter. */
function choices(items) {
  const {stdin, stdout} = process
  let at = 0
  let lines = 0
  const did = new Set()
  const it = {
    clear() {
      if (lines) stdout.write(`\x1b[${lines}A\r\x1b[J`)
      lines = 0
    },
    draw() {
      const text = [`  ${styleText('bold', 'What next?')}  ${styleText('dim', '↑ ↓ and Enter')}`, ...items.map(([label], n) => `  ${n === at ? `${styleText('green', '●')} ${label}` : styleText('dim', `○ ${label}`)}${did.has(n) ? styleText('green', ' ✓') : ''}`)]
      stdout.write(`\x1b[?25l${text.join('\n')}\n`)
      lines = text.length
    },
    close() {
      stdin.off('data', hear)
      stdin.setRawMode(false)
      stdin.pause()
      it.clear()
      stdout.write('\x1b[?25h')
    },
  }
  const hear = async (data) => {
    const key = String(data)
    // The same as without a menu: Ctrl+C ends everything.
    if (key === '\x03' || key === '\x04') return stop(back ? 130 : 0)
    if (/^\x1b[[O][AD]$|^k$/.test(key)) at = (at + items.length - 1) % items.length
    else if (/^\x1b[[O][BC]$|^j$/.test(key)) at = (at + 1) % items.length
    else if (key === '\r' || key === '\n') {
      const chosen = at
      const [, url] = items[chosen]
      if (!url) return stop()
      did.add(chosen)
      if (!(await browse(url)) && !stopping) print(`  ${styleText('cyan', url)}`)
    } else return
    if (stopping) return
    it.clear()
    it.draw()
  }
  stdin.off('data', wait).on('data', hear)
  process.on('exit', () => stdout.write('\x1b[?25h'))
  it.draw()
  return it
}
if (!stopping) {
  // Everything the two say would push a menu around.
  if (quiet) menu = choices([...all.map(([name, url]) => [`Open the ${name}`, url]), [`Stop ${both}${back ? ', and go back to the setup' : ''}`]])
  else console.log(`  ${styleText('dim', 'Press Ctrl+C to stop')}\n`)
}
