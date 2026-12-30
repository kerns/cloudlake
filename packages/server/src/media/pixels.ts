// Facts that need pixels: placeholders and the palette. They come from one
// small PNG, so an upload costs one image transformation.
import {readPng, writePng} from './png'

export interface Pixels {
  width: number
  height: number
  /** RGBA, row by row. */
  data: Uint8Array
}

/** Decodes a non-interlaced PNG, the only kind the resizer makes. */
export async function decodePng(bytes: Uint8Array): Promise<Pixels> {
  const {header, rows} = await readPng(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream())
  const {width, height} = header
  const data = new Uint8Array(width * height * 4)
  let at = 0
  for await (const row of rows) {
    data.set(row, at)
    at += row.length
  }
  return {width, height, data}
}

export function encodePng({width, height, data}: Pixels): Promise<Uint8Array> {
  const rows = Array.from({length: height}, (_, y) => data.subarray(y * width * 4, (y + 1) * width * 4))
  return writePng({width, height, colour: []}, !isOpaque(data), rows)
}

export function isOpaque(data: Uint8Array): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false
  return true
}

/** Averages `image` down to `width` columns. */
export function shrink(image: Pixels, width: number): Pixels {
  const to = Math.min(width, image.width)
  const height = Math.max(1, Math.round((image.height * to) / image.width))
  const data = new Uint8Array(to * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < to; x++) {
      const sum = [0, 0, 0, 0]
      let n = 0
      const [x0, x1] = [Math.floor((x * image.width) / to), Math.ceil(((x + 1) * image.width) / to)]
      const [y0, y1] = [Math.floor((y * image.height) / height), Math.ceil(((y + 1) * image.height) / height)]
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++, n++) {
          const at = (sy * image.width + sx) * 4
          const alpha = image.data[at + 3]!
          for (let c = 0; c < 3; c++) sum[c]! += image.data[at + c]! * alpha
          sum[3]! += alpha
        }
      }
      const out = (y * to + x) * 4
      for (let c = 0; c < 3; c++) data[out + c] = sum[3] ? Math.round(sum[c]! / sum[3]!) : 0
      data[out + 3] = Math.round(sum[3]! / n)
    }
  }
  return {width: to, height, data}
}

// --- BlurHash (https://github.com/woltapp/blurhash, the published algorithm)

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~'
const base83 = (value: number, length: number) => {
  let out = ''
  for (let i = 1; i <= length; i++) out += DIGITS[Math.floor(value / 83 ** (length - i)) % 83]
  return out
}
const toLinear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
const toSrgb = (v: number) => {
  const c = Math.min(1, Math.max(0, v))
  return Math.trunc((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255 + 0.5)
}

export function blurHash({width, height, data}: Pixels): string {
  const [across, down] = width >= height ? [4, 3] : [3, 4]
  const linear = Float64Array.from({length: width * height * 3}, (_, i) => toLinear(data[Math.floor(i / 3) * 4 + (i % 3)]!))
  const factors: [number, number, number][] = []
  for (let j = 0; j < down; j++) {
    for (let i = 0; i < across; i++) {
      const sum: [number, number, number] = [0, 0, 0]
      for (let y = 0; y < height; y++) {
        const cosY = Math.cos((Math.PI * j * y) / height)
        for (let x = 0; x < width; x++) {
          const basis = Math.cos((Math.PI * i * x) / width) * cosY
          for (let c = 0; c < 3; c++) sum[c]! += basis * linear[(y * width + x) * 3 + c]!
        }
      }
      const scale = (i === 0 && j === 0 ? 1 : 2) / (width * height)
      factors.push(sum.map((v) => v * scale) as [number, number, number])
    }
  }
  const [dc, ...ac] = factors as [[number, number, number], ...[number, number, number][]]
  const most = Math.max(...ac.flat().map(Math.abs))
  const quantised = Math.floor(Math.max(0, Math.min(82, Math.floor(most * 166 - 0.5))))
  const maximum = (quantised + 1) / 166
  const part = (v: number) =>
    Math.floor(Math.max(0, Math.min(18, Math.floor(Math.sign(v) * Math.sqrt(Math.abs(v / maximum)) * 9 + 9.5))))
  return (
    base83(across - 1 + (down - 1) * 9, 1) +
    base83(quantised, 1) +
    base83((toSrgb(dc[0]) << 16) + (toSrgb(dc[1]) << 8) + toSrgb(dc[2]), 4) +
    ac.map(([r, g, b]) => base83(part(r) * 361 + part(g) * 19 + part(b), 2)).join('')
  )
}

// --- Palette: the swatches of node-vibrant's published method

interface Colour {
  rgb: [number, number, number]
  hsl: [number, number, number]
  population: number
}

function hsl([r, g, b]: [number, number, number]): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255]
  const [max, min] = [Math.max(x, y, z), Math.min(x, y, z)]
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === x ? (y - z) / d + (y < z ? 6 : 0) : max === y ? (z - x) / d + 2 : (x - y) / d + 4
  return [h / 6, s, l]
}

/** At most 64 colours, by repeatedly halving the box with the most pixels. */
function quantise(data: Uint8Array): Colour[] {
  const pixels: [number, number, number][] = []
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!]
    // Transparent and white pixels say nothing about the picture.
    if (a >= 125 && !(r > 250 && g > 250 && b > 250)) pixels.push([r, g, b])
  }
  if (pixels.length === 0) return []
  const boxes = [pixels]
  while (boxes.length < 64) {
    boxes.sort((a, b) => b.length - a.length)
    const at = boxes.findIndex((box) => box.length > 1 && spread(box).range > 0)
    if (at < 0) break
    const [box] = boxes.splice(at, 1) as [[number, number, number][]]
    const {channel, middle} = spread(box)
    boxes.push(box.filter((p) => p[channel]! <= middle), box.filter((p) => p[channel]! > middle))
  }
  return boxes.map((box) => {
    const rgb = [0, 1, 2].map((c) => Math.round(box.reduce((sum, p) => sum + p[c]!, 0) / box.length)) as [number, number, number]
    return {rgb, hsl: hsl(rgb), population: box.length}
  })
}

function spread(box: [number, number, number][]) {
  let best = {channel: 0, range: -1, middle: 0}
  for (let channel = 0; channel < 3; channel++) {
    let [min, max] = [255, 0]
    for (const p of box) {
      min = Math.min(min, p[channel]!)
      max = Math.max(max, p[channel]!)
    }
    if (max - min > best.range) best = {channel, range: max - min, middle: Math.floor((min + max) / 2)}
  }
  return best
}

const TARGETS = {
  vibrant: {l: [0.3, 0.5, 0.7], s: [0.35, 1, 1]},
  lightVibrant: {l: [0.55, 0.74, 1], s: [0.35, 1, 1]},
  darkVibrant: {l: [0, 0.26, 0.45], s: [0.35, 1, 1]},
  muted: {l: [0.3, 0.5, 0.7], s: [0, 0.3, 0.4]},
  lightMuted: {l: [0.55, 0.74, 1], s: [0, 0.3, 0.4]},
  darkMuted: {l: [0, 0.26, 0.45], s: [0, 0.3, 0.4]},
} as const

const hex = (rgb: number[]) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`

export function palette(image: Pixels): Record<string, unknown> | undefined {
  const colours = quantise(image.data)
  if (colours.length === 0) return undefined
  const total = colours.reduce((sum, {population}) => sum + population, 0)
  const most = Math.max(...colours.map(({population}) => population))
  const swatch = ({rgb, population}: Colour) => {
    const luminance = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000
    return {
      _type: 'sanity.imagePaletteSwatch',
      background: hex(rgb),
      foreground: luminance < 200 ? '#fff' : '#000',
      population: Math.round((population / total) * 10_000) / 100,
      title: luminance < 150 ? '#fff' : '#000',
    }
  }
  const out: Record<string, unknown> = {_type: 'sanity.imagePalette'}
  const used = new Set<Colour>()
  for (const [name, {l, s}] of Object.entries(TARGETS)) {
    let best: Colour | undefined
    let score = 0
    for (const colour of colours) {
      const [, saturation, light] = colour.hsl
      if (used.has(colour) || light < l[0] || light > l[2] || saturation < s[0] || saturation > s[2]) continue
      const value = ((1 - Math.abs(saturation - s[1])) * 3 + (1 - Math.abs(light - l[1])) * 6 + colour.population / most) / 10
      if (value > score) [best, score] = [colour, value]
    }
    if (best) {
      used.add(best)
      out[name] = swatch(best)
    }
  }
  const chosen = [...used].sort((a, b) => b.population - a.population)[0]
  out.dominant = swatch(chosen ?? colours.sort((a, b) => b.population - a.population)[0]!)
  return out
}
