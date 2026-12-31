// The terminal: its colours, its keys, and drawing the same place again. What
// is drawn there is in ui.mjs (questions) and form.mjs (a whole screen).
import {emitKeypressEvents} from 'node:readline'
import width from 'fast-string-width'

export {width}
const {stdin, stdout} = process
const ESC = '\x1b['

// --- Colours. Greys are mixed from the background the terminal really has, so
// that they are as readable in a light theme as in a dark one.

const DARK = {accent: '#57d69d', bad: '#ff8482', warn: '#ebbd57', mark: ['#7deabd', '#31c8c9', '#1f9ad3']}
const LIGHT = {accent: '#05764e', bad: '#be2323', warn: '#976712', mark: ['#289668', '#007980', '#005998']}
// For terminals with sixteen colours.
const PLAIN = {accent: 32, bad: 31, warn: 33, muted: 90, line: 90, mark: [32, 36, 34]}

const depth = !stdout.isTTY || process.env.NO_COLOR || process.env.TERM === 'dumb' ? 1 : stdout.getColorDepth()
const rgb = (hex) => [1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16))
const mix = (from, to, part) => from.map((one, n) => Math.round(one + (to[n] - one) * part))
const cube = ([r, g, b]) => 16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5)
// What is inside may have ended the same thing: then it begins again.
const wrapped = (on, off) => (text) => (depth === 1 ? text : `${ESC}${on}m${String(text).replaceAll(`${ESC}${off}m`, `${ESC}${off};${on}m`)}${ESC}${off}m`)
const coloured = (colour, ground = false) => {
  const [on, off] = ground ? [48, 49] : [38, 39]
  if (typeof colour === 'number') return wrapped(colour, off)
  return depth >= 24 ? wrapped(`${on};2;${colour.join(';')}`, off) : wrapped(`${on};5;${cube(colour)}`, off)
}
export const bold = wrapped(1, 22)
export const inverse = (text) => `${ESC}7m${text}${ESC}27m`

/** The colours by what they are for. Filled in by `theme`. */
export const ink = {}
export function fill(ground) {
  const dark = ground.reduce((all, one) => all + one, 0) < 384
  const own = dark ? DARK : LIGHT
  const grey = (part) => mix(ground, dark ? [255, 255, 255] : [0, 0, 0], part)
  const few = depth < 8
  Object.assign(ink, {
    accent: coloured(few ? PLAIN.accent : rgb(own.accent)), bad: coloured(few ? PLAIN.bad : rgb(own.bad)), warn: coloured(few ? PLAIN.warn : rgb(own.warn)),
    muted: coloured(few ? PLAIN.muted : grey(0.62)), line: coloured(few ? PLAIN.line : grey(0.26)),
    /** Behind what can be typed in or pressed. */
    field: few ? (text) => text : coloured(grey(0.09), true), lit: few ? (text) => text : coloured(mix(ground, rgb(own.accent), 0.22), true),
    mark: own.mark.map((one, n) => coloured(few ? PLAIN.mark[n] : rgb(one))),
  })
}
fill([24, 24, 24])

let asked
/** Asks the terminal once for its background. Every terminal answers the second question, so nobody waits for one that does not know the first. */
export const theme = () => (asked ??= new Promise((resolve) => {
  if (depth < 8 || !stdin.isTTY || process.env.CI) return resolve()
  let said = ''
  const raw = stdin.isRaw
  const end = () => {
    clearTimeout(late)
    stdin.off('data', hear)
    stdin.setRawMode(raw)
    stdin.pause()
    const found = /\]11;rgba?:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)/i.exec(said)
    if (found) fill(found.slice(1).map((one) => Math.round((parseInt(one, 16) / (16 ** one.length - 1)) * 255)))
    resolve()
  }
  const hear = (data) => { if (/\x1b\[\?[\d;]*c/.test((said += data))) end() }
  const late = setTimeout(end, 1000)
  stdin.setRawMode(true)
  stdin.on('data', hear)
  stdin.resume()
  stdout.write('\x1b]11;?\x07\x1b[c')
}))

// --- Text by its width on the screen

const letters = new Intl.Segmenter(undefined, {granularity: 'grapheme'})
export const pad = (text, to) => text + ' '.repeat(Math.max(0, to - width(text)))
/** Cut off where there is no more room. What is cut loses its colours. */
export function cut(text, to) {
  if (width(text) <= to) return text
  let kept = ''
  for (const {segment} of letters.segment(text.replace(/\x1b\[[\d;]*m/g, ''))) {
    if (width(kept + segment) >= to) break
    kept += segment
  }
  return `${kept}…`
}
export function wrap(text, to) {
  return text.split('\n').flatMap((line) => {
    const lines = ['']
    for (const word of line.split(' ')) {
      const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word
      if (width(next) <= to || !lines.at(-1)) lines[lines.length - 1] = next
      else lines.push(word)
    }
    return lines
  })
}

// --- Keys

/** What somebody types into a line. `all`: it is selected as a whole, so that typing replaces it. */
export function typed(state, {name, ctrl, meta, text}) {
  const chars = [...state.text]
  const at = Math.min(state.at, chars.length)
  const next = (more, to) => Object.assign(state, {text: more.join(''), at: to, all: false})
  if (name === 'left') next(chars, state.all ? 0 : Math.max(0, at - 1))
  else if (name === 'right') next(chars, state.all ? chars.length : Math.min(chars.length, at + 1))
  else if (name === 'home' || (ctrl && name === 'a')) next(chars, 0)
  else if (name === 'end' || (ctrl && name === 'e')) next(chars, chars.length)
  else if ((ctrl && name === 'u') || (state.all && ['backspace', 'delete'].includes(name))) next([], 0)
  else if (ctrl && name === 'w') {
    const kept = chars.slice(0, at).join('').replace(/\S+\s*$/, '')
    next([...kept, ...chars.slice(at)], [...kept].length)
  } else if (name === 'backspace') next(at ? chars.toSpliced(at - 1, 1) : chars, Math.max(0, at - 1))
  else if (name === 'delete') next(chars.toSpliced(at, 1), at)
  else if (text && !ctrl && !meta && !/[\x00-\x1f\x7f]/.test(text)) {
    const more = [...text]
    if (state.all) next(more, more.length)
    else next(chars.toSpliced(at, 0, ...more), at + more.length)
  } else return false
  return true
}
/** That line with its cursor, no wider than `room`. */
export function line({text, at, all}, room, {live = true, hide = false} = {}) {
  const chars = hide ? Array.from(text, () => '•') : [...text]
  if (!live) return cut(chars.join(''), room)
  if (all && text) return width(text) < room ? ink.lit(chars.join('')) : ink.lit(cut(chars.join(''), room - 1))
  // What is around the cursor stays in sight.
  let from = 0
  while (width(chars.slice(from, at + 1).join('')) >= room) from++
  let to = chars.length
  while (width(chars.slice(from, to).join('')) >= room) to--
  return chars.slice(from, at).join('') + inverse(chars[at] ?? ' ') + chars.slice(at + 1, to).join('')
}

// --- Drawing

export const CANCELLED = Symbol('cancelled')
const SHOW = `${ESC}?25h`
let restore
process.on('exit', () => restore?.())

/**
 * Draws the lines of `draw(size)` in one place, and again after every key, until
 * `key` returns {value}. `full` takes the whole window and gives it back as it
 * was; otherwise what `after(value)` says stays in the place of the drawing.
 */
export async function screen({full = false, draw, key, after}) {
  await theme()
  return new Promise((resolve) => {
    let height = 0
    let pasting = false
    const began = Date.now()
    const size = () => ({columns: stdout.columns || 80, rows: stdout.rows || 24})
    const back = () => (full ? `${ESC}H` : height ? `\r${height > 1 ? `${ESC}${height - 1}A` : ''}` : '')
    const paint = () => {
      const now = size()
      const lines = draw(now).slice(0, now.rows).map((one) => cut(one, now.columns - 1))
      // All at once in terminals that can, so that nothing flickers.
      stdout.write(`${ESC}?2026h${back()}${lines.map((one) => `${one}${ESC}K`).join('\r\n')}${ESC}J${ESC}?2026l`)
      height = lines.length
    }
    const close = (left = []) => {
      restore = undefined
      stdin.off('keypress', press)
      stdout.off('resize', paint)
      stdin.setRawMode(false)
      stdin.pause()
      stdout.write(`${full ? `${ESC}?1049l` : `${back()}${ESC}J`}${ESC}?2004l${SHOW}${left.map((one) => `${one}\n`).join('')}`)
    }
    const press = (text, {name, ctrl = false, meta = false, shift = false} = {}) => {
      if (name === 'paste-start' || name === 'paste-end') return void (pasting = name === 'paste-start')
      if (ctrl && name === 'c') {
        close()
        return resolve(CANCELLED)
      }
      // A line that ends in a pasted text is not somebody who pressed Enter.
      if (pasting && (!text || /[\x00-\x1f]/.test(text))) return
      // What was typed before there was anything to see was not meant for this.
      if (full && Date.now() - began < 60) return
      const done = key({name: name === 'enter' ? 'return' : name, ctrl, meta, shift, text, pasted: pasting})
      if (!done) return paint()
      const lines = done.value === CANCELLED ? [] : after?.(done.value)
      close(lines)
      resolve(done.value)
    }
    restore = () => close()
    // Esc alone is told from the start of an arrow key by waiting; half a second would be felt.
    emitKeypressEvents(stdin, {escapeCodeTimeout: 50})
    stdin.setRawMode(true)
    stdin.on('keypress', press)
    stdin.resume()
    stdout.on('resize', paint)
    stdout.write(`${full ? `${ESC}?1049h` : ''}${ESC}?25l${ESC}?2004h`)
    paint()
  })
}

const TURNS = [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏']
/** A line that moves while something goes on. Keys pressed meanwhile are dropped, but Ctrl-C works. */
export async function working(text) {
  await theme()
  const began = Date.now()
  const took = () => { const seconds = Math.round((Date.now() - began) / 1000); return seconds > 1 ? `  ${ink.muted(`${seconds} s`)}` : '' }
  let turn = 0
  const paint = () => {
    const time = took()
    stdout.write(`\r${ink.accent(TURNS[turn++ % TURNS.length])} ${cut(text, (stdout.columns || 80) - 4 - width(time))}${time}${ESC}K`)
  }
  const hear = (data) => { if (String(data).includes('\x03')) process.kill(process.pid, 'SIGINT') }
  if (stdin.isTTY) {
    stdin.setRawMode(true)
    stdin.on('data', hear)
    stdin.resume()
  }
  const timer = setInterval(paint, 80)
  const close = () => {
    restore = undefined
    clearInterval(timer)
    if (stdin.isTTY) {
      stdin.off('data', hear)
      stdin.setRawMode(false)
      stdin.pause()
    }
    stdout.write(`\r${ESC}K${SHOW}`)
  }
  restore = close
  stdout.write(`${ESC}?25l`)
  paint()
  return {
    close,
    say(next) { text = next; paint() },
    end(sign, said) {
      const time = took()
      close()
      stdout.write(`${sign} ${said}${time}\n`)
    },
  }
}
