import {createHash, randomBytes} from 'node:crypto'
import sharp from 'sharp'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {V, call, freshDataset, mutate, query, until} from '../support/api.mjs'
import {png} from '../support/png.mjs'

let ds
let token
beforeAll(async () => {
  ds = await freshDataset()
  token = ds.token
})
afterAll(() => ds.drop())

const upload = (kind, bytes, search = '', type) =>
  call(`/${V}/assets/${kind}/${ds.name}?${search}`, {method: 'POST', token, body: bytes, headers: type ? {'content-type': type} : {}})
const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex')
const bytesOf = async (url, headers) => {
  const response = await fetch(url, {headers})
  return {response, bytes: new Uint8Array(await response.arrayBuffer())}
}

describe('images', () => {
  const picture = png(120, 80, (x, y) => (x < 60 ? [220, 40, 40] : [30, 60, y * 3]))
  let document

  it('stores the original and describes it', async () => {
    const done = await upload('images', picture, 'filename=two%20halves.png&title=Halves')
    expect(done.status, done.text).toBe(200)
    document = done.json.document
    const hash = sha1(picture)
    expect(document).toMatchObject({
      _id: `image-${hash}-120x80-png`, _type: 'sanity.imageAsset', originalFilename: 'two halves.png', title: 'Halves',
      mimeType: 'image/png', size: picture.length, extension: 'png',
      metadata: {dimensions: {width: 120, height: 80, aspectRatio: 1.5}, hasAlpha: false, isOpaque: true},
    })
    expect(document.metadata.lqip).toMatch(/^data:image\/png;base64,/)
    expect(document.metadata.blurHash).toMatch(/^.{28}$/)
    expect(document.metadata.palette.dominant.background).toMatch(/^#[0-9a-f]{6}$/)
    const {response, bytes} = await bytesOf(document.url)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(Buffer.compare(bytes, picture)).toBe(0)
  })

  it('keeps one copy of the same image', async () => {
    const again = await upload('images', picture, 'filename=other.png')
    expect(again.json.document).toMatchObject({_id: document._id, originalFilename: 'two halves.png'})
    expect((await query(ds.name, 'count(*[_type == "sanity.imageAsset"])', {token})).json.result).toBe(1)
  })

  it('resizes', async () => {
    const {response, bytes} = await bytesOf(`${document.url}?w=60&fm=png`)
    expect(response.status).toBe(200)
    expect(new DataView(bytes.buffer).getUint32(16)).toBe(60)
    expect(new DataView(bytes.buffer).getUint32(20)).toBe(40)
    const webp = await bytesOf(`${document.url}?w=60&auto=format`, {accept: 'image/webp,*/*'})
    expect(webp.response.headers.get('content-type')).toBe('image/webp')
    expect(webp.response.headers.get('vary')).toContain('Accept')
    expect((await bytesOf(`${document.url}?rect=500,500,10,10`)).response.status).toBe(400)
  })

  it('takes an image of more than 20 MB, and resizes it', async () => {
    // Noise does not compress: about 23 MB.
    const noise = randomBytes(3200 * 2400 * 3)
    const large = new Uint8Array(await sharp(noise, {raw: {width: 3200, height: 2400, channels: 3}}).png().toBuffer())
    expect(large.length).toBeGreaterThan(20_000_000)
    const done = await upload('images', large, 'filename=large.png')
    expect(done.status, done.text).toBe(200)
    const {document: stored} = done.json
    expect(stored).toMatchObject({_id: `image-${sha1(large)}-3200x2400-png`, size: large.length, mimeType: 'image/png'})
    expect(stored.metadata.lqip).toMatch(/^data:image\/png;base64,/)
    const whole = await bytesOf(stored.url)
    expect(sha1(whole.bytes)).toBe(sha1(large))
    const small = await bytesOf(`${stored.url}?w=320&fm=png`)
    expect(small.response.headers.get('x-image-error')).toBeNull()
    expect(new DataView(small.bytes.buffer).getUint32(16)).toBe(320)
    expect(new DataView(small.bytes.buffer).getUint32(20)).toBe(240)
  })

  it('refuses what is not an image, and makes SVG harmless', async () => {
    expect((await upload('images', new TextEncoder().encode('hello'))).status).toBe(400)
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><script>alert(1)</script></svg>')
    const done = await upload('images', svg)
    expect(done.json.document._id).toMatch(/-40x20-svg$/)
    const {response} = await bytesOf(done.json.document.url)
    expect(response.headers.get('content-security-policy')).toContain('sandbox')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('stops serving a deleted image', async () => {
    expect((await mutate(ds.name, token, [{delete: {id: document._id}}])).status).toBe(200)
    await until(async () => (await fetch(`${document.url}?w=59`)).status === 404)
    await until(async () => (await fetch(document.url)).status === 404)
  })
})

describe('files', () => {
  it('stores a file and serves it whole or in part', async () => {
    const text = new TextEncoder().encode('0123456789')
    const done = await upload('files', text, 'filename=digits.txt', 'text/plain')
    expect(done.status, done.text).toBe(200)
    const {document} = done.json
    expect(document).toMatchObject({_id: `file-${sha1(text)}-txt`, _type: 'sanity.fileAsset', mimeType: 'text/plain'})
    expect((await call(document.url)).text).toBe('0123456789')
    const part = await call(document.url, {headers: {range: 'bytes=2-4'}})
    expect([part.status, part.text, part.headers.get('content-range')]).toEqual([206, '234', 'bytes 2-4/10'])
    const saved = await call(`${document.url}?dl=`)
    expect(saved.headers.get('content-disposition')).toContain('digits.txt')
    const unchanged = await call(document.url, {headers: {'if-none-match': saved.headers.get('etag')}})
    expect(unchanged.status).toBe(304)
  })

  it('never shows an uploaded page as a page', async () => {
    const done = await upload('files', new TextEncoder().encode('<script>1</script>'), 'filename=x.html', 'text/html')
    const page = await call(done.json.document.url)
    expect(page.headers.get('content-disposition')).toContain('attachment')
  })

  it('takes a file larger than it holds in memory', async () => {
    const big = randomBytes(24_000_000)
    const done = await upload('files', new Uint8Array(big), 'filename=big.bin', 'application/octet-stream')
    expect(done.status, done.text).toBe(200)
    expect(done.json.document).toMatchObject({sha1hash: sha1(big), size: big.length})
    const {bytes} = await bytesOf(done.json.document.url)
    expect(sha1(bytes)).toBe(sha1(big))
  })
})
