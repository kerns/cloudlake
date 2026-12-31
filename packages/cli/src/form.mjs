// A form that fills the terminal. Every answer can be seen and changed until the
// button is pressed, so there is no step to go back to. What it asks is said by
// the command (create.mjs); this only knows fields, keys and where things go.
import {CANCELLED, bold, cut, ink, inverse, line, pad, screen, typed, width, wrap} from './tui.mjs'

const LABEL = 14
const LIST = 9

/**
 * `fields`, each with what depends on the other answers as a function of them:
 *   id, label, group     fields of one group stand together
 *   auto(values)         its answer until somebody gives another; again when that is emptied
 *   hint                 an example, while there is nothing in it
 *   options(values)      [{value, label, hint}] to choose from; without it, a line to type in
 *   when(values)         whether it is asked at all
 *   check(value, values) what is wrong with it
 *   shape(text)          what becomes of it while somebody types
 *   changes(given, to)   the other answers, when this one becomes `to`
 *   below(values)        a line under it
 *   guide(values)        what to know about it: paragraphs, and commands as they are typed
 * `own`: answers somebody gave already. `button`: {label, does, guide}.
 */
export function formOf({title, text, side = '', fields, own = {}, button}) {
  const given = {...own}
  const values = {}
  const read = () => {
    for (const {id, auto} of fields) values[id] = Object.hasOwn(given, id) ? given[id] : auto?.(values) ?? ''
    return values
  }
  const shown = () => [...fields.filter((one) => one.when?.(values) ?? true), {...button, id: 'button'}]
  const optionsOf = (field) => field.options?.(values)
  const wrong = (field) => (field.id === 'button' ? undefined : field.check?.(values[field.id], values))

  let at = 0
  let edit
  let open
  let leaving = false
  /** The whole guide in place of the form, for windows that have no room for both. */
  let reading = false
  /** For an answer, as wide as the window lets it be. */
  let room = 40
  // Mistakes are told when somebody is done with a field, not while they type.
  const left = new Set()
  const field = () => shown()[at]
  const enter = (to) => {
    const before = field()
    if (before.id !== 'button') left.add(before.id)
    if (!optionsOf(before) && given[before.id] !== undefined) {
      given[before.id] = given[before.id].trim()
      if (!given[before.id] && before.auto) delete given[before.id]
    }
    read()
    const all = shown()
    at = (to + all.length) % all.length
    open = undefined
    begin()
  }
  const begin = () => {
    const {id} = field()
    edit = id === 'button' || optionsOf(field()) ? undefined : {text: values[id], at: [...values[id]].length, all: true}
  }
  const pick = (id, value) => {
    fields.find((one) => one.id === id).changes?.(given, value)
    given[id] = value
    read()
  }
  const send = () => {
    enter(at)
    const bad = shown().findIndex(wrong)
    if (bad < 0) return {value: {...values}}
    enter(bad)
    left.add(field().id)
  }
  read()
  begin()

  function key(pressed) {
    const {name, ctrl, shift} = pressed
    const now = field()
    const options = optionsOf(now)
    // Whatever key keeps somebody here does nothing else.
    if (leaving && name !== 'escape') return void (leaving = false)
    if (reading) return void (reading = false)
    if (pressed.pasted && !edit) return
    if (ctrl && name === 'g') return void (reading = true)
    if (ctrl && name === 's') return send()
    if (open !== undefined) {
      if (name === 'up') open = (open - 1 + options.length) % options.length
      else if (name === 'down') open = (open + 1) % options.length
      else if (name === 'return' || name === 'space') {
        pick(now.id, options[open].value)
        open = undefined
        if (name === 'return') enter(at + 1)
      } else if (name === 'escape' || name === 'left') open = undefined
      return
    }
    if (name === 'escape') {
      if (leaving) return {value: CANCELLED}
      leaving = true
    } else if (name === 'down' || (name === 'tab' && !shift)) enter(at + 1)
    else if (name === 'up' || name === 'tab') enter(at - 1)
    else if (now.id === 'button') {
      if (name === 'return' || name === 'space') return send()
    } else if (options) {
      const is = options.findIndex(({value}) => value === values[now.id])
      const chips = short(options, room)
      if (chips && (name === 'left' || name === 'right')) pick(now.id, options[(is + (name === 'left' ? -1 : 1) + options.length) % options.length].value)
      else if (name === 'space' || name === 'return') {
        if (chips && name === 'return') enter(at + 1)
        else if (chips) pick(now.id, options[(is + 1) % options.length].value)
        else open = Math.max(0, is)
      }
    } else if (name === 'return') enter(at + 1)
    else if (typed(edit, pressed)) {
      edit.text = now.shape?.(edit.text) ?? edit.text
      edit.at = Math.min(edit.at, [...edit.text].length)
      if (edit.text !== values[now.id]) pick(now.id, edit.text)
      left.delete(now.id)
    }
  }

  function draw({columns, rows}) {
    const all = Math.min(columns - 1, 116) - 4
    const beside = all >= 86
    const main = beside ? Math.floor(all * 0.58) : all
    room = main - LABEL - 2
    const now = field()
    const body = []
    let focus = 0
    let group
    for (const one of shown()) {
      if (group !== undefined && one.group !== group) body.push('')
      group = one.group
      const here = one.id === now.id
      const tick = here ? ink.accent('▌') : ' '
      if (here) focus = body.length
      if (one.id === 'button') {
        body.push(`${tick} ${here ? inverse(ink.accent(bold(`  ${one.label}  `))) : ink.lit(ink.accent(`  ${one.label}  `))}`)
        continue
      }
      const label = pad(here ? ink.accent(one.label) : ink.muted(one.label), LABEL)
      const options = optionsOf(one)
      const value = values[one.id]
      if (!options) {
        const text = !here ? cut(value, room - 2) : !edit.text && one.hint ? `${line(edit, 2)}${ink.muted(one.hint)}` : line(edit, room - 2)
        body.push(`${tick} ${label}${ink.field(` ${pad(text, room - 2)} `)}`)
      } else if (short(options, room)) {
        body.push(`${tick} ${label}${chips(options, value, here)}`)
      } else {
        const is = options.findIndex((it) => it.value === value)
        body.push(`${tick} ${label}${ink.field(` ${pad(cut(options[is]?.label ?? '', room - 4), room - 3)}${here ? ink.accent('▾') : ink.muted('▾')} `)}`)
        if (here && open !== undefined) {
          const from = Math.max(0, Math.min(open - Math.floor(LIST / 2), options.length - LIST))
          options.slice(from, from + LIST).forEach(({label: title, hint, value: own}, n) => {
            const on = from + n === open
            const dot = own === value ? ink.accent('●') : ink.muted('○')
            if (on) focus = body.length
            body.push(cut(`${' '.repeat(LABEL + 3)}${on ? ink.accent('›') : ' '} ${dot} ${on ? ink.accent(title) : title}${hint ? `  ${ink.muted(hint)}` : ''}`, main))
          })
          if (options.length > LIST) body.push(`${' '.repeat(LABEL + 7)}${ink.muted(`${open + 1} of ${options.length}`)}`)
        }
      }
      const trouble = left.has(one.id) && wrong(one)
      const below = here && open !== undefined ? [] : trouble ? wrap(trouble, room - 1).map(ink.bad) : one.below?.(values) ? [ink.muted(cut(one.below(values), room - 1))] : []
      body.push(...below.map((text) => `${' '.repeat(LABEL + 3)}${text}`))
    }

    const guideOf = (one) => (one.guide?.(values) ?? []).filter(Boolean)
    const panelOf = (one) => (beside ? box(one.id === 'button' ? '' : one.label, guideOf(one), all - main - 3) : [])
    const underOf = (one) => (beside ? [] : ['', ...guideOf(one).flatMap((text) => wrap(text, all).map(command(text) ? ink.accent : ink.muted))])
    const [panel, under] = [panelOf(now), underOf(now)]
    // The longest one decides what there is room for, so that nothing jumps on the way through the fields.
    const longest = Math.max(...shown().map((one) => Math.max(panelOf(one).length, body.length + underOf(one).length)))
    const guided = beside || rows - longest >= 9
    const keys = leaving ? [ink.warn('Leave setup? Nothing was created.'), hint('Esc', 'leave'), hint('any key', 'stay')]
      : open !== undefined ? [hint('↑↓', 'move'), hint('Enter', 'choose'), hint('Esc', 'close')]
      : [hint('↑↓', 'move'), ...(optionsOf(now) ? [short(optionsOf(now), room) ? hint('←→', 'choose') : hint('Enter', 'list')] : now.id === 'button' ? [hint('Enter', button.does)] : []), ...(now.id === 'button' ? [] : [hint('Ctrl S', `${button.does} now`)]), ...(guided ? [] : [hint('Ctrl G', 'explain')]), hint('Esc', 'leave')]

    const about = [text, ...(guided ? [] : [...wrap(guideOf(now)[0] ?? '', all), ''].slice(0, 2))].flatMap((one) => wrap(one, all))
    const head = [`${bold(title)}${' '.repeat(Math.max(2, all - width(title) - width(side)))}${ink.muted(side)}`, ...about.map((one) => ink.muted(one)), ink.line('─'.repeat(all)), '']
    if (reading) return ['', ...head.slice(0, 1), '', ink.accent(now.label), '', ...guideOf(now).flatMap((one, n) => [...(n && !command(one) ? [''] : []), ...wrap(one, all).map((text) => (command(one) ? ink.accent(text) : text))]), '', hint('any key', 'back')].slice(0, rows).map((one) => (one ? `  ${one}` : one))
    const foot = ['', (width(keys.join(' ')) > all ? keys.filter((one) => !one.includes('Ctrl S')) : keys).join(' ')]
    // What gives way when the window is low: the name of the product, the guide, the space between groups, then what is far from here.
    const free = rows - head.length - foot.length - 1
    // The groups move together before the button is out of sight.
    if (body.length > free) {
      focus -= body.slice(0, focus).filter((one) => !one).length
      body.splice(0, body.length, ...body.filter(Boolean))
    }
    let middle = beside ? Array.from({length: Math.max(body.length, panel.length)}, (_, n) => `${pad(body[n] ?? '', main + 3)}${panel[n] ?? ''}`) : [...body, ...under]
    const mark = free - longest >= MARK.length + 1 && all >= 56 ? [...wordmark(), ''] : []
    if (middle.length > free) middle = beside ? middle.slice(0, Math.max(free, body.length)) : body
    if (middle.length > free) middle = middle.slice(Math.max(0, Math.min(focus - Math.floor(free / 2), middle.length - free))).slice(0, free)
    return ['', ...mark, ...head, ...middle, ...foot].map((one) => (one ? `  ${one}` : one))
  }
  return {draw, key, values}
}

/** `after(values)`: the lines that stay when the window is given back. */
export const form = (options) => screen({full: true, after: options.after, ...formOf(options)})

const hint = (key, does) => ink.field(` ${ink.accent(key)} ${ink.muted(does)} `)
/** Two short answers stand next to each other; more of them make a list. */
const short = (options, room) => options.length <= 2 && options.reduce((all, {label}) => all + width(label) + 5, 0) <= room + 1
const chips = (options, value, here) => options.map((one) => {
  const on = one.value === value
  const text = ` ${on ? '●' : '○'} ${one.label} `
  return on ? ink.lit(here ? ink.accent(text) : text) : ink.field(text)
}).join(' ')

/** A paragraph that is something to type. It belongs to the one before. */
const command = (text) => text.startsWith('npx ')

function box(title, paragraphs, wide) {
  const inner = wide - 4
  const row = (text = '') => `${ink.line('│')} ${pad(text, inner)} ${ink.line('│')}`
  return [
    ink.line(`╭${'─'.repeat(wide - 2)}╮`), ...(title ? [row(ink.accent(title)), row()] : []),
    ...paragraphs.flatMap((one, n) => [...(n && !command(one) ? [row()] : []), ...wrap(one, inner).map((text) => row(command(one) ? ink.accent(text) : text))]),
    ink.line(`╰${'─'.repeat(wide - 2)}╯`),
  ]
}

// CLOUDLAKE in blocks of five by five, two rows of blocks to a line.
const LETTERS = {
  C: ['01111', '10000', '10000', '10000', '01111'], L: ['10000', '10000', '10000', '10000', '11111'], O: ['01110', '10001', '10001', '10001', '01110'],
  U: ['10001', '10001', '10001', '10001', '01110'], D: ['11110', '10001', '10001', '10001', '11110'], A: ['01110', '10001', '11111', '10001', '10001'],
  K: ['10001', '10010', '11100', '10010', '10001'], E: ['11111', '10000', '11110', '10000', '11111'],
}
const MARK = [0, 2, 4].map((top) => [...'CLOUDLAKE'].map((letter) => {
  const [upper, lower = '00000'] = [LETTERS[letter][top], LETTERS[letter][top + 1]]
  return [...upper].map((one, n) => ' ▀▄█'[Number(one) + 2 * Number(lower[n])]).join('')
}).join(' '))
export const wordmark = () => MARK.map((text, n) => ink.mark[n](text))
