// The setup form without a terminal: keys go in, lines come out.
import {describe, expect, it} from 'vitest'
import {idFrom, questions} from '../../packages/cli/src/create.mjs'
import {formOf} from '../../packages/cli/src/form.mjs'
import {CANCELLED, cut, typed, width, wrap} from '../../packages/cli/src/tui.mjs'

const zones = [{id: 'z1', name: 'example.com', status: 'active'}, {id: 'z2', name: 'new.example', status: 'pending'}]
const VALID = /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/
const taken = ['shop', 'shop-2']
const wrong = (id) => (!VALID.test(id) ? 'not an ID' : taken.includes(id) ? `There is already a Worker "${id}"` : undefined)
function start(own = {}, domains = zones) {
  const it = formOf(questions({account: {name: 'Acme'}, own, wrong, domains, workers: 'acme.workers.dev', person: 'Anna Holm', email: 'anna@example.com', folder: true}))
  const press = (...names) => names.map((name) => it.key({name, text: name.length === 1 ? name : undefined})).at(-1)
  return {
    ...it, press, save: () => it.key({name: 's', ctrl: true}),
    type: (text) => [...text].forEach((one) => it.key({name: one === ' ' ? 'space' : one.toLowerCase(), text: one})),
    seen: (columns = 130, rows = 50) => it.draw({columns, rows}).join('\n'),
  }
}

describe('a project ID from a name', () => {
  it('keeps letters that have a mark, and what is not a letter of the alphabet', () => {
    expect(['Cloudlake', 'Kerns Co.', 'Blå Bølge', 'Århus Æbler', 'Straße & Söhne', '2026 Site', 'x', '東京', '  '].map((one) => idFrom(one))).toEqual([
      'cloudlake', 'kerns-co', 'bla-bolge', 'arhus-aebler', 'strasse-sohne', 'site', 'x-cloudlake', 'cloudlake', 'cloudlake',
    ])
    expect(idFrom('a very long name that goes on and on and on for ever')).toMatch(VALID)
  })
  it('gets a number when it is taken', () => {
    expect(idFrom('Shop', wrong)).toBe('shop-3')
    expect(idFrom('a'.repeat(60), (id) => (id === 'a'.repeat(40) ? 'taken' : wrong(id)))).toMatch(VALID)
  })
})

describe('the setup form', () => {
  it('can be sent as it is', () => {
    expect(start().save()).toEqual({value: {title: 'Cloudlake', id: 'cloudlake', domain: '', host: '', region: '', person: 'Anna Holm', email: 'anna@example.com', studio: true}})
  })

  it('makes the ID from the name, until somebody gives another one or empties it', () => {
    const it = start()
    it.type('My Shop')
    expect(it.values).toMatchObject({title: 'My Shop', id: 'my-shop'})
    it.press('down')
    it.type('Shop DK')
    it.press('up')
    it.type('Something')
    expect(it.values).toMatchObject({title: 'Something', id: 'shop-dk'})
    it.press('down', 'backspace', 'down')
    expect(it.values.id).toBe('something')
    expect(it.seen()).toContain('https://something.acme.workers.dev')
  })

  it('lets somebody choose a domain, and change their mind', () => {
    const it = start()
    it.press('down', 'down', 'return', 'down', 'return')
    expect(it.values).toMatchObject({domain: 'example.com', host: 'cloudlake.example.com'})
    expect(it.seen()).toContain('cloudlake.example.com')
    // Enter took it and went on to the address; Esc closes the list and leaves the answer.
    it.press('up', 'return', 'down', 'escape')
    expect(it.values.domain).toBe('example.com')
    it.press('return', 'up', 'return')
    expect(it.save().value).toMatchObject({domain: '', host: ''})
    expect(it.seen()).not.toContain('cloudlake.example.com')
  })

  it('takes an address along to another domain, and lets no other one through', () => {
    const it = start({}, [...zones, {id: 'z3', name: 'example.org', status: 'active'}])
    it.press('down', 'down', 'return', 'down', 'return')
    it.type('https://CMS.example.com')
    expect(it.values.host).toBe('cms.example.com')
    it.press('up', 'return', 'down', 'down', 'return')
    expect(it.save().value).toMatchObject({domain: 'example.org', host: 'cms.example.org'})
    it.press('up', 'down')
    const other = start({domain: 'example.com', host: 'cms.example.org'}, [...zones, {id: 'z3', name: 'example.org', status: 'active'}])
    expect(other.save()).toBeUndefined()
    expect(other.seen()).toContain('An address under example.com')
  })

  it('gets through with Enter alone, and changes nothing on the way', () => {
    const it = start()
    it.press('down', 'down', 'right', 'down', 'right')
    expect(it.values).toMatchObject({domain: '', region: ''})
    const all = start()
    let sent
    for (let n = 0; n < 12 && !sent; n++) sent = all.press('return')
    expect(sent.value).toMatchObject({id: 'cloudlake', domain: '', region: ''})
  })

  it('is not sent by what is pasted, or by the key that says to stay', () => {
    const it = start()
    it.press('up')
    expect(it.key({name: 'space', text: ' ', pasted: true})).toBeUndefined()
    it.press('escape')
    expect(it.press('return')).toBeUndefined()
    expect(it.press('return').value.id).toBe('cloudlake')
  })

  it('goes to the first mistake instead of being sent', () => {
    const it = start()
    it.press('down')
    it.type('shop')
    expect(it.seen()).not.toContain('already a Worker')
    expect(it.save()).toBeUndefined()
    expect(it.seen()).toContain('There is already a Worker "shop"')
    it.type('shoe')
    expect(it.save().value.id).toBe('shoe')
    const other = start({domain: 'new.example'})
    expect(other.save()).toBeUndefined()
    expect(other.seen()).toContain('not active yet')
  })

  it('leaves only when asked twice', () => {
    const it = start()
    expect(it.press('escape')).toBeUndefined()
    expect(it.seen()).toContain('Nothing was made')
    expect(it.press('down')).toBeUndefined()
    expect(it.press('escape')).toBeUndefined()
    expect(it.press('escape')).toEqual({value: CANCELLED})
  })

  it('starts with what was given as options', () => {
    expect(start({title: 'Acme', region: 'eu'}).save().value).toMatchObject({title: 'Acme', id: 'acme', region: 'eu'})
  })

  it('fits every window, with the field one is at in sight', () => {
    for (const [columns, rows] of [[200, 60], [130, 30], [91, 24], [80, 24], [60, 16], [40, 12]]) {
      const it = start({domain: 'example.com'})
      for (let n = 0; n < 12; n++) {
        const lines = it.draw({columns, rows})
        expect(lines.length).toBeLessThanOrEqual(rows)
        expect(lines.some((one) => one.includes('▌')), `${columns}x${rows} ${n}`).toBe(true)
        if (columns >= 60) expect(Math.max(...lines.map(width))).toBeLessThan(columns)
        it.press('down')
      }
    }
  })
})

describe('text in a terminal', () => {
  it('is typed, moved in and deleted', () => {
    const state = {text: 'Cloudlake', at: 9, all: true}
    const press = (name, more) => typed(state, {name, ...more})
    press('h', {text: 'H'}); press('å', {text: 'å'}); press('🙂', {text: '🙂'})
    expect(state).toEqual({text: 'Hå🙂', at: 3, all: false})
    press('left'); press('backspace'); press('end'); press('x', {text: 'x'})
    expect(state).toEqual({text: 'H🙂x', at: 3, all: false})
    expect(press('f5')).toBe(false)
    press('u', {ctrl: true})
    expect(state.text).toBe('')
  })
  it('is cut and wrapped by how wide it is, not by how many characters', () => {
    expect(cut('東京タワー', 5)).toBe('東京…')
    expect(cut('short', 5)).toBe('short')
    expect(wrap('one two three', 7)).toEqual(['one two', 'three'])
  })
})
