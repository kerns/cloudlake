// Reading and writing PNGs row by row, so a picture never has to fit in
// memory whole.
export interface PngHeader {
  width: number
  height: number
  /** The chunks that say what the colours mean, as they came. */
  colour: Uint8Array[]
}

type Body = ReadableStream<Uint8Array>

/** Hands out exactly as many bytes as asked for. */
class Bytes {
  private readonly from: ReadableStreamDefaultReader<Uint8Array>
  private held: Uint8Array = new Uint8Array()

  constructor(stream: Body) {
    this.from = stream.getReader()
  }

  private async fill(): Promise<void> {
    if (this.held.length) return
    const {done, value} = await this.from.read()
    if (done) throw new Error('The PNG ends too early')
    this.held = value
  }

  /** What is at hand, `most` bytes at most. */
  async some(most: number): Promise<Uint8Array> {
    await this.fill()
    const out = this.held.subarray(0, most)
    this.held = this.held.subarray(out.length)
    return out
  }

  async into(out: Uint8Array): Promise<Uint8Array> {
    for (let at = 0; at < out.length; ) {
      const part = await this.some(out.length - at)
      out.set(part, at)
      at += part.length
    }
    return out
  }

  take = (length: number) => this.into(new Uint8Array(length))
  close = () => this.from.cancel().catch(() => {})
}

/** The rows of a non-interlaced PNG as 8-bit RGBA. A row is reused for the next. */
export async function readPng(stream: Body): Promise<{header: PngHeader; rows: AsyncGenerator<Uint8Array>}> {
  const source = new Bytes(stream)
  await source.take(8)
  let [ihdr, palette, transparency]: (Uint8Array | undefined)[] = []
  const colour: Uint8Array[] = []
  let first = 0
  while (!first) {
    const head = await source.take(8)
    const length = new DataView(head.buffer).getUint32(0)
    const name = String.fromCharCode(...head.subarray(4))
    if (name === 'IDAT') {
      first = length
      break
    }
    if (name === 'IEND') throw new Error('The PNG has no picture')
    const rest = await source.take(length + 4)
    const body = rest.subarray(0, length)
    if (name === 'IHDR') ihdr = body
    else if (name === 'PLTE') palette = body
    else if (name === 'tRNS') transparency = body
    else if (['iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP'].includes(name)) colour.push(new Uint8Array([...head, ...rest]))
  }
  if (!ihdr) throw new Error('The PNG has no header')
  const view = new DataView(ihdr.buffer, ihdr.byteOffset)
  const [width, height] = [view.getUint32(0), view.getUint32(4)]
  const [depth, type, interlace] = [ihdr[8]!, ihdr[9]!, ihdr[12]!]
  const channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[type]
  if (interlace || !channels || (depth < 8 && type !== 3) || (type === 3 && !palette)) {
    throw new Error(`PNG depth ${depth}, type ${type}, interlace ${interlace}`)
  }

  const inflate = new DecompressionStream('deflate')
  const feed = async () => {
    const to = inflate.writable.getWriter()
    try {
      for (let left = first; ; ) {
        while (left > 0) {
          const part = await source.some(left)
          left -= part.length
          await to.write(part.slice())
        }
        await source.take(4)
        const head = await source.take(8)
        if (String.fromCharCode(...head.subarray(4)) !== 'IDAT') break
        left = new DataView(head.buffer).getUint32(0)
      }
      await to.close()
    } catch (error) {
      await to.abort(error).catch(() => {})
    } finally {
      await source.close()
    }
  }

  async function* rows(): AsyncGenerator<Uint8Array> {
    const feeding = feed()
    const raw = new Bytes(inflate.readable as Body)
    const bits = channels! * depth
    const step = Math.max(1, bits >> 3)
    const stride = Math.ceil((width * bits) / 8)
    let [line, above] = [new Uint8Array(stride + 1), new Uint8Array(stride + 1)]
    const out = new Uint8Array(width * 4)
    try {
      for (let y = 0; y < height; y++) {
        await raw.into(line)
        unfilter(line, above, step)
        toRgba(line, out, {width, depth, type, channels: channels!, palette, transparency})
        yield out
        ;[line, above] = [above, line]
      }
    } finally {
      await raw.close()
      await feeding
    }
  }
  return {header: {width, height, colour}, rows: rows()}
}

/** Undoes the filter named by the first byte; both lines start with it. */
function unfilter(line: Uint8Array, above: Uint8Array, step: number): void {
  const filter = line[0]
  if (filter === 0) return
  for (let x = 1; x < line.length; x++) {
    const left = x > step ? line[x - step]! : 0
    const up = above[x]!
    if (filter === 1) line[x] = line[x]! + left
    else if (filter === 2) line[x] = line[x]! + up
    else if (filter === 3) line[x] = line[x]! + ((left + up) >> 1)
    else line[x] = line[x]! + paeth(left, up, x > step ? above[x - step]! : 0)
  }
}

function paeth(left: number, up: number, corner: number): number {
  const p = left + up - corner
  const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)]
  return a <= b && a <= c ? left : b <= c ? up : corner
}

interface Layout {
  width: number
  depth: number
  type: number
  channels: number
  palette?: Uint8Array
  transparency?: Uint8Array
}

function toRgba(line: Uint8Array, out: Uint8Array, {width, depth, type, channels, palette, transparency}: Layout): void {
  const bytesPer = depth === 16 ? 2 : 1
  for (let x = 0, to = 0; x < width; x++, to += 4) {
    if (type === 3) {
      const byte = line[1 + ((x * depth) >> 3)]!
      const index = (byte >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1)
      for (let c = 0; c < 3; c++) out[to + c] = palette![index * 3 + c]!
      out[to + 3] = transparency?.[index] ?? 255
      continue
    }
    const at = 1 + x * channels * bytesPer
    const gray = channels < 3
    out[to] = line[at]!
    out[to + 1] = line[at + (gray ? 0 : bytesPer)]!
    out[to + 2] = line[at + (gray ? 0 : 2 * bytesPer)]!
    out[to + 3] = channels === 2 ? line[at + bytesPer]! : channels === 4 ? line[at + 3 * bytesPer]! : 255
  }
}

const CRC = Uint32Array.from({length: 256}, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

function chunk(name: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12)
  const view = new DataView(out.buffer)
  view.setUint32(0, body.length)
  out.set([...name].map((c) => c.charCodeAt(0)), 4)
  out.set(body, 8)
  let crc = 0xffffffff
  for (const byte of out.subarray(4, body.length + 8)) crc = CRC[(crc ^ byte) & 255]! ^ (crc >>> 8)
  view.setUint32(body.length + 8, ~crc >>> 0)
  return out
}

/** Writes RGBA rows as a PNG; without `alpha` that channel is dropped. */
export async function writePng(
  {width, height, colour}: PngHeader, alpha: boolean, rows: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
): Promise<Uint8Array> {
  const channels = alpha ? 4 : 3
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr.set([8, alpha ? 6 : 2], 8)

  const deflate = new CompressionStream('deflate')
  const packed = new Response(deflate.readable as Body).arrayBuffer()
  const to = deflate.writable.getWriter()
  try {
    let above = new Uint8Array(width * channels)
    for await (const row of rows) {
      const line = new Uint8Array(width * channels)
      for (let x = 0; x < width; x++) for (let c = 0; c < channels; c++) line[x * channels + c] = row[x * 4 + c]!
      const filtered = new Uint8Array(line.length + 1)
      filtered[0] = 4
      for (let x = 0; x < line.length; x++) {
        const inside = x >= channels
        filtered[x + 1] = line[x]! - paeth(inside ? line[x - channels]! : 0, above[x]!, inside ? above[x - channels]! : 0)
      }
      await to.write(filtered)
      above = line
    }
    await to.close()
  } catch (error) {
    packed.catch(() => {})
    await to.abort(error).catch(() => {})
    throw error
  }
  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', ihdr), ...colour,
    chunk('IDAT', new Uint8Array(await packed)), chunk('IEND', new Uint8Array()),
  ]
  return new Uint8Array(await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer())
}

/** The PNG in `stream` at one `by`th of its width and height, each pixel the average of a square. */
export async function shrinkPng(stream: Body, by: number, alpha: boolean): Promise<{bytes: Uint8Array; width: number; height: number}> {
  const {header, rows} = await readPng(stream)
  const [width, height] = [Math.ceil(header.width / by), Math.ceil(header.height / by)]
  async function* smaller(): AsyncGenerator<Uint8Array> {
    const sums = new Float64Array(width * 4)
    const counts = new Uint32Array(width)
    const out = new Uint8Array(width * 4)
    let y = 0
    for await (const row of rows) {
      for (let x = 0; x < header.width; x++) {
        const to = Math.floor(x / by)
        const opacity = row[x * 4 + 3]!
        for (let c = 0; c < 3; c++) sums[to * 4 + c]! += row[x * 4 + c]! * opacity
        sums[to * 4 + 3]! += opacity
        counts[to]! += 1
      }
      y += 1
      if (y % by && y !== header.height) continue
      for (let x = 0; x < width; x++) {
        const opacity = sums[x * 4 + 3]!
        for (let c = 0; c < 3; c++) out[x * 4 + c] = opacity ? Math.round(sums[x * 4 + c]! / opacity) : 0
        out[x * 4 + 3] = Math.round(opacity / counts[x]!)
      }
      yield out
      sums.fill(0)
      counts.fill(0)
    }
  }
  return {bytes: await writePng({width, height, colour: header.colour}, alpha, smaller()), width, height}
}
