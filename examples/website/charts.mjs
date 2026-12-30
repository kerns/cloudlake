// Draws a depth chart of a lake that does not exist. The same seed always
// gives the same lake.
import sharp from 'sharp'

const mix = (a, b, t) => a.map((value, n) => value + (b[n] - value) * t)
// The colour of the page it is printed on, so the sheet has no edge.
const LAND = [255, 255, 255]
const SHALLOW = [226, 236, 244]
const DEEP = [66, 112, 158]
const LINE = [38, 66, 98]

export async function chart(seed, {width = 1800, height = 1260, basins = 4, deepest = 30, step = 3} = {}) {
  let state = seed * 7919 + 13
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647
  for (let n = 0; n < 5; n++) random()
  // A bent valley of basins, each a soft pit.
  const angle = random() * Math.PI
  const pits = Array.from({length: basins}, (_, n) => {
    const along = basins === 1 ? 0 : (n / (basins - 1) - 0.5) * 0.62
    const bend = Math.sin((n / basins) * 3 + random() * 2) * 0.12
    return {
      x: 0.5 + (Math.cos(angle) * along - Math.sin(angle) * bend) * (height / width) * 1.15,
      y: 0.5 + Math.sin(angle) * along * 0.95 + Math.cos(angle) * bend,
      r: 0.12 + random() * 0.09, d: 0.55 + random() * 0.45,
    }
  })
  const waves = Array.from({length: 7}, (_, n) => ({
    fx: (random() - 0.5) * (6 + n * 5), fy: (random() - 0.5) * (6 + n * 5), p: random() * 7, a: 0.075 / (1 + n * 0.45),
  }))
  const ratio = width / height
  const depth = (px, py) => {
    const [x, y] = [px / width, py / height]
    let sum = -0.2
    for (const {x: cx, y: cy, r, d} of pits) sum += d * Math.exp(-(((x - cx) * ratio) ** 2 + (y - cy) ** 2) / (2 * r * r))
    for (const {fx, fy, p, a} of waves) sum += a * Math.sin(fx * x * 2 + fy * y * 2 + p)
    // The shore closes before the edge of the paper.
    for (const at of [x, y]) sum -= 9 * Math.max(0, Math.abs(at - 0.5) - 0.36) ** 1.5
    return sum * deepest
  }
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 3) {
      const here = depth(x, y)
      const slope = Math.max(1e-6, Math.hypot(depth(x + 1, y) - here, depth(x, y + 1) - here))
      const level = here / step
      let colour = here <= 0 ? LAND : mix(SHALLOW, DEEP, Math.min(1, (Math.floor(level) * step) / (deepest * 0.95)) ** 0.8)
      // How many pixels away the nearest contour is; every fifth is heavier.
      const nearest = Math.round(level)
      if (nearest >= 0) {
        const away = Math.abs(level - nearest) * (step / slope)
        const thick = nearest === 0 ? 2.6 : nearest % 5 === 0 ? 1.7 : 0.9
        colour = mix(colour, LINE, Math.min(1, Math.max(0, thick + 0.5 - away)) * (nearest === 0 ? 0.95 : 0.62))
      }
      pixels[at] = colour[0]
      pixels[at + 1] = colour[1]
      pixels[at + 2] = colour[2]
    }
  }
  // Soundings: the depth in metres, where someone let down a line.
  const marks = []
  for (let gy = 1; gy < 6; gy++) {
    for (let gx = 1; gx < 8; gx++) {
      const [x, y] = [(gx + (random() - 0.5) * 0.7) * (width / 8), (gy + (random() - 0.5) * 0.7) * (height / 6)]
      const here = depth(x, y)
      if (here > step * 0.7) marks.push(`<text x="${x.toFixed(0)}" y="${y.toFixed(0)}" fill="${here > deepest * 0.72 ? '#ffffff' : '#16263a'}">${Math.round(here)}</text>`)
    }
  }
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g font-family="Helvetica, Arial, sans-serif" font-size="48" font-weight="500" text-anchor="middle">${marks.join('')}</g></svg>`
  const deepestSpot = pits.reduce((a, b) => (b.d > a.d ? b : a))
  return {
    png: await sharp(pixels, {raw: {width, height, channels: 3}}).composite([{input: Buffer.from(text)}]).png({palette: true, colours: 128}).toBuffer(),
    hotspot: {x: Math.min(0.85, Math.max(0.15, deepestSpot.x)), y: Math.min(0.85, Math.max(0.15, deepestSpot.y))},
  }
}
