// How the command line talks to a person, and to a program: without a terminal
// nothing is ever asked. What is missing is then an error that says what to add.
import {spawn} from 'node:child_process'
import {CANCELLED, bold, cut, ink, line, pad, screen, typed, width, working, wrap} from './tui.mjs'

/** A mistake or refusal to show as it is, without a stack trace. `code` 2: the command was not complete. */
export class Refused extends Error {
  constructor(message, {code = 1, ...more} = {}) {
    super(message)
    Object.assign(this, {code, more})
  }
}

export const mode = {json: false, yes: false}
export const interactive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY && !process.env.CI && !mode.json)

export {bold}
export const dim = (text) => ink.muted(text)
export const green = (text) => ink.accent(text)
export const red = (text) => ink.bad(text)
export const yellow = (text) => ink.warn(text)

/** For people; with --json it goes to the error stream, so that the answer stays clean. */
export const say = (text = '') => (mode.json ? console.error(text) : console.log(text))
export const done = (text) => say(`${green('✓')} ${text}`)
export const note = (text) => say(`${yellow('!')} ${text}`)
/** Something good to know, but not needed to go on. */
export const aside = (text) => say(wrap(text, Math.min(process.stdout.columns || 100, 100) - 3).map((one) => `  ${dim(one)}`).join('\n'))
export const answer = (value, text) => console.log(mode.json ? JSON.stringify(value, null, 2) : text)

const kept = (value) => {
  if (value === CANCELLED) throw new Refused('Stopped. Nothing more was changed.', {code: 130})
  return value
}
/** `flag` is what somebody without a terminal has to give instead. */
const must = (flag) => {
  if (!interactive()) throw new Refused(`Add ${flag}. There is no terminal here to ask on.`, {code: 2, missing: flag})
}
const keys = (...all) => `  ${all.map(([key, does]) => `${ink.accent(key)} ${ink.muted(does)}`).join('   ')}`
/** What stays on the screen: the question, and what was answered. */
const answered = (message, said) => [`${ink.accent('✓')} ${message}  ${ink.muted(said)}`]

/** One line to type in. An empty one gives `start`. */
async function typing(message, {start = '', hint = '', check, hide = false}) {
  const state = {text: start, at: [...start].length, all: true}
  let wrong
  return kept(await screen({
    draw: ({columns}) => [
      bold(message), `${ink.accent('▌')} ${state.text || !hint ? line(state, Math.min(columns - 4, 100), {hide}) : `${line(state, 2)}${ink.muted(hint)}`}`,
      wrong ? `  ${ink.bad(wrong)}` : keys(['Enter', 'go on'], ['Esc', 'cancel']),
    ],
    key(pressed) {
      if (pressed.name === 'escape') return {value: CANCELLED}
      if (pressed.name === 'return') {
        const value = (state.text || start).trim()
        wrong = check?.(value)
        return wrong ? undefined : {value}
      }
      if (typed(state, pressed)) wrong = undefined
    },
    after: (value) => answered(message, hide ? '•'.repeat(8) : value || 'nothing'),
  }))
}
export async function ask(message, {flag, ...more} = {}) {
  must(flag)
  return typing(message, more)
}
export async function secret(message, {flag}) {
  must(flag)
  return typing(message, {hide: true})
}

const ROWS = 10
/** A list. `ticked`: any number of them, and those that are; otherwise one. */
async function listing(message, options, {start, ticked}) {
  let at = Math.max(0, options.findIndex(([value]) => value === start))
  const on = new Set(ticked)
  const wide = Math.min(40, Math.max(...options.map(([, label]) => width(label))))
  return kept(await screen({
    draw({columns, rows}) {
      const many = Math.max(3, Math.min(ROWS, rows - 4))
      const from = Math.max(0, Math.min(at - Math.floor(many / 2), options.length - many))
      return [
        bold(message),
        ...options.slice(from, from + many).map(([value, label, hint], n) => {
          const here = from + n === at
          const box = ticked ? (on.has(value) ? ink.accent('■') : ink.muted('□')) : here ? ink.accent('●') : ink.muted('○')
          return cut(`${here ? ink.accent('▌') : ' '} ${box} ${pad(here ? ink.accent(label) : label, hint ? wide : 0)}${hint ? `  ${ink.muted(hint)}` : ''}`, columns - 1)
        }),
        ...(options.length > many ? [`  ${ink.muted(`${at + 1} of ${options.length}`)}`] : []),
        keys(['↑↓', 'move'], ...(ticked ? [['Space', 'on or off'], ['Enter', 'go on']] : [['Enter', 'choose']]), ['Esc', 'cancel']),
      ]
    },
    key({name, pasted}) {
      if (pasted) return
      if (name === 'escape') return {value: CANCELLED}
      if (name === 'up' || name === 'k') at = (at - 1 + options.length) % options.length
      else if (name === 'down' || name === 'j' || name === 'tab') at = (at + 1) % options.length
      else if (ticked && name === 'space') on.delete(options[at][0]) || on.add(options[at][0])
      else if (name === 'return') return {value: ticked ? options.map(([value]) => value).filter((value) => on.has(value)) : options[at][0]}
    },
    after: (value) => answered(message, ticked ? options.filter(([one]) => value.includes(one)).map(([, label]) => label).join(', ') || 'none' : options.find(([one]) => one === value)[1]),
  }))
}
/** `options`: [value, title, hint]. */
export async function choose(message, options, {flag, start} = {}) {
  must(flag)
  return listing(message, options, {start})
}
/** Any number of them; `start` has those that are ticked already. */
export async function several(message, options, {flag, start = []} = {}) {
  must(flag)
  return listing(message, options, {ticked: start})
}
export async function sure(message, {flag = '--yes', start = true} = {}) {
  if (mode.yes) return true
  must(flag)
  let yes = start
  return kept(await screen({
    draw: () => [bold(message), `${ink.accent('▌')} ${[[true, 'Yes'], [false, 'No']].map(([value, label]) => (value === yes ? ink.lit(ink.accent(` ● ${label} `)) : ink.field(` ○ ${label} `))).join(' ')}   ${ink.accent('←→')} ${ink.muted('choose')}   ${ink.accent('Enter')} ${ink.muted('go on')}`],
    key({name, pasted}) {
      if (pasted) return
      if (name === 'escape') return {value: CANCELLED}
      if (name === 'y' || name === 'n') return {value: name === 'y'}
      if (['left', 'right', 'up', 'down', 'tab', 'space'].includes(name)) yes = !yes
      else if (name === 'return') return {value: yes}
    },
    after: (value) => answered(message, value ? 'Yes' : 'No'),
  }))
}

let busy = false
/** Shows that something is going on, and nothing of it afterwards. */
export async function waiting(text, work) {
  if (busy || !process.stdout.isTTY || mode.json || process.env.CI) return work()
  busy = true
  const line = await working(text)
  try {
    return await work()
  } finally {
    line.close()
    busy = false
  }
}
/** Shows that something is going on, and its result: `work` returns the text for it. */
export async function during(text, work) {
  if (!process.stdout.isTTY || mode.json || process.env.CI) {
    const said = await work(() => {})
    done(said ?? text)
    return
  }
  busy = true
  const line = await working(text)
  try {
    line.end(ink.accent('✓'), (await work((next) => line.say(next))) ?? text)
  } catch (error) {
    line.end(ink.bad('✗'), text)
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
