// Sanity's image URL parameters, turned into exact pixels: which rectangle of
// the original to keep, and what size to make it. The rules follow Liberty's
// `liberty-image` (MIT), which documents them against the public image URL docs.
export interface Size {
  width: number
  height: number
}

export interface Rect extends Size {
  left: number
  top: number
}

export interface Plan {
  /** The part of the original to keep; none: all of it. */
  crop?: Rect
  rotate: 0 | 90 | 180 | 270
  flip?: 'h' | 'v' | 'hv'
  /** The size the kept part is drawn at. */
  resize: Size
  /** The size of the answer, larger than `resize` when it is padded. */
  canvas: Size
  offset: {left: number; top: number}
  background?: string
  blur?: number
  sharpen?: number
  saturation?: number
}

export type Format = 'jpg' | 'png' | 'webp' | 'avif' | 'gif' | 'json'

export class ImageParamError extends Error {}

const MAX_SIDE = 8192
const FITS = ['clip', 'crop', 'fill', 'fillmax', 'max', 'scale', 'min'] as const
type Fit = (typeof FITS)[number]

const scaled = (length: number, num: number, den: number) => Math.max(1, Math.round((length * num) / Math.max(den, 1e-9)))

/** Reads numbers and names; anything unreadable counts as not given. */
class Params {
  constructor(readonly query: URLSearchParams) {}
  text(name: string) {
    return this.query.getAll(name).at(-1) || undefined
  }
  number(name: string, min: number, max: number): number | undefined {
    const text = this.text(name)
    const value = text === undefined ? NaN : Number(text)
    if (Number.isNaN(value) || value < min) return undefined
    return Math.min(value, max)
  }
  side(name: string): number | undefined {
    const value = this.number(name, 0.5, 1e6)
    return value === undefined ? undefined : Math.round(value)
  }
}

/** Whether the URL asks for anything but the original. */
export function isPlain(query: URLSearchParams): boolean {
  return ![...query.keys()].some((name) => KNOWN.has(name))
}

const KNOWN = new Set([
  'w', 'h', 'fit', 'crop', 'rect', 'fp-x', 'fp-y', 'fp-z', 'q', 'fm', 'auto', 'dpr', 'bg', 'blur', 'sharp', 'sat',
  'cs', 'or', 'flip', 'max-w', 'max-h', 'min-w', 'min-h', 'pad', 'invert', 'frame', 'mask', 'border',
])

export function colour(text: string | undefined): string | undefined {
  const hex = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text ?? '')?.[1]?.toLowerCase()
  if (!hex) return undefined
  const full = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex
  // Three and six digits are RGB; four and eight start with the opacity.
  if (full.length === 6) return `#${full}`
  const part = (at: number) => parseInt(full.slice(at, at + 2), 16)
  return `rgba(${part(2)},${part(4)},${part(6)},${Math.round((part(0) / 255) * 1000) / 1000})`
}

export function planImage(query: URLSearchParams, source: Size): Plan {
  const params = new Params(query)
  const named = params.text('fit') as Fit | undefined
  const fit: Fit = named && FITS.includes(named) ? named : 'clip'
  const region = sourceRegion(params, source)

  const turn = params.number('or', 0, 270)
  const rotate = turn === 90 || turn === 180 || turn === 270 ? turn : 0
  const flip = params.text('flip')
  const swap = rotate === 90 || rotate === 270
  const oriented: Size = swap ? {width: region.height, height: region.width} : region

  const target = targetBox(params, fit, oriented)
  const {window, resize, canvas} = fitted(fit, oriented, target)
  const keep = window && placeWindow(params, oriented, window)
  const gravity = fit === 'fill' || fit === 'fillmax' ? edges(params) : {}
  const free = {width: canvas.width - resize.width, height: canvas.height - resize.height}
  const {pad} = target
  const limited = limit({
    resize,
    canvas: {width: canvas.width + 2 * pad, height: canvas.height + 2 * pad},
    offset: {
      left: pad + (gravity.x === 'left' ? 0 : gravity.x === 'right' ? free.width : Math.floor(free.width / 2)),
      top: pad + (gravity.y === 'top' ? 0 : gravity.y === 'bottom' ? free.height : Math.floor(free.height / 2)),
    },
  })

  const crop = keep ? unturned(keep, region, rotate) : region
  const whole = crop.left === 0 && crop.top === 0 && crop.width === source.width && crop.height === source.height
  const saturation = params.number('sat', -100, 100)
  return {
    ...(!whole && {crop}),
    rotate,
    ...((flip === 'h' || flip === 'v' || flip === 'hv') && {flip}),
    ...limited,
    background: colour(params.text('bg')),
    blur: params.number('blur', 1, 2000),
    sharpen: params.number('sharp', 1, 100),
    saturation: params.text('cs') === 'b-w' || params.text('sat') === '-100' ? 0 : saturation ? 1 + saturation / 100 : undefined,
  }
}

function sourceRegion(params: Params, source: Size): Rect {
  const full = {left: 0, top: 0, width: source.width, height: source.height}
  const parts = params.text('rect')?.split(',').map(Number)
  if (!parts || parts.length !== 4 || parts.some(Number.isNaN)) return full
  const [x, y, w, h] = parts.map(Math.round) as [number, number, number, number]
  const [left, top] = [Math.max(0, x), Math.max(0, y)]
  const [right, bottom] = [Math.min(source.width, x + w), Math.min(source.height, y + h)]
  if (right <= left || bottom <= top) {
    throw new ImageParamError(`rect is outside the image, which is ${source.width}x${source.height}`)
  }
  return {left, top, width: right - left, height: bottom - top}
}

interface Target {
  width?: number
  height?: number
  pad: number
}

function targetBox(params: Params, fit: Fit, region: Size): Target {
  const dpr = params.number('dpr', 0.01, 5) ?? 1
  const device = (name: string) => {
    const css = params.side(name)
    return css === undefined ? undefined : Math.max(1, Math.round(css * dpr))
  }
  let [width, height] = [device('w'), device('h')]
  const [minW, maxW, minH, maxH] = [device('min-w'), device('max-w'), device('min-h'), device('max-h')]
  if (fit === 'crop' && (minW ?? maxW ?? minH ?? maxH) !== undefined) {
    const bound = (value: number, min = 0, max = Infinity) => Math.min(Math.max(value, min), max)
    if (width === undefined && height !== undefined) {
      height = bound(height, minH, maxH)
      width = bound(scaled(region.width, height, region.height), minW, maxW)
    } else {
      width = bound(width ?? region.width, minW, maxW)
      height = bound(height ?? scaled(region.height, width, region.width), minH, maxH)
    }
  }
  const pad = Math.round((params.number('pad', 1, 1000) ?? 0) * dpr)
  const inner = (side?: number) => (side === undefined ? undefined : Math.max(1, side - 2 * pad))
  return {width: inner(width), height: inner(height), pad}
}

function fitted(fit: Fit, region: Size, target: Target): {window?: Size; resize: Size; canvas: Size} {
  const plain = (resize: Size) => ({resize, canvas: resize})
  const own = {width: region.width, height: region.height}
  const keepSize = fit === 'max' || fit === 'fillmax' || fit === 'min'
  const {width, height} = target
  if (width === undefined && height === undefined) return plain(own)
  if (width === undefined || height === undefined) {
    if (width !== undefined) {
      if (keepSize && width >= region.width) return plain(own)
      return plain({width, height: scaled(region.height, width, region.width)})
    }
    if (keepSize && height! >= region.height) return plain(own)
    return plain({width: scaled(region.width, height!, region.height), height: height!})
  }
  const box = {width, height}
  const contain = (): Size =>
    width * region.height <= height * region.width
      ? {width, height: scaled(region.height, width, region.width)}
      : {width: scaled(region.width, height, region.height), height}
  const containSmaller = () => (width >= region.width && height >= region.height ? own : contain())
  switch (fit) {
    case 'clip':
      return plain(contain())
    case 'max':
      return plain(containSmaller())
    case 'scale':
      return plain(box)
    case 'fill':
      return {resize: contain(), canvas: box}
    case 'fillmax':
      return {resize: containSmaller(), canvas: box}
    case 'crop':
    case 'min': {
      const window =
        width * region.height > height * region.width
          ? {width: region.width, height: Math.min(region.height, scaled(region.width, height, width))}
          : {width: Math.min(region.width, scaled(region.height, width, height)), height: region.height}
      const size = fit === 'min' && (width > window.width || height > window.height) ? window : box
      const same = window.width === region.width && window.height === region.height
      return {...(!same && {window}), resize: size, canvas: size}
    }
  }
}

function edges(params: Params): {x?: 'left' | 'right'; y?: 'top' | 'bottom'} {
  const words = params.text('crop')?.split(',') ?? []
  return {
    x: words.includes('left') ? 'left' : words.includes('right') ? 'right' : undefined,
    y: words.includes('top') ? 'top' : words.includes('bottom') ? 'bottom' : undefined,
  }
}

function placeWindow(params: Params, region: Size, window: Size): Rect {
  const free = {x: region.width - window.width, y: region.height - window.height}
  const focal = (name: string) => {
    const text = params.text(name)
    if (text === undefined) return 0.5
    const value = Number(text)
    if (!(value >= 0 && value <= 1)) throw new ImageParamError(`${name} is a number from 0 to 1`)
    return value
  }
  if (params.text('crop') === 'focalpoint') {
    const around = (at: number, length: number, size: number, most: number) =>
      Math.round(Math.min(Math.max(at * length - size / 2, 0), most))
    return {
      ...window,
      left: around(focal('fp-x'), region.width, window.width, free.x),
      top: around(focal('fp-y'), region.height, window.height, free.y),
    }
  }
  const {x, y} = edges(params)
  return {
    ...window,
    left: x === 'left' ? 0 : x === 'right' ? free.x : Math.floor(free.x / 2),
    top: y === 'top' ? 0 : y === 'bottom' ? free.y : Math.floor(free.y / 2),
  }
}

/** A rectangle of the turned region, as a rectangle of the original. */
function unturned(window: Rect, region: Rect, rotate: Plan['rotate']): Rect {
  const {left, top, width, height} = window
  const inside =
    rotate === 90
      ? {left: top, top: region.height - left - width, width: height, height: width}
      : rotate === 180
        ? {left: region.width - left - width, top: region.height - top - height, width, height}
        : rotate === 270
          ? {left: region.width - top - height, top: left, width: height, height: width}
          : {left, top, width, height}
  return {...inside, left: inside.left + region.left, top: inside.top + region.top}
}

function limit(output: Pick<Plan, 'resize' | 'canvas' | 'offset'>): Pick<Plan, 'resize' | 'canvas' | 'offset'> {
  const longest = Math.max(output.canvas.width, output.canvas.height)
  if (longest <= MAX_SIDE) return output
  const by = (value: number) => Math.min(MAX_SIDE, scaled(value, MAX_SIDE, longest))
  const canvas = {width: by(output.canvas.width), height: by(output.canvas.height)}
  const resize = {width: Math.min(canvas.width, by(output.resize.width)), height: Math.min(canvas.height, by(output.resize.height))}
  return {
    canvas,
    resize,
    offset: {
      left: Math.min(Math.round((output.offset.left * MAX_SIDE) / longest), canvas.width - resize.width),
      top: Math.min(Math.round((output.offset.top * MAX_SIDE) / longest), canvas.height - resize.height),
    },
  }
}

export interface FormatChoice {
  format: Format
  /** Whether it depends on what the browser accepts. */
  negotiated: boolean
}

export function chooseFormat(query: URLSearchParams, extension: string, accept: string): FormatChoice {
  const asked = {jpg: 'jpg', pjpg: 'jpg', png: 'png', webp: 'webp', avif: 'avif', gif: 'gif', json: 'json'}[
    query.get('fm') ?? ''
  ] as Format | undefined
  if (asked) return {format: asked, negotiated: false}
  const natural: Format =
    extension === 'png' || extension === 'webp' || extension === 'gif' || extension === 'avif' ? extension : 'jpg'
  if (!query.get('auto')?.split(',').includes('format')) return {format: natural, negotiated: false}
  return {format: accept.includes('image/webp') ? 'webp' : natural, negotiated: true}
}

export function quality(query: URLSearchParams, format: Format): number | undefined {
  if (format === 'png' || format === 'gif' || format === 'json') return undefined
  const asked = query.get('q')
  const value = asked === null || asked === '' ? NaN : Number(asked)
  return Number.isNaN(value) ? (format === 'avif' ? 60 : 75) : Math.min(100, Math.max(1, Math.round(value)))
}
