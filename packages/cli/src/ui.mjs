// How the command line talks to a person, and to a program: without a terminal
// nothing is ever asked. What is missing is then an error that says what to add.
// The questions themselves are Clack's.
import {spawn} from 'node:child_process'
import {styleText} from 'node:util'
import * as clack from '@clack/prompts'
import width from 'fast-string-width'

/** A mistake or refusal to show as it is, without a stack trace. `code` 2: the command was not complete. */
export class Refused extends Error {
  constructor(message, {code = 1, ...more} = {}) {
    super(message)
    Object.assign(this, {code, more})
  }
}

export const mode = {json: false, yes: false}
export const interactive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY && !process.env.CI && !mode.json)

const styled = (style) => (text) => styleText(style, String(text))
export const [bold, dim, green, red, yellow, cyan, grey] = ['bold', 'dim', 'green', 'red', 'yellow', 'cyan', 'gray'].map(styled)

// The line down the side belongs to a command that asks several things. Others ask one.
clack.updateSettings({withGuide: false})
let guided = false
export function opening(text) {
  if (!interactive()) return
  guided = true
  clack.updateSettings({withGuide: true})
  console.log(`\n${wordmark().map((line) => `  ${line}`).join('\n')}\n`)
  clack.intro(text)
}
export function closing(text) {
  if (!guided) return say(text)
  clack.outro(beside(text))
  guided = false
  clack.updateSettings({withGuide: false})
}
/** What went wrong, as the last thing there is. */
export function failing(text, {asked = false} = {}) {
  if (!guided) return console.error(`${red('✗')} ${text}`)
  // Somebody who stopped it themselves knows that it is no error.
  if (!asked) clack.log.error(beside(text))
  closing(asked ? text : '')
}

// Beside the line down the side, which a line that is too long would break.
const beside = (text) => wrap(text, Math.min(process.stdout.columns || 100, 100) - 3).join('\n')

/** For people; with --json it goes to the error stream, so that the answer stays clean. */
export const say = (text = '') => (mode.json ? console.error(text) : guided ? clack.log.message(beside(text)) : console.log(text))
export const done = (text) => (guided ? clack.log.step(beside(text)) : say(`${green('✓')} ${text}`))
export const note = (text) => (guided ? clack.log.warn(beside(text)) : say(`${yellow('!')} ${text}`))
/** Something good to know, but not needed to go on. */
export const aside = (text) => {
  if (!busy) say(guided ? dim(text) : wrap(text, Math.min(process.stdout.columns || 100, 100) - 3).map((one) => `  ${dim(one)}`).join('\n'))
}
export const answer = (value, text) => console.log(mode.json ? JSON.stringify(value, null, 2) : text)
/** Several facts in a box. */
export const show = (title, rows) => clack.note(table(rows.map(([name, ...rest]) => [dim(name), rest.join('  ')])), title, {format: (text) => text})

const kept = (value) => {
  if (clack.isCancel(value)) throw new Refused('Cancelled.', {code: 130})
  return value
}
/** `flag` is what somebody without a terminal has to give instead. */
const must = (flag) => {
  if (!interactive()) throw new Refused(`Add ${flag}. There is no terminal to ask in.`, {code: 2, missing: flag})
}

/** One line to type in. An empty one gives `start`. */
export async function ask(message, {flag, start = '', hint, check} = {}) {
  must(flag)
  const value = (text) => (text ?? '').trim() || start
  return value(kept(await clack.text({message, initialValue: start, placeholder: hint, validate: (text) => check?.(value(text))})))
}
export async function secret(message, {flag}) {
  must(flag)
  return kept(await clack.password({message}))?.trim() ?? ''
}

const ROWS = 12
const option = ([value, label, hint, disabled]) => ({value, label, hint, disabled})
/** `options`: [value, title, hint, whether it is only shown]. */
export async function choose(message, options, {flag, start} = {}) {
  must(flag)
  // In a long list, people type a part of the name.
  return kept(await (options.length > ROWS ? clack.autocomplete : clack.select)({message, options: options.map(option), initialValue: start, maxItems: ROWS}))
}
/** Any number of them; `start` has those that are ticked already. */
export async function several(message, options, {flag, start = []} = {}) {
  must(flag)
  return kept(await clack.multiselect({message, options: options.map(option), initialValues: start, maxItems: ROWS, required: false}))
}
export async function sure(message, {flag = '--yes', start = true, yes = 'Yes', no = 'No'} = {}) {
  if (mode.yes) return true
  must(flag)
  return kept(await clack.confirm({message, initialValue: start, active: yes, inactive: no}))
}

// Clack has one of these too. It takes Esc for "stop", and then ends the program
// at once: this has to give back its keys first, and say how to go on.
const TURNS = [...'◒◐◓◑']
function working(text) {
  const {stdin, stdout} = process
  const began = Date.now()
  const took = () => { const seconds = Math.round((Date.now() - began) / 1000); return seconds > 1 ? `  ${dim(`${seconds} s`)}` : '' }
  let turn = 0
  const paint = () => {
    const time = took()
    stdout.write(`\r${styleText('magenta', TURNS[turn++ % TURNS.length])}  ${cut(text, (stdout.columns || 80) - 5 - width(time))}${time}\x1b[K`)
  }
  // Keys pressed meanwhile are dropped, but Ctrl-C works.
  const hear = (data) => { if (String(data).includes('\x03')) process.kill(process.pid, 'SIGINT') }
  if (stdin.isTTY) {
    stdin.setRawMode(true)
    stdin.on('data', hear)
    stdin.resume()
  }
  const close = () => {
    process.off('exit', close)
    clearInterval(timer)
    if (stdin.isTTY) {
      stdin.off('data', hear)
      stdin.setRawMode(false)
      stdin.pause()
    }
    stdout.write('\r\x1b[K\x1b[?25h')
  }
  if (guided) stdout.write(`${grey('│')}\n`)
  stdout.write('\x1b[?25l')
  const timer = setInterval(paint, 80)
  process.on('exit', close)
  paint()
  return {
    close() {
      close()
      // Nothing of it stays, and not the line before it either.
      if (guided) stdout.write('\x1b[1A\x1b[K')
    },
    say(next) { text = next; paint() },
    end(good, said) {
      const time = took()
      close()
      const [first, ...rest] = `${said}${time}`.split('\n')
      stdout.write(`${[`${good ? green(guided ? '◇' : '✓') : red(guided ? '■' : '✗')} ${guided ? ' ' : ''}${first}`, ...rest.map((line) => (guided ? `${grey('│')}  ${line.trim()}` : line))].join('\n')}\n`)
    },
  }
}

let busy = false
/** Shows that something is going on, and nothing of it afterwards. */
export async function waiting(text, work) {
  if (busy || !process.stdout.isTTY || mode.json || process.env.CI) return work()
  busy = true
  const line = working(text)
  try {
    return await work()
  } finally {
    line.close()
    busy = false
  }
}
/** Shows that something is going on, and its result: `work` returns the text for it. Inside another one it only works. */
export async function during(text, work) {
  if (busy) return void (await work(() => {}))
  if (!process.stdout.isTTY || mode.json || process.env.CI) {
    busy = true
    try {
      const said = await work(() => {})
      done(said ?? text)
    } finally {
      busy = false
    }
    return
  }
  busy = true
  const line = working(text)
  try {
    line.end(true, (await work((next) => line.say(next))) ?? text)
  } catch (error) {
    line.end(false, text)
    throw error
  } finally {
    busy = false
  }
}
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Opens the browser. False when there is none, or it would open on a computer nobody sits at. */
export function browse(url) {
  if (process.env.CLOUDLAKE_NO_BROWSER || process.env.SSH_CONNECTION || (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY && !process.env.WSL_DISTRO_NAME)) return Promise.resolve(false)
  const [command, ...args] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '""', url.replaceAll('&', '^&')] : ['xdg-open', url]
  return new Promise((resolve) => {
    const child = spawn(command, args, {stdio: 'ignore'})
    child.on('error', () => resolve(false))
    child.on('exit', (code) => resolve(code === 0))
  })
}

/** To the clipboard, when this computer has a way and somebody sits at it. */
export function clip(text) {
  if (process.env.SSH_CONNECTION) return Promise.resolve(false)
  const [command, ...args] = process.platform === 'darwin' ? ['pbcopy'] : process.platform === 'win32' ? ['clip'] : process.env.WAYLAND_DISPLAY ? ['wl-copy'] : ['xclip', '-selection', 'clipboard']
  return new Promise((resolve) => {
    const child = spawn(command, args, {stdio: ['pipe', 'ignore', 'ignore']})
    child.on('error', () => resolve(false))
    child.on('exit', (code) => resolve(code === 0))
    child.stdin.on('error', () => {})
    child.stdin.end(text)
  })
}

/** Rows with their columns below one another. */
export function table(rows) {
  const wide = rows[0]?.map((_, n) => Math.max(...rows.map((row) => width(String(row[n] ?? ''))))) ?? []
  return rows.map((row) => row.map((cell, n) => (n === row.length - 1 ? cell : pad(String(cell), wide[n]))).join('   ').trimEnd()).join('\n')
}

// --- Text, by how wide it is and not by how many characters

const pad = (text, to) => text + ' '.repeat(Math.max(0, to - width(text)))
const letters = new Intl.Segmenter(undefined, {granularity: 'grapheme'})
/** Cut off where there is no more room. What is cut loses its colours. */
export function cut(text, to) {
  if (width(text) <= to) return text
  let some = ''
  for (const {segment} of letters.segment(text.replace(/\x1b\[[\d;]*m/g, ''))) {
    if (width(some + segment) >= to) break
    some += segment
  }
  return `${some}…`
}
export function wrap(text, to) {
  return text.split('\n').flatMap((line) => {
    const before = /^ */.exec(line)[0]
    const lines = [before]
    for (const word of line.slice(before.length).split(' ')) {
      const next = lines.at(-1) === before ? before + word : `${lines.at(-1)} ${word}`
      if (width(next) <= to || lines.at(-1) === before) lines[lines.length - 1] = next
      else lines.push(before + word)
    }
    return lines
  })
}

// CLOUDLAKE in blocks of five by five, two rows of blocks to a line.
const LETTERS = {
  C: ['01111', '10000', '10000', '10000', '01111'], L: ['10000', '10000', '10000', '10000', '11111'], O: ['01110', '10001', '10001', '10001', '01110'],
  U: ['10001', '10001', '10001', '10001', '01110'], D: ['11110', '10001', '10001', '10001', '11110'], A: ['01110', '10001', '11111', '10001', '10001'],
  K: ['10001', '10010', '11100', '10010', '10001'], E: ['11111', '10000', '11110', '10000', '11111'],
}
// Between the mint of a dark ground and the blue of a light one, so that they can be read on both.
const WATER = [[52, 199, 155], [24, 172, 190], [38, 134, 214]]
function wordmark() {
  const many = process.stdout.hasColors?.(2 ** 24)
  return [0, 2, 4].map((top, n) => {
    const text = [...'CLOUDLAKE'].map((letter) => {
      const [upper, lower = '00000'] = [LETTERS[letter][top], LETTERS[letter][top + 1]]
      return [...upper].map((one, at) => ' ▀▄█'[Number(one) + 2 * Number(lower[at])]).join('')
    }).join(' ')
    return many ? `\x1b[38;2;${WATER[n].join(';')}m${text}\x1b[39m` : cyan(text)
  })
}
