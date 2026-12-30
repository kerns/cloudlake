// What an image is, from its first bytes: format, size as displayed, alpha.
export interface Probe {
  format: 'jpg' | 'png' | 'gif' | 'webp' | 'svg' | 'avif' | 'heic' | 'tiff'
  mime: string
  /** Zero when the header does not say. */
  width: number
  height: number
  hasAlpha: boolean
  animated: boolean
}

const MIME: Record<Probe['format'], string> = {
  jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  avif: 'image/avif', heic: 'image/heic', tiff: 'image/tiff',
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length))

/** None when `bytes` are not an image this server takes. */
export function probe(bytes: Uint8Array): Probe | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const made = (format: Probe['format'], width: number, height: number, hasAlpha = false, animated = false): Probe => ({
    format, mime: MIME[format], width, height, hasAlpha, animated,
  })
  try {
    if (view.getUint32(0) === 0x89504e47) return png(bytes, view, made)
    if (view.getUint16(0) === 0xffd8) return jpeg(bytes, view, made)
    if (/^GIF8[79]a/.test(ascii(bytes, 0, 6))) {
      const frames = countGifFrames(bytes)
      return made('gif', view.getUint16(6, true), view.getUint16(8, true), true, frames > 1)
    }
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return webp(bytes, view, made)
    if (ascii(bytes, 4, 4) === 'ftyp') return heif(bytes, view, made)
    const order = ascii(bytes, 0, 4)
    if (order === 'II*\0' || order === 'MM\0*') return made('tiff', 0, 0)
  } catch (error) {
    if (error instanceof RangeError) return undefined
    throw error
  }
  return svg(bytes, made)
}

type Made = (format: Probe['format'], width: number, height: number, hasAlpha?: boolean, animated?: boolean) => Probe

function png(bytes: Uint8Array, view: DataView, made: Made): Probe {
  const type = bytes[25]!
  let alpha = type === 4 || type === 6
  let animated = false
  for (let at = 8; at + 8 <= bytes.length; ) {
    const name = ascii(bytes, at + 4, 4)
    if (name === 'IDAT') break
    if (name === 'tRNS') alpha = true
    if (name === 'acTL') animated = view.getUint32(at + 8) > 1
    at += 12 + view.getUint32(at)
  }
  return made('png', view.getUint32(16), view.getUint32(20), alpha, animated)
}

function jpeg(bytes: Uint8Array, view: DataView, made: Made): Probe | undefined {
  let turned = false
  for (let at = 2; at + 4 <= bytes.length; ) {
    if (bytes[at] !== 0xff) return undefined
    const marker = bytes[at + 1]!
    if (marker === 0xff) {
      at += 1
      continue
    }
    const length = view.getUint16(at + 2)
    if (marker === 0xe1 && ascii(bytes, at + 4, 6) === 'Exif\0\0') turned = orientation(view, at + 10) >= 5
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) {
      const [height, width] = [view.getUint16(at + 5), view.getUint16(at + 7)]
      return turned ? made('jpg', height, width) : made('jpg', width, height)
    }
    at += 2 + length
  }
  return undefined
}

/** The EXIF orientation (1–8) of the TIFF block at `start`. */
function orientation(view: DataView, start: number): number {
  const little = view.getUint16(start) === 0x4949
  const directory = start + view.getUint32(start + 4, little)
  const count = view.getUint16(directory, little)
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * 12
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little)
  }
  return 1
}

function webp(bytes: Uint8Array, view: DataView, made: Made): Probe | undefined {
  const uint24 = (at: number) => view.getUint16(at, true) | (bytes[at + 2]! << 16)
  switch (ascii(bytes, 12, 4)) {
    case 'VP8X':
      return made('webp', uint24(24) + 1, uint24(27) + 1, Boolean(bytes[20]! & 0x10), Boolean(bytes[20]! & 0x02))
    case 'VP8L': {
      const bits = view.getUint32(21, true)
      return made('webp', (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1, Boolean((bits >>> 28) & 1))
    }
    case 'VP8 ':
      return made('webp', view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff)
    default:
      return undefined
  }
}

function heif(bytes: Uint8Array, view: DataView, made: Made): Probe | undefined {
  const brands = ascii(bytes, 8, Math.min(view.getUint32(0), 64) - 8)
  const format = /avi[fs]/.test(brands) ? 'avif' : /hei[cxms]|hev[cx]|mif1/.test(brands) ? 'heic' : undefined
  if (!format) return undefined
  // `ispe` boxes hold the sizes of the image, its tiles, alpha and thumbnail:
  // the image itself is the largest. `irot` turns it.
  let [width, height, turned] = [0, 0, false]
  const end = Math.min(bytes.length - 16, 65_536)
  for (let at = 0; at < end; at++) {
    if (bytes[at] !== 0x69) continue
    const name = ascii(bytes, at, 4)
    if (name === 'ispe') {
      const [w, h] = [view.getUint32(at + 8), view.getUint32(at + 12)]
      if (w * h > width * height) [width, height] = [w, h]
    } else if (name === 'irot') turned = Boolean(bytes[at + 4]! & 1)
  }
  return turned ? made(format, height, width) : made(format, width, height)
}

function svg(bytes: Uint8Array, made: Made): Probe | undefined {
  const text = new TextDecoder().decode(bytes.subarray(0, 65_536))
  const root = /^\s*(?:<\?xml[^>]*>|<!--[\s\S]*?-->|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?[^>]*>|\s)*<svg\b([^>]*)>/i.exec(text)
  if (!root) return undefined
  const attribute = (name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']+)["']`).exec(root[1]!)?.[1]
  const length = (text: string | undefined) => {
    const found = /^\s*([\d.]+)\s*(px)?\s*$/.exec(text ?? '')
    return found ? Math.round(Number(found[1])) : 0
  }
  const [, , w, h] = (attribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number)
  const [boxW, boxH] = [w || 0, h || 0]
  let [width, height] = [length(attribute('width')), length(attribute('height'))]
  if (!width && !height) [width, height] = [Math.round(boxW), Math.round(boxH)]
  else if (!width) width = boxH ? Math.round((height * boxW) / boxH) : height
  else if (!height) height = boxW ? Math.round((width * boxH) / boxW) : width
  // The size browsers give an SVG that names none.
  return made('svg', width || 300, height || 150, true)
}

/** Counts frames until it is certain there is more than one. */
function countGifFrames(bytes: Uint8Array): number {
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0)
  let at = 13 + table(bytes[10]!)
  let frames = 0
  const skipBlocks = () => {
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1
    at += 1
  }
  while (at < bytes.length && frames < 2) {
    const kind = bytes[at]
    if (kind === 0x21) {
      at += 2
      skipBlocks()
    } else if (kind === 0x2c) {
      frames += 1
      at += 10 + table(bytes[at + 9]!) + 1
      skipBlocks()
    } else break
  }
  return frames
}
