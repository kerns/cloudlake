// What the pictures really look like. The colour of each pixel of the test
// picture says where it was, so an answer shows which part was kept.
//
// Cloudflare's local stand-in leaves out cropping, padding and effects, so
// these run against a deployed server only (`npm run test:deployed`). The
// arithmetic behind them is tested everywhere in tests/unit/plan.test.ts.
import {randomBytes} from 'node:crypto'
import sharp from 'sharp'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {V, call, deployed, freshDataset} from '../support/api.mjs'

const [W, H] = [400, 300]
const pixels = Buffer.alloc(W * H * 3)
for (let y = 0, at = 0; y < H; y++) for (let x = 0; x < W; x++) pixels.set([Math.round((x * 255) / (W - 1)), Math.round((y * 255) / (H - 1)), 128], (at++) * 3)
const raw = () => sharp(pixels, {raw: {width: W, height: H, channels: 3}})

let ds
let url
const upload = async (body, name) => {
  const done = await call(`/${V}/assets/images/${ds.name}?filename=${name}`, {method: 'POST', token: ds.token, body: new Uint8Array(body)})
  expect(done.status).toBe(200)
  return done.json.document
}

/** The answer as pixels, with where in the original each corner came from. */
async function seen(address) {
  const response = await fetch(address)
  const bytes = Buffer.from(await response.arrayBuffer())
  expect(response.status, bytes.toString('utf8', 0, 200)).toBe(200)
  expect(response.headers.get('x-image-error')).toBeNull()
  const {data, info} = await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject: true})
  const at = (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)]
  const place = (x, y) => {
    const [r, g] = at(x, y)
    return [(r * (W - 1)) / 255, (g * (H - 1)) / 255]
  }
  return {type: response.headers.get('content-type'), length: bytes.length, width: info.width, height: info.height, at, place}
}
const near = (got, want, by = 6) => got.forEach((value, n) => expect(Math.abs(value - want[n]), `${got} is not ${want}`).toBeLessThanOrEqual(by))

describe.runIf(deployed)('image URLs', () => {
  beforeAll(async () => {
    ds = await freshDataset()
    url = (await upload(await raw().png().toBuffer(), 'gradient.png')).url
  })
  afterAll(() => ds?.drop())

  // Query, size, and where the top left and bottom right corners came from.
  it.each([
    ['w=200', 200, 150, [0, 0], [399, 299]],
    ['w=100&dpr=2', 200, 150, [0, 0], [399, 299]],
    ['w=800&fit=max', 400, 300, [0, 0], [399, 299]],
    ['w=600', 600, 450, [0, 0], [399, 299]],
    ['w=200&h=200&fit=crop', 200, 200, [50, 0], [349, 299]],
    ['w=200&h=200&fit=crop&crop=left', 200, 200, [0, 0], [299, 299]],
    ['w=200&h=50&fit=crop&crop=bottom', 200, 50, [0, 200], [399, 299]],
    ['w=100&h=200&fit=crop&crop=focalpoint&fp-x=0.75&fp-y=0.5', 100, 200, [225, 0], [374, 299]],
    ['rect=100,50,200,100', 200, 100, [100, 50], [299, 149]],
    ['rect=100,50,200,100&w=100', 100, 50, [100, 50], [299, 149]],
    ['rect=100,50,200,100&w=80&h=80&fit=crop', 80, 80, [150, 50], [249, 149]],
    ['w=200&h=50&fit=scale', 200, 50, [0, 0], [399, 299]],
    ['or=90', 300, 400, [0, 299], [399, 0]],
    ['or=180', 400, 300, [399, 299], [0, 0]],
    ['or=90&w=100&h=100&fit=crop&crop=top', 100, 100, [0, 299], [299, 0]],
    ['flip=h', 400, 300, [399, 0], [0, 299]],
    ['rect=0,0,100,100&flip=h', 100, 100, [99, 0], [0, 99]],
  ])('%s', async (search, width, height, first, last) => {
    const image = await seen(`${url}?${search}&fm=png`)
    expect([image.width, image.height]).toEqual([width, height])
    near(image.place(0, 0), first)
    near(image.place(width - 1, height - 1), last)
  })

  it('pads with the background asked for', async () => {
    const image = await seen(`${url}?w=200&h=200&fit=fill&bg=ff0000&fm=png`)
    expect([image.width, image.height]).toEqual([200, 200])
    near(image.at(100, 5), [255, 0, 0, 255], 2)
    near(image.at(100, 195), [255, 0, 0, 255], 2)
    near(image.place(0, 25), [0, 0], 8)
    near(image.place(199, 174), [399, 299], 8)
  })

  it('changes format and quality', async () => {
    for (const [fm, type] of [['jpg', 'image/jpeg'], ['webp', 'image/webp'], ['avif', 'image/avif'], ['png', 'image/png']]) {
      const image = await seen(`${url}?w=200&fm=${fm}`)
      expect(image).toMatchObject({type, width: 200, height: 150})
      near(image.place(100, 75), [200, 150], 12)
    }
    const [low, high] = [await seen(`${url}?fm=jpg&q=10`), await seen(`${url}?fm=jpg&q=95`)]
    expect(low.length).toBeLessThan(high.length)
  })

  it('takes away colour, and blurs', async () => {
    const grey = await seen(`${url}?w=200&sat=-100&fm=png`)
    const [r, g, b] = grey.at(180, 20)
    near([r, g, b], [r, r, r], 3)
    await seen(`${url}?w=200&blur=50&fm=png`)
    await seen(`${url}?w=200&sharp=20&fm=png`)
  })

  it('describes a picture as JSON', async () => {
    const {status, json} = await call(`${url}?fm=json`)
    expect(status).toBe(200)
    expect(json).toMatchObject({'Content-Type': 'image/png', PixelWidth: W, PixelHeight: H})
  })

  it('turns a photo the way the camera was held, before cutting', async () => {
    // Stored lying down, with a note that it should be turned a quarter right.
    const lying = await raw().rotate(270).jpeg({quality: 95}).withMetadata({orientation: 6}).toBuffer()
    const document = await upload(lying, 'photo.jpg')
    expect(document.metadata.dimensions).toMatchObject({width: W, height: H})
    const whole = await seen(`${document.url}?w=200&fm=png`)
    expect([whole.width, whole.height]).toEqual([200, 150])
    near(whole.place(0, 0), [0, 0], 8)
    near(whole.place(199, 149), [399, 299], 8)
    const part = await seen(`${document.url}?rect=100,50,200,100&fm=png`)
    expect([part.width, part.height]).toEqual([200, 100])
    near(part.place(0, 0), [100, 50], 8)
    near(part.place(199, 99), [299, 149], 8)
  })

  it('keeps transparency, and an animation', async () => {
    const clear = await upload(await sharp({create: {width: 40, height: 40, channels: 4, background: {r: 255, g: 0, b: 0, alpha: 0}}}).png().toBuffer(), 'clear.png')
    expect((await seen(`${clear.url}?w=20`)).at(10, 10)[3]).toBe(0)
    near((await seen(`${clear.url}?w=20&fm=jpg`)).at(10, 10), [255, 255, 255, 255], 3)
    const frames = await sharp(Buffer.concat([Buffer.alloc(40 * 40 * 3, 0), Buffer.alloc(40 * 40 * 3, 255)]), {raw: {width: 40, height: 80, channels: 3, pageHeight: 40}}).gif({delay: [100, 100]}).toBuffer()
    const moving = await upload(frames, 'moving.gif')
    const bytes = Buffer.from(await (await fetch(`${moving.url}?w=20`)).arrayBuffer())
    expect((await sharp(bytes, {animated: true}).metadata()).pages).toBe(2)
  })

  it('cuts the right part out of an image too large for the resizer', async () => {
    const [width, height] = [3200, 2400]
    const noisy = randomBytes(width * height * 3)
    for (let y = 0, at = 0; y < height; y++) {
      for (let x = 0; x < width; x++, at += 3) {
        // Noise around the colour that says where the pixel is.
        noisy[at] = Math.round((x * 191) / (width - 1)) + (noisy[at] >> 2)
        noisy[at + 1] = Math.round((y * 191) / (height - 1)) + (noisy[at + 1] >> 2)
      }
    }
    const large = await sharp(noisy, {raw: {width, height, channels: 3}}).png({compressionLevel: 0}).toBuffer()
    expect(large.length).toBeGreaterThan(20_000_000)
    const {url: address} = await upload(large, 'large.png')
    const cut = await seen(`${address}?rect=800,600,1600,1200&w=100&fm=png`)
    expect([cut.width, cut.height]).toEqual([100, 75])
    const mean = (value, span) => 32 + (value * 191) / (span - 1)
    near(cut.at(0, 0).slice(0, 2), [mean(808, width), mean(608, height)], 8)
    near(cut.at(99, 74).slice(0, 2), [mean(2391, width), mean(1791, height)], 8)
  })
})
