// Uploads. The original goes to R2 as it came; its document goes through the
// edit log like any other.
import {Buffer} from 'node:buffer'
import {createHash} from 'node:crypto'
import type {Call} from './call'
import type {CommitRequest} from './dataset'
import type {DatasetRow} from './directory'
import {boom} from './errors'
import {rulesFor} from './hooks'
import {type Pixels, blurHash, decodePng, encodePng, isOpaque, palette, shrink} from './media/pixels'
import {shrinkPng} from './media/png'
import {type Probe, probe} from './media/probe'

/** The Images binding fails on more than 20 MB. */
export const MAX_RESIZABLE = 20_000_000
/** Larger uploads are not held in memory. */
const MAX_BUFFERED = 20_000_000
/** Where an image says what it is; photographs can carry a lot before it. */
const HEAD = 4_000_000

/** `working` holds smaller copies of images too large to resize. */
export const assetKey = (dataset: Pick<DatasetRow, 'object'>, kind: 'images' | 'files' | 'working', name: string) =>
  `${dataset.object}/${kind}/${name}`

const hexOf = (digest: ArrayBuffer) => Buffer.from(digest).toString('hex')

export async function upload(call: Call): Promise<Response> {
  const who = await call.need('editor')
  const dataset = await call.dataset()
  const isImage = call.params.kind === 'images'
  if (!call.request.body) throw boom(400, 'The request has no body')
  const stored = isImage ? await storeImage(call, dataset) : await storeFile(call, dataset)
  const {id, name, sha1, extension, mime, size, metadata} = stored
  const kind = isImage ? 'images' : 'files'
  const path = `${kind}/${call.project.id}/${dataset.name}/${name}`
  const text = (param: string) => call.query.get(param) ?? undefined
  const source = text('sourceId') ?? text('sourceName') ?? text('sourceUrl')
  const document = {
    _id: id,
    _type: isImage ? 'sanity.imageAsset' : 'sanity.fileAsset',
    assetId: sha1,
    extension,
    metadata,
    mimeType: mime,
    originalFilename: text('filename'),
    path,
    sha1hash: sha1,
    size,
    uploadId: crypto.randomUUID().replaceAll('-', ''),
    url: `${call.url.origin}/${path}`,
    label: text('label'),
    title: text('title'),
    description: text('description'),
    creditLine: text('creditLine'),
    source: source === undefined ? undefined : {id: text('sourceId'), name: text('sourceName'), url: text('sourceUrl')},
  }
  const request: CommitRequest = {
    ...(await call.reader(dataset)),
    body: JSON.stringify({mutations: [{createIfNotExists: document}]}),
    actions: false, author: who.id, returnIds: true, returnDocuments: true, autoGenerateArrayKeys: false, dryRun: false,
    hooks: await rulesFor(call.env, call.project.id, dataset),
  }
  const answer = await call.ask(dataset, '/commit', request)
  if (!answer.ok) return answer
  const {results} = (await answer.json()) as {results: {document?: unknown}[]}
  // Uploaded before: the document that is already there.
  let saved = results[0]?.document
  if (!saved) {
    const found = await call.ask(dataset, '/doc', {ids: [id], caller: await call.reader(dataset)})
    saved = ((await found.json()) as {documents: unknown[]}).documents[0]
  }
  return Response.json({document: saved})
}

interface Stored {
  id: string
  name: string
  sha1: string
  extension: string
  mime: string
  size: number
  metadata?: Record<string, unknown>
}

async function readAtMost(call: Call, max: number, what: string): Promise<Uint8Array> {
  const refuse = () => boom(413, `${what} can be at most ${Math.round(max / 1e6)} MB`)
  if (Number(call.request.headers.get('content-length') ?? 0) > max) throw refuse()
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of call.request.body as ReadableStream<Uint8Array>) {
    size += part.length
    if (size > max) throw refuse()
    parts.push(part)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

async function storeImage(call: Call, dataset: DatasetRow): Promise<Stored> {
  if (Number(call.request.headers.get('content-length') ?? 0) > MAX_BUFFERED) return storeLargeImage(call, dataset)
  const bytes = await readAtMost(call, MAX_BUFFERED, 'An image sent without its length')
  const facts = await imageFacts(call, bytes)
  const digest = await crypto.subtle.digest('SHA-1', bytes as Uint8Array<ArrayBuffer>)
  const result = storedImage(hexOf(digest), bytes.length, facts)
  await call.env.MEDIA.put(assetKey(dataset, 'images', result.name), bytes, {sha1: digest, httpMetadata: {contentType: facts.mime}})
  return {...result, metadata: await imageMetadata(call, bytes, facts)}
}

async function imageFacts(call: Call, bytes: Uint8Array): Promise<Probe> {
  const facts = probe(bytes)
  if (!facts) throw boom(400, 'This is not an image this server supports')
  if (facts.width && facts.height) return facts
  const info = await call.env.IMAGES.info(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream()).catch(() => undefined)
  if (!info || !('width' in info)) throw boom(422, 'The size of this image could not be read')
  return {...facts, width: info.width, height: info.height}
}

function storedImage(sha1: string, size: number, {format: extension, mime, width, height}: Probe): Stored {
  const name = `${sha1}-${width}x${height}.${extension}`
  return {id: `image-${sha1}-${width}x${height}-${extension}`, name, sha1, extension, mime, size}
}

/** Stores the original untouched, and a smaller copy to resize from. */
async function storeLargeImage(call: Call, dataset: DatasetRow): Promise<Stored> {
  const {MEDIA} = call.env
  return throughTemporary(call, dataset, async (temporary, sha1, size) => {
    const head = await MEDIA.get(temporary, {range: {offset: 0, length: HEAD}})
    if (!head) throw boom(500, 'The upload was lost')
    const facts = await imageFacts(call, new Uint8Array(await head.arrayBuffer()))
    const result = storedImage(sha1, size, facts)
    await copyObject(MEDIA, temporary, assetKey(dataset, 'images', result.name), sha1, facts.mime)
    const working = await workingCopy(call, assetKey(dataset, 'images', result.name), size, facts)
    if (working) {
      const {bytes, width, height} = working
      await MEDIA.put(assetKey(dataset, 'working', result.name), bytes, {
        httpMetadata: {contentType: 'image/png'}, customMetadata: {width: String(width), height: String(height)},
      })
    }
    return {...result, metadata: await imageMetadata(call, working?.bytes, facts)}
  })
}

async function workingCopy(call: Call, key: string, size: number, {format, hasAlpha, animated}: Probe) {
  // Nothing here can decode the other formats.
  if (format !== 'png' || animated) return undefined
  try {
    const original = await call.env.MEDIA.get(key)
    if (!original) return undefined
    // A quarter of the pixels take about a quarter of the bytes.
    const made = await shrinkPng(original.body, Math.ceil(Math.sqrt(size / (MAX_RESIZABLE * 0.75))), hasAlpha)
    if (made.bytes.length <= MAX_RESIZABLE) return made
    console.warn('the working copy is too large as well', key, made.bytes.length)
  } catch (error) {
    // The upload is worth more than its smaller sizes.
    console.warn('no working copy for a large image', key, String(error))
  }
  return undefined
}

/** `bytes`: the image or a smaller copy; none when neither can be resized. */
async function imageMetadata(call: Call, bytes: Uint8Array | undefined, facts: Probe): Promise<Record<string, unknown>> {
  const {width, height, hasAlpha} = facts
  const base = {
    _type: 'sanity.imageMetadata',
    dimensions: {_type: 'sanity.imageDimensions', aspectRatio: width / height, height, width},
    hasAlpha,
  }
  if (!bytes) return base
  let sample: Pixels
  try {
    if (facts.format === 'svg') return {...base, isOpaque: false}
    const small = await call.env.IMAGES.input(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream())
      .transform({width: 100, height: 100, fit: 'scale-down'})
      .output({format: 'image/png', anim: false})
    sample = await decodePng(new Uint8Array(await small.response().arrayBuffer()))
  } catch (error) {
    // The upload is worth more than its placeholder.
    console.warn('no preview for an image', facts.format, String(error))
    return base
  }
  const tiny = shrink(sample, 20)
  const lqip = Buffer.from(await encodePng(tiny)).toString('base64')
  return {
    ...base,
    isOpaque: !hasAlpha || isOpaque(sample.data),
    lqip: `data:image/png;base64,${lqip}`,
    blurHash: blurHash(shrink(sample, 32)),
    palette: palette(sample),
  }
}

/** The name after the last dot of the file name, else what the type says. */
function fileExtension(filename: string | null, mime: string): string {
  const named = /\.([a-z0-9]{1,16})$/i.exec(filename ?? '')?.[1]
  const typed = /^[^/]+\/(?:x-)?([a-z0-9]{1,16})(?:\+|$)/i.exec(mime)?.[1]
  return (named ?? (typed === 'octet' ? undefined : typed) ?? 'bin').toLowerCase()
}

async function storeFile(call: Call, dataset: DatasetRow): Promise<Stored> {
  const mime = (call.request.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!.trim().toLowerCase()
  const extension = fileExtension(call.query.get('filename'), mime)
  const {MEDIA} = call.env
  const length = Number(call.request.headers.get('content-length') ?? NaN)
  const stored = (sha1: string, size: number): Stored => ({
    id: `file-${sha1}-${extension}`, name: `${sha1}.${extension}`, sha1, extension, mime, size,
  })
  if (!(length > MAX_BUFFERED)) {
    const bytes = await readAtMost(call, MAX_BUFFERED, 'A file sent without its length')
    const digest = await crypto.subtle.digest('SHA-1', bytes as Uint8Array<ArrayBuffer>)
    const result = stored(hexOf(digest), bytes.length)
    await MEDIA.put(assetKey(dataset, 'files', result.name), bytes, {sha1: digest, httpMetadata: {contentType: mime}})
    return result
  }
  return throughTemporary(call, dataset, async (temporary, sha1, size) => {
    const result = stored(sha1, size)
    await copyObject(MEDIA, temporary, assetKey(dataset, 'files', result.name), sha1, mime)
    return result
  })
}

/**
 * An asset's name depends on its content, so a large one is first stored under
 * a temporary name while it is hashed; `finish` gives it its place.
 */
async function throughTemporary(
  call: Call, dataset: DatasetRow, finish: (temporary: string, sha1: string, size: number) => Promise<Stored>,
): Promise<Stored> {
  const {MEDIA} = call.env
  const length = Number(call.request.headers.get('content-length'))
  const temporary = `${dataset.object}/uploads/${crypto.randomUUID()}`
  const hash = createHash('sha1')
  const hashing = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hash.update(chunk)
      controller.enqueue(chunk)
    },
  })
  const fixed = new FixedLengthStream(length)
  try {
    await Promise.all([
      (call.request.body as ReadableStream<Uint8Array>).pipeThrough(hashing).pipeTo(fixed.writable),
      MEDIA.put(temporary, fixed.readable),
    ])
    return await finish(temporary, hash.digest('hex'), length)
  } finally {
    call.ctx.waitUntil(MEDIA.delete(temporary))
  }
}

async function copyObject(bucket: R2Bucket, from: string, to: string, sha1: string, contentType: string): Promise<void> {
  const copy = await bucket.get(from)
  if (!copy) throw boom(500, 'The upload was lost')
  await bucket.put(to, copy.body, {sha1, httpMetadata: {contentType}})
}

/** After an asset document changed, its cached files are looked at again. */
export function afterAssetChanges(call: Call, dataset: DatasetRow, answer: Response): Response {
  const changed = answer.headers.get('x-assets-changed')
  if (!changed) return answer
  const out = new Response(answer.body, answer)
  out.headers.delete('x-assets-changed')
  const tags = changed.split(',').map((id) => assetTag(dataset, id))
  // Only the entry point that filled a cache can empty it.
  const {exports} = call.ctx as unknown as {exports: {Cached(options: {props: object}): {forget(tags: string[]): Promise<void>}}}
  call.ctx.waitUntil(
    exports.Cached({props: {}}).forget(tags).catch((error: unknown) => console.error('purge failed', String(error))),
  )
  return out
}

export const assetTag = (dataset: Pick<DatasetRow, 'object'>, id: string) => `${dataset.object}:${id}`
