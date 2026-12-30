import type {Env} from './env'
import {originAllowed} from './directory'

const EXPOSED = 'x-sanity-shard, x-sanity-request-id, retry-after, content-disposition'

/** The CORS headers for `origin`: none unless the project allows it. */
export async function corsHeaders(
  env: Env, project: string | undefined, request: Request, url: URL,
): Promise<Record<string, string>> {
  const origin = request.headers.get('origin')
  if (!origin || !project || origin === url.origin) return {vary: 'Origin'}
  const {allowed, withCredentials} = await originAllowed(env, project, origin)
  if (!allowed) return {vary: 'Origin'}
  return {
    vary: 'Origin',
    'access-control-allow-origin': origin,
    'access-control-expose-headers': EXPOSED,
    ...(withCredentials && {'access-control-allow-credentials': 'true'}),
  }
}

export async function preflight(env: Env, project: string | undefined, request: Request, url: URL) {
  const headers = await corsHeaders(env, project, request, url)
  if (!headers['access-control-allow-origin']) return new Response(null, {status: 204, headers})
  return new Response(null, {
    status: 204,
    headers: {
      ...headers,
      'access-control-allow-methods': 'GET, HEAD, POST, PUT, PATCH, DELETE',
      'access-control-allow-headers':
        request.headers.get('access-control-request-headers') ?? 'authorization, content-type',
      'access-control-max-age': '600',
    },
  })
}
