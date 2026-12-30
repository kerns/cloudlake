// Preview mode: pages made from drafts, for people who come from the Studio.
import {validatePreviewUrl} from '@sanity/preview-url-secret'

const HOURS = 12
const encoder = new TextEncoder()
const key = (env) => crypto.subtle.importKey('raw', encoder.encode(env.API_READ_TOKEN), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify'])
const cookie = (request, name) => new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(request.headers.get('cookie') ?? '')?.[1]
// `None` because the Studio shows this site in a frame, perhaps from another address.
const set = (name, value, seconds, more = '') => `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; SameSite=None; Partitioned${more}`

/** What to show and the Studio it is for, or nothing for an ordinary visitor. */
export async function previewOf(request, env) {
  const [, until, signature, from] = /^(\d+)\.([^.]+)\.(.+)$/.exec(cookie(request, 'preview') ?? '') ?? []
  if (!env.API_READ_TOKEN || !signature || !(Number(until) > Date.now())) return undefined
  let bytes
  try {
    bytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0))
  } catch {
    return undefined
  }
  if (!(await crypto.subtle.verify('HMAC', await key(env), bytes, encoder.encode(`preview ${until} ${from}`)))) return undefined
  const wanted = (cookie(request, 'perspective') ?? '').split(',').filter((name) => /^[A-Za-z0-9_-]+$/.test(name) && name !== 'raw')
  return {perspective: wanted.length > 1 ? wanted : (wanted[0] ?? 'drafts'), studio: from}
}

/**
 * The Studio opens /preview/enable with a secret it has just saved in the
 * dataset, together with its own address. Whoever has that secret can see
 * drafts here for some hours, and that Studio can show this site in its frame.
 */
export async function enable(request, env, client) {
  if (!env.API_READ_TOKEN) return new Response('This site has no API_READ_TOKEN, so it cannot show drafts.\n', {status: 501})
  const {isValid, redirectTo = '/', studioPreviewPerspective, studioOrigin = ''} = await validatePreviewUrl(client.withConfig({token: env.API_READ_TOKEN}), request.url)
  if (!isValid || !/^https?:/.test(studioOrigin)) return new Response('This preview link is not valid any more. Open the preview from the Studio again.\n', {status: 401})
  const until = Date.now() + HOURS * 3_600_000
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await key(env), encoder.encode(`preview ${until} ${studioOrigin}`)))
  // Only ever to a page of this site.
  const {pathname, search, hash} = new URL(redirectTo, request.url)
  const headers = new Headers({location: pathname.replace(/^\/+/, '/') + search + hash, 'cache-control': 'no-store'})
  headers.append('set-cookie', set('preview', `${until}.${btoa(String.fromCharCode(...signature))}.${studioOrigin}`, HOURS * 3600, '; HttpOnly'))
  headers.append('set-cookie', set('perspective', studioPreviewPerspective ?? 'drafts', HOURS * 3600))
  return new Response(null, {status: 307, headers})
}

export function disable() {
  const headers = new Headers({location: '/', 'cache-control': 'no-store'})
  for (const name of ['preview', 'perspective']) headers.append('set-cookie', set(name, '', 0))
  return new Response(null, {status: 303, headers})
}
