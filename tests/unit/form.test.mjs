// The setup form without a terminal: keys go in, lines come out.
import {describe, expect, it} from 'vitest'
import {idFrom, questions} from '../../packages/cli/src/create.mjs'
import {formOf} from '../../packages/cli/src/form.mjs'
import {CANCELLED, cut, typed, width, wrap} from '../../packages/cli/src/tui.mjs'

const zones = [{id: 'z1', name: 'example.com', status: 'active'}, {id: 'z2', name: 'new.example', status: 'pending'}]
const VALID = /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/
const taken = ['shop', 'shop-cloudlake', 'shop-cloudlake-2']
const wrong = (id) => (!VALID.test(id) ? 'not an ID' : taken.includes(id) ? `There is already a Worker "${id}"` : undefined)
function start(own = {title: 'Cloudlake'}, domains = zones, used = []) {
  const it = formOf(questions({account: {name: 'Acme'}, own, wrong, domains, used, workers: 'acme.workers.dev', person: 'Anna Holm', email: 'anna@example.com', folder: true}))
  const press = (...names) => names.map((name) => it.key({name, text: name.length === 1 ? name : undefined})).at(-1)
  return {
    ...it, press, save: () => it.key({name: 's', ctrl: true}),
    type: (text) => [...text].forEach((one) => it.key({name: one === ' ' ? 'space' : one.toLowerCase(), text: one})),
    seen: (columns = 130, rows = 50) => it.draw({columns, rows}).join('\n'),
  }
}

describe('a project ID from a name', () => {
  it('keeps letters that have a mark, and what is not a letter of the alphabet', () => {
    expect(['Cloudlake', 'Smith Co.', 'Blå Bølge', 'Århus Æbler', 'Straße & Söhne', '2026 Site', 'x', '東京', '  '].map((one) => idFrom(one))).toEqual([
      'cloudlake', 'smith-co-cloudlake', 'bla-bolge-cloudlake', 'arhus-aebler-cloudlake', 'strasse-sohne-cloudlake', 'site-cloudlake', 'x-cloudlake', 'cloudlake', '',
    ])
    expect(idFrom('a very long name that goes on and on and on for ever')).toMatch(VALID)
  })
  it('gets a number when it is taken', () => {
    expect(idFrom('Shop', wrong)).toBe('shop-cloudlake-3')
    expect(idFrom('a'.repeat(60), (id) => (/a-cloudlake$/.test(id) ? 'taken' : wrong(id)))).toMatch(VALID)
  })
})

describe('the setup form', () => {
  it('can be sent as it is', () => {
    expect(start().save()).toEqual({value: {title: 'Cloudlake', id: 'cloudlake', domain: '', host: '', region: '', person: 'Anna Holm', email: 'anna@example.com', studio: true, demo: false}})
  })

  it('asks for a name and gives an example, not a default', () => {
    const it = start({})
    expect(it.seen()).toContain('Acme Website')
    expect(it.values).toMatchObject({title: '', id: '', host: ''})
    expect(it.save()).toBeUndefined()
    expect(it.seen()).toContain('Enter a name, such as Acme Website')
    it.type('Kiosk')
    expect(it.save().value).toMatchObject({title: 'Kiosk', id: 'kiosk-cloudlake'})
  })

  it('explains a field on a page of its own when the window is small', () => {
    const it = start()
    expect(it.seen(130, 50)).not.toContain('Ctrl G')
    expect(it.seen(80, 24)).toContain('Ctrl G')
    it.key({name: 'g', ctrl: true})
    expect(it.seen(80, 24).replace(/\s+/g, ' ')).toContain('You can also run several websites from one Cloudlake')
    expect(it.press('return')).toBeUndefined()
    expect(it.seen(80, 24)).toContain('Project ID')
  })

  it('says what cannot be changed, and keeps the button in sight', () => {
    const it = start()
    for (const size of [[130, 50], [80, 24]]) {
      const lines = it.seen(...size).split('\n')
      for (const label of ['Project ID', 'Region']) expect(lines[lines.findIndex((one) => one.includes(label)) + 1]).toContain('You cannot change this later')
      expect(lines.filter((one) => /^\W*Create\W*(│.*)?$/.test(one.replace(/\x1b\[[\d;]*m/g, '')))).toHaveLength(1)
      expect(it.seen(...size).replace(/\s+/g, ' ')).toContain('You can change the name later, but not')
    }
  })

  it('does not suggest an address that another Cloudlake uses', () => {
    const it = start({title: 'Shoes', domain: 'example.com'}, zones, ['cms.example.com'])
    expect(it.values.host).toBe('shoes-cloudlake.example.com')
    it.press('down', 'down', 'down')
    it.type('cms.example.com')
    expect(it.save()).toBeUndefined()
    expect(it.seen()).toContain('Another Cloudlake uses this address')
  })

  it('makes the ID from the name, until somebody gives another one or empties it', () => {
    const it = start()
    it.type('My Shop')
    expect(it.values).toMatchObject({title: 'My Shop', id: 'my-shop-cloudlake'})
    it.press('down')
    it.type('Shop DK')
    it.press('up')
    it.type('Something')
    expect(it.values).toMatchObject({title: 'Something', id: 'shop-dk'})
    it.press('down', 'backspace', 'down')
    expect(it.values.id).toBe('something-cloudlake')
    expect(it.seen()).toContain('https://something-cloudlake.acme.workers.dev')
  })

  it('lets somebody choose a domain, and change their mind', () => {
    const it = start()
    it.press('down', 'down', 'return', 'down', 'return')
    expect(it.values).toMatchObject({domain: 'example.com', host: 'cms.example.com'})
    expect(it.seen()).toContain('cms.example.com')
    // Enter took it and went on to the address; Esc closes the list and leaves the answer.
    it.press('up', 'return', 'down', 'escape')
    expect(it.values.domain).toBe('example.com')
    it.press('return', 'up', 'return')
    expect(it.save().value).toMatchObject({domain: '', host: ''})
    expect(it.seen()).not.toContain('cms.example.com')
  })

  it('takes an address along to another domain, and lets no other one through', () => {
    const it = start({title: 'Cloudlake'}, [...zones, {id: 'z3', name: 'example.org', status: 'active'}])
    it.press('down', 'down', 'return', 'down', 'return')
    it.type('https://CMS.example.com')
    expect(it.values.host).toBe('cms.example.com')
    it.press('up', 'return', 'down', 'down', 'return')
    expect(it.save().value).toMatchObject({domain: 'example.org', host: 'cms.example.org'})
    it.press('up', 'down')
    const other = start({title: 'Cloudlake', domain: 'example.com', host: 'cms.example.org'}, [...zones, {id: 'z3', name: 'example.org', status: 'active'}])
    expect(other.save()).toBeUndefined()
    expect(other.seen()).toContain('Enter an address under example.com')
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
    const other = start({title: 'Cloudlake', domain: 'new.example'})
    expect(other.save()).toBeUndefined()
    expect(other.seen()).toContain('not active yet')
  })

  it('leaves only when asked twice', () => {
    const it = start()
    expect(it.press('escape')).toBeUndefined()
    expect(it.seen()).toContain('Nothing was created')
    expect(it.press('down')).toBeUndefined()
    expect(it.press('escape')).toBeUndefined()
    expect(it.press('escape')).toEqual({value: CANCELLED})
  })

  it('starts with what was given as options', () => {
    expect(start({title: 'Acme', region: 'eu'}).save().value).toMatchObject({title: 'Acme', id: 'acme-cloudlake', region: 'eu'})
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
