import {WorkerEntrypoint} from 'cloudflare:workers'
import * as ai from './ai'
import {upload} from './assets'
import {fetchSession, login, loginForm, providers, whoseCode} from './auth/login'
import {PRIVATE, dashboardPage} from './auth/pages'
import {setup} from './auth/setup'
import {ShortCache, VERSION_MS} from './cache'
import {Call, askDataset, projectOf} from './call'
import * as comments from './comments'
import * as control from './control'
import {corsHeaders, preflight} from './cors'
import * as data from './data'
import * as hooks from './hooks'
import {Dataset} from './dataset'
import {type DatasetRow, findDataset} from './directory'
import type {Env} from './env'
import {HttpError, boom} from './errors'
import {serveAsset} from './images'
import {inert} from './inert'
import {Log, begun, dull, read as readLog, reasonIn, record, summary} from './log'
import {chooseFormat} from './media/plan'

export {Dataset, Log}

type Handler = (call: Call) => Response | Promise<Response>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const ROUTES: [Method | Method[], string, Handler][] = [
  ['GET', '/ping', () => Response.json({pong: true})],
  ['GET', '/data/ping/:dataset', async (call) => (await call.dataset(), new Response('PONG', {headers: {'x-sanity-shard': 'cloudlake'}}))],
  [['GET', 'POST'], '/data/query/:dataset', cachedQuery],
  [['GET', 'POST'], '/projects/:project/datasets/:dataset/query', cachedQuery],
  ['GET', '/data/doc/:dataset/:ids', data.documents],
  ['POST', '/data/mutate/:dataset', data.mutate],
  ['POST', '/data/actions/:dataset', data.actions],
  ['GET', '/data/listen/:dataset', data.listen],
  ['GET', '/data/live/events/:dataset', data.liveEvents],
  ['GET', '/projects/:project/datasets/:dataset/live/events', data.liveEvents],
  ['GET', '/data/export/:dataset', data.exportDataset],
  ['GET', '/data/references/:dataset/documents/:id/to', data.references],
  ['GET', '/data/history/:dataset/documents/:ids', data.historyDocuments],
  ['GET', '/data/history/:dataset/transactions', data.historyTransactions],
  ['GET', '/data/history/:dataset/transactions/:ids', data.historyTransactions],
  ['GET', '/data/history/:dataset/events/documents/:id', data.historyEvents],
  ['GET', '/data/history/:dataset/events/releases/:id', data.historyReleaseEvents],
  ['GET', '/socket/:dataset', data.socket],
  ['POST', '/collaboration/comments', comments.create],
  [['GET', 'POST'], '/collaboration/comments/query', comments.query],
  ['GET', '/collaboration/comments/listen', comments.listen],
  ['PATCH', '/collaboration/comments/:id', comments.update],
  ['DELETE', '/collaboration/comments/:id', comments.remove],
  ['POST', '/collaboration/comments/:id/reactions', comments.addReaction],
  ['DELETE', '/collaboration/comments/:id/reactions/:name', comments.removeReaction],
  ['POST', '/comments/:dataset/setup', control.setUpAddon],
  ['POST', '/assets/:kind(images|files)/:dataset', upload],
  ['POST', '/ai/write/:dataset', ai.write],
  ['GET', '/projects/:project/ai', ai.status],
  ['PUT', '/projects/:project/ai', ai.choose],
  ['DELETE', '/projects/:project/ai', ai.turnOff],

  ['GET', '/auth/providers', providers],
  ['GET', '/auth/login', loginForm],
  ['POST', '/auth/login', login],
  ['GET', '/auth/fetch', fetchSession],
  ['GET', '/auth/code', whoseCode],
  ['GET', '/auth/id', control.authId],
  ['POST', '/auth/logout', control.logout],

  ['GET', '/users/me', control.me],
  [['GET', 'PUT'], '/users/me/keyvalue', control.keyValues],
  [['GET', 'DELETE'], '/users/me/keyvalue/:keys', control.keyValues],
  [['GET', 'PATCH'], '/users/me/preferences', control.preferences],
  [['GET', 'PUT', 'DELETE'], '/users/me/preferences/:key', control.preferences],
  ['GET', '/users/:ids', control.users],
  ['GET', '/projects', control.projectList],
  ['GET', '/projects/:project', control.project],
  ['PATCH', '/projects/:project', control.updateProject],
  ['GET', '/projects/:project/others', control.others],
  [['GET', 'PATCH'], '/projects/:project/users/me/preferences', control.preferences],
  [['GET', 'PUT', 'DELETE'], '/projects/:project/users/me/preferences/:key', control.preferences],
  ['GET', '/projects/:project/users/:ids', control.users],
  ['GET', '/projects/:project/grants', async (call) => (await call.need('viewer'), Response.json({}))],
  ['GET', '/projects/:project/roles', control.roles],
  ['GET', '/projects/:project/features', features],
  ['GET', '/features', features],
  ['GET', '/projects/:project/new-content-release-allowed', releaseLimits],
  ['GET', '/projects/:project/datasets', control.datasetList],
  ['GET', '/datasets', control.datasetList],
  ['PUT', '/projects/:project/datasets/:name', control.createDataset],
  ['PUT', '/datasets/:name', control.createDataset],
  ['PATCH', '/projects/:project/datasets/:name', control.updateDataset],
  ['PATCH', '/datasets/:name', control.updateDataset],
  ['DELETE', '/projects/:project/datasets/:name', control.deleteDataset],
  ['DELETE', '/datasets/:name', control.deleteDataset],
  ['GET', '/projects/:project/datasets/:name/acl', control.acl],
  ['GET', '/projects/:project/members', control.memberList],
  ['POST', '/projects/:project/members', control.addMember],
  ['PATCH', '/projects/:project/members/:user', control.updateMember],
  ['DELETE', '/projects/:project/members/:user', control.removeMember],
  ['PUT', '/projects/:project/members/:user/password', control.changePassword],
  ['GET', '/projects/:project/tokens', control.tokenList],
  ['POST', '/projects/:project/tokens', control.createToken],
  ['DELETE', '/projects/:project/tokens/:id', control.deleteToken],
  ['GET', '/projects/:project/cors', control.corsList],
  ['POST', '/projects/:project/cors', control.addCors],
  ['DELETE', '/projects/:project/cors/:id', control.deleteCors],
  ['GET', '/check/cors', control.checkCors],
  ['GET', '/projects/:project/log', readLog],
  ['GET', '/projects/:project/log/summary', summary],
  ['GET', '/hooks/projects/:project', hooks.list],
  ['POST', '/hooks/projects/:project', hooks.create],
  ['GET', '/hooks/projects/:project/attempts/:attempt', hooks.attempt],
  ['GET', '/hooks/projects/:project/:id', hooks.read],
  ['PATCH', '/hooks/projects/:project/:id', hooks.update],
  ['DELETE', '/hooks/projects/:project/:id', hooks.remove],
  ['GET', '/hooks/projects/:project/:id/messages', hooks.messages],
  ['GET', '/hooks/projects/:project/:id/attempts', hooks.attempts],
  ['GET', '/hooks/projects/:project/:id/messages/:message/attempts', hooks.attempts],
  ['GET', '/hooks/:id/messages', hooks.messages],
]

/** The optional parts Studio may switch on. */
async function features(call: Call): Promise<Response> {
  await call.need('viewer')
  return Response.json(['contentReleases', 'singleDocRelease', 'studioComments', 'sanityTasks'])
}

/** Studio asks before it makes a release. There is no plan with a limit here. */
async function releaseLimits(call: Call): Promise<Response> {
  await call.need('viewer')
  return Response.json({
    data: {orgActiveReleaseCount: 0, orgMeteredActiveReleaseCount: 0, datasetReleaseLimit: 10_000, orgActiveReleaseLimit: null},
  })
}

const compiled = ROUTES.map(([methods, pattern, handler]) => ({
  methods: ([] as string[]).concat(methods),
  pattern: new RegExp(
    `^${pattern.replace(/:(\w+)(?:\(([^)]+)\))?/g, (_, name: string, only?: string) => `(?<${name}>${only ?? '[^/]+'})`)}$`,
  ),
  handler,
}))

const VERSION = /^\/(v\d{4}-\d{2}-\d{2}|v1|vX)(?=\/)/

/**
 * Search engines have no business here: not with the API, the sign-in page or
 * the files of a private dataset. Pictures of a public one belong to a website.
 */
const NOINDEX = {'x-robots-tag': 'noindex, nofollow, noarchive'}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const work = answerTo(request, env, ctx)
    // Somebody who does not wait for it may be the one with the slow query. So
    // it is finished all the same, and gets its line in the log.
    ctx.waitUntil(work)
    const answer = await work
    if (answer.status === 101 || answer.headers.get('x-robots-tag') === 'all') return answer
    const out = new Response(answer.body, answer)
    for (const [name, value] of Object.entries(NOINDEX)) out.headers.set(name, value)
    return out
  },
} satisfies ExportedHandler<Env>

async function answerTo(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url)
  // A password or a key must not travel in the clear. Only Cloudflare sets this header, so not for a server on this computer.
  if (url.protocol === 'http:' && request.headers.get('x-forwarded-proto') === 'http') return new Response(null, {status: 308, headers: {location: url.href.replace('http:', 'https:')}})
  const api = VERSION.exec(url.pathname)?.[1]
  const path = (api ? url.pathname.slice(api.length + 1) : url.pathname).replace(/(.)\/+$/, '$1')
  let project: string | undefined
  let answer: Response
  const line = begun(request, url, path)
  const started = Date.now()
  /** The answer as it goes out, and its line in the log. */
  const told = async (out: Response) => {
    line.status = out.status
    line.ms = Date.now() - started
    if (out.status === 101) {
      record(env, ctx, project!, line)
      return out
    }
    if (out.headers.get('cf-cache-status') === 'HIT') line.cached = true
    // A browser throws the answer away when it does not name its website.
    const origin = request.headers.get('origin')
    if (origin && origin !== url.origin && !out.headers.has('access-control-allow-origin')) line.blocked = true
    if (out.status >= 400 && request.method !== 'HEAD' && out.headers.get('content-type')?.startsWith('application/json')) {
      const text = await out.text()
      line.error ??= reasonIn(text, line.kind)
      out = new Response(text, out)
    }
    if (project && !dull(line, request, path)) record(env, ctx, project, line)
    return out
  }
  try {
    if (!api && path === '/setup') return await setup(env, request, url)
    const found = await projectOf(env, request, url, path)
    project = found.id
    if (!api && request.method === 'GET' && (path === '/' || path === '/admin')) return path === '/' ? Response.redirect(`${url.origin}/admin`, 302) : dashboardPage(found.id, env)
    if (request.method === 'OPTIONS') return await told(await preflight(env, project, request, url))
    answer = await route(new Call(request, env, ctx, url, api ?? 'v1', found, line), path)
  } catch (error) {
    answer = failure(error)
  }
  if (answer.status === 101) return told(answer)
  // Answers from the object or the cache have read-only headers.
  const out = new Response(answer.body, answer)
  out.headers.delete('cache-tag')
  const [changed, ids] = out.headers.get('x-changed')?.split(' ') ?? []
  if (ids) Object.assign(line, {changed: Number(changed), documents: ids.split(',')})
  out.headers.delete('x-changed')
  if (!out.headers.has('cache-control')) out.headers.set('cache-control', 'private, no-store')
  out.headers.set('x-content-type-options', 'nosniff')
  try {
    for (const [name, value] of Object.entries(await corsHeaders(env, project, request, url))) {
      if (name === 'vary') out.headers.append('vary', value)
      else if (!(name === 'access-control-allow-origin' && out.headers.has(name))) out.headers.set(name, value)
    }
  } catch (error) {
    console.error('CORS lookup failed', error)
  }
  return told(out)
}

function failure(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json(error.body, {status: error.status, headers: {...PRIVATE, ...error.headers}})
  }
  console.error(error)
  const overloaded = (error as {overloaded?: boolean} | null)?.overloaded
  const {body, status} = overloaded
    ? boom(503, 'The dataset is busy. Try again in a moment.')
    : boom(500, 'Something went wrong on the server')
  return Response.json(body, {status, headers: PRIVATE})
}

async function route(call: Call, path: string): Promise<Response> {
  const {method} = call.request
  const asset = /^\/(images|files)\/([^/]+)\/([^/]+)\/(.+)$/.exec(path)
  if (asset) call.line.dataset = asset[3]
  if (asset && call.isRead) return assetFile(call, asset[1]!, asset[3]!, asset[4]!)
  const wanted = method === 'HEAD' ? 'GET' : method
  let known = false
  for (const {methods, pattern, handler} of compiled) {
    const match = pattern.exec(path)
    if (!match) continue
    known = true
    if (!methods.includes(wanted)) continue
    try {
      call.params = Object.fromEntries(
        Object.entries(match.groups ?? {}).map(([name, value]) => [name, decodeURIComponent(value)]),
      )
    } catch {
      throw boom(400, 'The address is not valid')
    }
    call.line.dataset = call.params.dataset ?? (path.includes('/datasets/') ? call.params.name : undefined)
    return handler(call)
  }
  if (known) throw boom(405, `${method} is not supported here`)
  const optional = inert(method, path)
  if (optional) return optional
  throw boom(404, `This server has no ${method} ${path}`)
}

// --- Caching: anonymous reads of published content, and files

const versions = new ShortCache<string>(VERSION_MS)

/** `seen`: the last live event the caller had, whose change the answer must include. */
async function versionOf(env: Env, dataset: DatasetRow, seen: string | null): Promise<string> {
  const load = () => versions.get(dataset.object, async () => (await askDataset(env, dataset, '/version', {})).text())
  const version = await load()
  if (!seen || !(Number(seen) > Number(version))) return version
  versions.forget(dataset.object)
  return load()
}

const TIME_DEPENDENT = /\bnow\s*\(/

async function cachedQuery(call: Call): Promise<Response> {
  const {request, query, env, ctx} = call
  const plain =
    request.method === 'GET' &&
    !request.headers.has('authorization') &&
    query.get('cacheMode') !== 'noStale' &&
    !query.has('explain') &&
    [null, 'published', '["published"]'].includes(query.get('perspective')) &&
    !TIME_DEPENDENT.test(query.get('query') ?? '')
  if (!plain) return data.query(call)
  const dataset = await call.dataset()
  if (dataset.acl_mode !== 'public') return data.query(call)
  // The version is part of the cache key, so a published change makes every
  // older answer unreachable.
  const props: CacheProps = {
    kind: 'query', api: call.api, project: call.project.id, dataset: dataset.name, object: dataset.object,
    version: await versionOf(env, dataset, query.get('lastLiveEventId')),
  }
  const inner = new URL('https://cache/query')
  for (const [name, value] of query) if (name !== 'tag' && name !== 'lastLiveEventId') inner.searchParams.append(name, value)
  const answer = await cached(ctx, props).fetch(new Request(inner))
  const out = new Response(answer.body, answer)
  // The edge keeps it; browsers ask again each time.
  if (answer.ok) out.headers.set('cache-control', 'public, max-age=0, must-revalidate')
  return out
}

async function assetFile(call: Call, kind: string, name: string, file: string): Promise<Response> {
  const dataset = await findDataset(call.env, call.project.id, name)
  if (!dataset) throw boom(404, 'Asset not found')
  const {format, negotiated} = chooseFormat(call.query, /\.([a-z0-9]+)(?:\/|$)/.exec(file)?.[1] ?? '', call.request.headers.get('accept') ?? '')
  const props: CacheProps = {
    kind: 'asset', object: dataset.object, file, assets: kind, accept: negotiated && format === 'webp' ? 'image/webp' : '',
  }
  const inner = new URL(`https://cache/${kind}/${file}`)
  inner.search = call.url.search
  const headers = new Headers()
  for (const name of ['range', 'if-none-match', 'if-modified-since']) {
    const value = call.request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const answer = await cached(call.ctx, props).fetch(new Request(inner, {headers}))
  if (!negotiated && dataset.acl_mode !== 'public') return answer
  const out = new Response(answer.body, answer)
  if (dataset.acl_mode === 'public') out.headers.set('x-robots-tag', 'all')
  if (negotiated) out.headers.append('vary', 'Accept')
  return out
}

type CacheProps =
  | {kind: 'query'; api: string; project: string; dataset: string; object: string; version: string}
  | {kind: 'asset'; object: string; assets: string; file: string; accept: string}

const cached = (ctx: ExecutionContext, props: CacheProps) =>
  (ctx as unknown as {exports: {Cached(options: {props: CacheProps}): Fetcher}}).exports.Cached({props})

/**
 * Answers that may be shared. Cloudflare's cache sits in front of this entry
 * point only, keyed by the URL and `props`. It never sees who is asking.
 */
export class Cached extends WorkerEntrypoint<Env, CacheProps> {
  /** Drops the answers with these tags. */
  async forget(tags: string[]): Promise<void> {
    const {cache} = this.ctx as {cache?: {purge(options: {tags: string[]}): Promise<{success: boolean; errors: unknown[]}>}}
    // Cloudflare takes 100 at a time.
    for (let n = 0; n < tags.length; n += 100) {
      const done = await cache?.purge({tags: tags.slice(n, n + 100)})
      if (done && !done.success) throw new Error(JSON.stringify(done.errors))
    }
  }

  async fetch(request: Request): Promise<Response> {
    const {props} = this.ctx
    try {
      if (props.kind === 'asset') {
        return await serveAsset(request, this.env, props.object, props.file, props.assets, props.accept)
      }
      const {searchParams} = new URL(request.url)
      const answer = await askDataset(this.env, props, '/query', {
        api: props.api, identity: null, publicOnly: true, noAccess: false, project: props.project, dataset: props.dataset,
        ...data.queryFromUrl(searchParams),
        // Never anything but published, whatever the API version's default.
        perspective: searchParams.has('perspective') ? 'published' : undefined,
      })
      const out = new Response(answer.body, answer)
      out.headers.set('cache-control', answer.ok ? 'public, max-age=3600' : 'no-store')
      return out
    } catch (error) {
      return failure(error)
    }
  }
}
