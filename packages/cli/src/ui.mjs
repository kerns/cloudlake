// How the command line talks to a person, and to a program: without a terminal
// nothing is ever asked. What is missing is then an error that says what to add.
import {spawn} from 'node:child_process'
import * as clack from '@clack/prompts'

/** A mistake or refusal to show as it is, without a stack trace. `code` 2: the command was not complete. */
export class Refused extends Error {
  constructor(message, {code = 1, ...more} = {}) {
    super(message)
    Object.assign(this, {code, more})
  }
}

export const mode = {json: false, yes: false}
export const interactive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY && !process.env.CI && !mode.json)

const colour = (code) => (text) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text)
export const dim = colour(2)
export const bold = colour(1)
export const green = colour(32)
export const red = colour(31)
export const yellow = colour(33)

/** For people; with --json it goes to the error stream, so that the answer stays clean. */
export const say = (text = '') => (mode.json ? console.error(text) : console.log(text))
export const done = (text) => say(`${green('✓')} ${text}`)
export const note = (text) => say(`${yellow('!')} ${text}`)
export const answer = (value, text) => console.log(mode.json ? JSON.stringify(value, null, 2) : text)

const kept = (value) => {
  if (clack.isCancel(value)) throw new Refused('Stopped. Nothing more was changed.', {code: 130})
  return value
}
/** `flag` is what somebody without a terminal has to give instead. */
const must = (flag) => {
  if (!interactive()) throw new Refused(`Add ${flag}. There is no terminal here to ask on.`, {code: 2, missing: flag})
}
export async function ask(message, {flag, start = '', hint, check} = {}) {
  must(flag)
  const typed = kept(await clack.text({message, placeholder: hint ?? start, defaultValue: start, validate: (value) => check?.(value || start)}))
  return (typed || start).trim()
}
export async function secret(message, {flag}) {
  must(flag)
  return kept(await clack.password({message})).trim()
}
/** `options`: [value, title, hint]. */
export async function choose(message, options, {flag, start} = {}) {
  must(flag)
  return kept(await clack.select({message, options: options.map(([value, label, hint]) => ({value, label, hint})), initialValue: start}))
}
/** Any number of them; `start` has those that are ticked already. */
export async function several(message, options, {flag, start = []} = {}) {
  must(flag)
  return kept(await clack.multiselect({message, options: options.map(([value, label, hint]) => ({value, label, hint})), initialValues: start, required: false}))
}
export async function sure(message, {flag = '--yes', start = true} = {}) {
  if (mode.yes) return true
  must(flag)
  return kept(await clack.confirm({message, initialValue: start}))
}

/** Shows that something is going on, and its result: `work` returns the text for it. */
export async function during(text, work) {
  if (!process.stdout.isTTY || mode.json || process.env.CI) {
    const said = await work(() => {})
    done(said ?? text)
    return
  }
  const spinner = clack.spinner({cancelMessage: `Stopped. ${mode.stopped ?? ''}`})
  spinner.start(text)
  // Its first picture comes after 80 ms, and much of the work lets nothing else run.
  await pause(100)
  try {
    spinner.stop((await work((next) => spinner.message(next))) ?? text)
  } catch (error) {
    spinner.error(text)
    throw error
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
  const plain = (text) => String(text).replace(/\x1b\[\d+m/g, '')
  const wide = rows[0]?.map((_, n) => Math.max(...rows.map((row) => plain(row[n] ?? '').length))) ?? []
  return rows.map((row) => row.map((cell, n) => (n === row.length - 1 ? cell : cell + ' '.repeat(wide[n] - plain(cell).length))).join('   ').trimEnd()).join('\n')
}
