// Runs the whole thing on this computer:
//   https://cloudlake-demo.localhost:8443   the API (the Worker, under Wrangler)
//   https://studio.localhost:8443         the Studio, when it has been built
//   https://example.localhost:8443        the example website, with --example
//
// The proxy in front speaks HTTP/2, as Cloudflare does. Over HTTP/1.1 a
// browser opens at most six connections to a server, and each open document
// keeps some of them for live updates.
import {spawn, spawnSync} from 'node:child_process'
import {appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, watchFile, writeFileSync} from 'node:fs'
import http from 'node:http'
import http2 from 'node:http2'
import https from 'node:https'
import {X509Certificate, randomBytes} from 'node:crypto'
import {extname, join, normalize} from 'node:path'
import {fileURLToPath} from 'node:url'
import {folder as backend, prepare} from '@kerns/cloudlake-server'

const root = fileURLToPath(new URL('..', import.meta.url))
const dir = process.env.CLOUDLAKE_DIR ?? join(root, '.cloudlake')
const port = Number(process.env.PORT ?? 8443)
const inner = Number(process.env.WORKER_PORT ?? 8787)
const project = 'cloudlake-demo'
mkdirSync(dir, {recursive: true})

const key = join(dir, 'key.pem')
const cert = join(dir, 'cert.pem')
// For the tests: "cms" is the server under another name, as at a domain of its
// own, and "new-studio" is a Studio at an address the server does not know.
const names = ['localhost', `${project}.localhost`, 'studio.localhost', 'new-studio.localhost', 'example.localhost', 'cms.localhost']
if (!existsSync(cert) || !names.every((name) => new X509Certificate(readFileSync(cert)).checkHost(name))) {
  const made = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '365',
    '-keyout', key, '-out', cert, '-subj', '/CN=Cloudlake local', '-addext', `subjectAltName=${names.map((name) => `DNS:${name}`).join(',')}`, '-addext', 'extendedKeyUsage=serverAuth',
  ])
  if (made.status !== 0) throw new Error(`openssl: ${made.stderr}`)
}
if (!existsSync(join(backend, '.dev.vars'))) {
  writeFileSync(join(backend, '.dev.vars'), `SETUP_CODE=${randomBytes(18).toString('base64url')}\n`, {mode: 0o600})
}

await prepare()

const wrangler = join(root, 'node_modules/.bin/wrangler')
const env = {...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_API_TOKEN: 'local-only'}
const state = join(dir, 'state')
const migrated = spawnSync(wrangler, ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], {cwd: backend, env, encoding: 'utf8'})
if (migrated.status !== 0) throw new Error(migrated.stdout + migrated.stderr)

// AI, unless .dev.vars has AI_SETTINGS and AI_KEY of your own: a stand-in that the tests start.
const own = /^AI_SETTINGS=/m.test(readFileSync(join(backend, '.dev.vars'), 'utf8'))
const standIn = JSON.stringify({provider: 'openai', model: 'stand-in', url: 'http://127.0.0.1:8798', limit: 1000})

const worker = spawn(
  wrangler,
  ['dev', '--local', '--local-protocol', 'https', '--port', String(inner), '--persist-to', state, '--show-interactive-dev-session=false', ...(own ? [] : ['--var', `AI_SETTINGS:${standIn}`, '--var', 'AI_KEY:local-only'])],
  {cwd: backend, env, stdio: ['ignore', 'inherit', 'inherit']},
)
worker.on('exit', (code) => process.exit(code ?? 1))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => worker.kill('SIGINT'))

const site = inner + 1
if (process.argv.includes('--example')) {
  let example
  const start = () => {
    example = spawn(
      wrangler,
      ['dev', '--local', '--port', String(site), '--inspector-port', '0', '--persist-to', join(dir, 'example'), '--show-interactive-dev-session=false', '--var', `API_URL:https://${project}.localhost:${port}`],
      // It fetches from the address above, whose certificate this script made.
      {cwd: join(root, 'examples/website'), env: {...env, NODE_EXTRA_CA_CERTS: cert}, stdio: ['ignore', 'inherit', 'inherit']},
    )
  }
  start()
  // Wrangler reads this file, with the token for the preview, only when it starts.
  watchFile(join(root, 'examples/website/.dev.vars'), {interval: 500}, () => {
    example.once('exit', start)
    example.kill('SIGINT')
  })
  process.on('exit', () => example.kill('SIGINT'))
}

const log = process.env.REQUEST_LOG
const TYPES = {
  '.txt': 'text/plain; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
}

/** Files of a built Studio (or site), with every other path its start page. */
function files(folder, request, response) {
  const path = normalize(decodeURIComponent(new URL(request.url, 'https://x').pathname))
  let file = join(folder, path)
  if (!file.startsWith(folder) || !existsSync(file) || statSync(file).isDirectory()) file = join(folder, 'index.html')
  if (!existsSync(file)) {
    response.writeHead(404, {'content-type': 'text/plain'})
    return response.end('Build the Studio first: npm run studio:build\n')
  }
  // The same extra headers Cloudflare would send for these files.
  const extra = existsSync(join(folder, '_headers'))
    ? Object.fromEntries([...readFileSync(join(folder, '_headers'), 'utf8').matchAll(/^ {2}([\w-]+): (.*)$/gm)].map(([, name, value]) => [name.toLowerCase(), value]))
    : {}
  response.writeHead(200, {...extra, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store'})
  createReadStream(file).pipe(response)
}

const agent = new https.Agent({keepAlive: true, rejectUnauthorized: false})
const HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection', 'http2-settings', 'host'])
const clean = (headers) => Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(':') && !HOP.has(name)))
const hostOf = (request) => request.headers[':authority'] ?? request.headers.host ?? ''

function handle(request, response) {
  const host = hostOf(request)
  if (log) response.on('close', () => appendFileSync(log, `${response.statusCode} ${request.method} ${host} ${request.url}\n`))
  if (/^(new-)?studio\./.test(host)) return files(process.env.STUDIO_DIST ?? join(root, 'examples/studio/dist'), request, response)
  if (host.split(':')[0] === 'localhost') {
    // On a real account this is the bare workers.dev address: nothing there.
    response.writeHead(404, {'content-type': 'text/plain'})
    return response.end('There is no server at the bare address\n')
  }
  const example = host.startsWith('example.')
  const forward = (example ? http : https).request(
    {host: '127.0.0.1', port: example ? site : inner, method: request.method, path: request.url, ...(!example && {agent}), headers: {...clean(request.headers), host}},
    (answer) => {
      response.writeHead(answer.statusCode, clean(answer.headers))
      answer.pipe(response)
      // The browser must notice when the server's side of a stream breaks.
      answer.on('error', () => response.stream?.close(http2.constants.NGHTTP2_INTERNAL_ERROR))
    },
  )
  forward.on('error', () => {
    if (response.headersSent) return response.stream?.close(http2.constants.NGHTTP2_INTERNAL_ERROR)
    response.writeHead(502)
    response.end()
  })
  response.on('close', () => forward.destroy())
  request.pipe(forward)
}

const server = http2.createSecureServer(
  {key: readFileSync(key), cert: readFileSync(cert), allowHTTP1: true},
  handle,
)
server.on('upgrade', (request, socket, head) => {
  const host = hostOf(request)
  if (log) appendFileSync(log, `101 GET ${host} ${request.url}\n`)
  const forward = https.request({
    host: '127.0.0.1', port: inner, path: request.url, rejectUnauthorized: false, headers: {...request.headers, host},
  })
  forward.on('upgrade', (answer, other, first) => {
    const lines = Object.entries(answer.headers).map(([name, value]) => `${name}: ${value}`)
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`)
    if (first.length) socket.write(first)
    if (head.length) other.write(head)
    socket.pipe(other).pipe(socket)
    other.on('error', () => socket.destroy())
    socket.on('error', () => other.destroy())
    socket.on('close', () => other.destroy())
    other.on('close', () => socket.destroy())
  })
  forward.on('response', (answer) => {
    socket.end(`HTTP/1.1 ${answer.statusCode} ${http.STATUS_CODES[answer.statusCode]}\r\ncontent-length: 0\r\n\r\n`)
  })
  forward.on('error', () => socket.destroy())
  forward.end()
})
server.on('sessionError', () => {})
server.listen(port, '127.0.0.1', () => {
  console.log(`\nAPI     https://${project}.localhost:${port}\nStudio  https://studio.localhost:${port}\n`)
})
