import sharp from 'sharp'
import {describe, expect, it} from 'vitest'
import {readPng, shrinkPng} from '../../packages/server/src/media/png'

const [W, H] = [61, 43]
const pixels = (channels: 1 | 2 | 3 | 4) => Buffer.from(Array.from({length: W * H * channels}, (_, i) => (i * 7 + (i % 5) * 31 + (i >> 6)) & 255))
const image = (channels: 1 | 2 | 3 | 4) => sharp(pixels(channels), {raw: {width: W, height: H, channels}})
/** In pieces of odd sizes, as they come over a network. */
const streamed = (bytes: Uint8Array) => {
  let at = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close()
      controller.enqueue(bytes.subarray(at, (at += 97)))
    },
  })
}
const rgba = async (bytes: Uint8Array) => new Uint8Array(await sharp(bytes).ensureAlpha().toColourspace('srgb').raw().toBuffer())
async function read(bytes: Uint8Array) {
  const {header, rows} = await readPng(streamed(bytes))
  const out: number[] = []
  for await (const row of rows) out.push(...row)
  return {header, data: Uint8Array.from(out)}
}

describe('PNG', () => {
  it.each([
    ['grey', () => image(1).toColourspace('b-w').png({adaptiveFiltering: true})],
    ['colour, every filter', () => image(3).png({adaptiveFiltering: true})],
    ['colour with alpha', () => image(4).png({adaptiveFiltering: true})],
    ['palette', () => image(3).png({palette: true, colours: 200})],
    ['palette of 4 colours', () => image(3).png({palette: true, colours: 4})],
    ['16 bits', () => image(3).toColourspace('rgb16').png()],
  ])('reads %s', async (_, make) => {
    const bytes = new Uint8Array(await make().toBuffer())
    const {header, data} = await read(bytes)
    expect(header).toMatchObject({width: W, height: H})
    expect(data).toEqual(await rgba(bytes))
  })

  it('refuses what is cut off', async () => {
    const bytes = new Uint8Array(await image(3).png().toBuffer())
    await expect(read(bytes.subarray(0, bytes.length >> 1))).rejects.toThrow()
  })

  it.each([[3, false], [4, true]] as const)('averages squares, %i channels', async (channels, alpha) => {
    const opaque = pixels(channels)
    if (alpha) for (let i = 3; i < opaque.length; i += 4) opaque[i] = 255
    const bytes = new Uint8Array(await sharp(opaque, {raw: {width: W, height: H, channels}}).png().toBuffer())
    const small = await shrinkPng(streamed(bytes), 2, alpha)
    expect([small.width, small.height]).toEqual([31, 22])
    const made = await sharp(small.bytes).raw().toBuffer({resolveWithObject: true})
    expect(made.info).toMatchObject({width: 31, height: 22, channels})
    for (const [x, y] of [[0, 0], [13, 9], [30, 21]] as const) {
      const square = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => [x * 2 + dx!, y * 2 + dy!]).filter(([sx, sy]) => sx! < W && sy! < H)
      for (let c = 0; c < channels; c++) {
        const mean = square.reduce((sum, [sx, sy]) => sum + opaque[(sy! * W + sx!) * channels + c]!, 0) / square.length
        expect(made.data[(y * 31 + x) * channels + c]).toBe(Math.round(mean))
      }
    }
  })

  it('keeps the colour profile', async () => {
    const bytes = new Uint8Array(await image(3).withIccProfile('p3').png().toBuffer())
    const small = await shrinkPng(streamed(bytes), 2, false)
    expect((await sharp(small.bytes).metadata()).icc).toBeDefined()
  })
})
