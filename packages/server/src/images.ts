// Serving originals and resized images, at the paths the image URL builders
// make: /images/<project>/<dataset>/<hash>-<w>x<h>.<ext> and /files/….
import {MAX_RESIZABLE, assetKey, assetTag} from './assets'
import {askDataset} from './call'
import type {Env} from './env'
import {boom} from './errors'
import {type Format, ImageParamError, type Plan, chooseFormat, isPlain, planImage, quality} from './media/plan'

const FOREVER = 'public, max-age=31536000, immutable'
const MIME: Record<Exclude<Format, 'json'>, 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif' | 'image/gif'> = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif',
}
// A file someone uploaded must never run as a page of this server.
const SAFE = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  'cross-origin-resource-policy': 'cross-origin',
  'access-control-allow-origin': '*',
}
const INLINE = /^(image\/|video\/|audio\/|font\/|text\/plain|application\/(pdf|json))/

export interface AssetPath {
  kind: 'images' | 'files'
  name: string
  id: string
  extension: string
  width?: number
  height?: number
}

/** The asset a path names, vanity name removed. */
export function assetOf(kind: string, file: string): AssetPath {
  const [name = ''] = file.split('/')
  const image = /^([0-9a-f]{40})-(\d+)x(\d+)\.([a-z0-9]+)$/.exec(name)
  if (kind === 'images' && image) {
    const [, sha1, width, height, extension] = image as unknown as [string, string, string, string, string]
    return {kind, name, extension, id: `image-${sha1}-${width}x${height}-${extension}`, width: Number(width), height: Number(height)}
  }
  const other = /^([0-9a-f]{40})\.([a-z0-9]+)$/.exec(name)
  if (kind === 'files' && other) return {kind, name, extension: other[2]!, id: `file-${other[1]}-${other[2]}`}
  throw boom(404, 'Asset not found')
}

/** The cacheable part: runs only when the edge does not have the answer. */
export async function serveAsset(
  request: Request, env: Env, object: string, file: string, kind: string, accept: string,
): Promise<Response> {
  const {searchParams: query} = new URL(request.url)
  const asset = assetOf(kind, file)
  const headers = new Headers({
    ...SAFE, 'cache-control': FOREVER, 'cache-tag': assetTag({object}, asset.id), etag: `"${asset.name}"`,
  })
  const known = await askDataset(env, {object}, '/doc', {ids: [asset.id], caller: {noAccess: false, publicOnly: false}})
  const {documents} = (await known.json()) as {documents: {originalFilename?: string}[]}
  if (documents.length === 0) throw boom(404, 'Asset not found')

  const download = query.get('dl')
  if (download !== null) {
    const name = download || documents[0]!.originalFilename || asset.name
    headers.set('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
  }
  const key = assetKey({object}, asset.kind, asset.name)
  const resizable = asset.kind === 'images' && !['svg', 'heic', 'tiff'].includes(asset.extension)
  if (!resizable || isPlain(query)) return original(request, env, key, headers, asset)

  const source = {width: asset.width!, height: asset.height!}
  let plan: Plan
  try {
    plan = planImage(query, source)
  } catch (error) {
    if (error instanceof ImageParamError) throw boom(400, error.message)
    throw error
  }
  const {format} = chooseFormat(query, asset.extension, accept)
  const stored = await env.MEDIA.get(key)
  if (!stored) throw boom(404, 'Asset not found')
  if (format === 'json') {
    await stored.body.cancel()
    return Response.json(
      {'Content-Type': stored.httpMetadata?.contentType, 'Content-Length': stored.size, PixelWidth: source.width, PixelHeight: source.height},
      {headers},
    )
  }
  try {
    let body = stored.body
    if (stored.size > MAX_RESIZABLE) {
      await stored.body.cancel()
      const working = await env.MEDIA.get(assetKey({object}, 'working', asset.name))
      if (!working) throw new Error('too large to resize')
      body = working.body
      plan = planFor(plan, source, working.customMetadata!)
    }
    const made = await transform(env, body, plan, format, quality(query, format), query.get('frame') === '1')
    headers.delete('etag')
    return made.response({headers})
  } catch (error) {
    console.error('image transformation failed', asset.name, String(error))
    // Showing the original beats showing nothing, but not for a year.
    headers.set('cache-control', 'public, max-age=60')
    headers.set('x-image-error', `not-resized; ${String(error).replace(/[^\x20-\x7e]/g, ' ').slice(0, 200)}`)
    return original(request, env, key, headers, asset)
  }
}

/** `plan` for a smaller copy of the same picture; only the crop is in its pixels. */
function planFor(plan: Plan, source: {width: number; height: number}, copy: Record<string, string>): Plan {
  if (!plan.crop) return plan
  const {left, top, width, height} = plan.crop
  const [across, down] = [Number(copy.width) / source.width, Number(copy.height) / source.height]
  const [x, y] = [Math.round(left * across), Math.round(top * down)]
  return {
    ...plan,
    crop: {
      left: Math.min(x, Number(copy.width) - 1),
      top: Math.min(y, Number(copy.height) - 1),
      width: Math.max(1, Math.round((left + width) * across) - x),
      height: Math.max(1, Math.round((top + height) * down) - y),
    },
  }
}

function transform(
  env: Env, body: ReadableStream<Uint8Array>, plan: Plan, format: Exclude<Format, 'json'>, q: number | undefined, still: boolean,
) {
  let image = env.IMAGES.input(body)
  const {crop, rotate, flip, resize, canvas, offset, background} = plan
  const fills = canvas.width !== resize.width || canvas.height !== resize.height
  // Each step sees the result of the one before.
  if (crop) image = image.transform({trim: crop} as unknown as ImageTransform)
  if (rotate) image = image.transform({rotate})
  if (flip) image = image.transform({flip})
  image = image.transform({...resize, fit: 'squeeze'})
  if (plan.blur || plan.sharpen || plan.saturation !== undefined) {
    image = image.transform({
      ...(plan.blur && {blur: Math.min(250, Math.max(1, plan.blur / 8))}),
      ...(plan.sharpen && {sharpen: plan.sharpen / 10}),
      ...(plan.saturation !== undefined && {saturation: plan.saturation}),
    })
  }
  const flat = background ?? (format === 'jpg' ? '#ffffff' : undefined)
  if (fills) {
    const [right, bottom] = [canvas.width - resize.width - offset.left, canvas.height - resize.height - offset.top]
    image = image.transform({
      border: {left: offset.left, top: offset.top, right, bottom, color: flat ?? 'rgba(0,0,0,0)'},
    } as ImageTransform)
  }
  if (flat) image = image.transform({background: flat})
  return image.output({format: MIME[format], ...(q !== undefined && {quality: q}), ...((format === 'gif' || format === 'webp') && {anim: !still})})
}

async function original(request: Request, env: Env, key: string, headers: Headers, asset: AssetPath): Promise<Response> {
  const object = await env.MEDIA.get(key, {onlyIf: request.headers, range: request.headers})
  if (!object) throw boom(404, 'Asset not found')
  const mime = object.httpMetadata?.contentType ?? 'application/octet-stream'
  headers.set('content-type', /^text\//.test(mime) ? `${mime}; charset=utf-8` : mime)
  headers.set('accept-ranges', 'bytes')
  if (asset.kind === 'files' && !INLINE.test(mime) && !headers.has('content-disposition')) {
    headers.set('content-disposition', 'attachment')
  }
  headers.set('etag', object.httpEtag)
  // Lets the standard export tool check what it downloaded.
  headers.set('x-sanity-sha1', asset.name.slice(0, 40))
  if (!('body' in object)) return new Response(null, {status: 304, headers})
  const range = object.range as {offset?: number; length?: number; suffix?: number} | undefined
  if (request.headers.has('range') && range) {
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0)
    const length = range.suffix ?? range.length ?? object.size - offset
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${object.size}`)
    headers.set('content-length', String(length))
    return new Response(object.body, {status: 206, headers})
  }
  headers.set('content-length', String(object.size))
  return new Response(object.body, {headers})
}
