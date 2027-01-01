// The questions of `cloudlake create` without a terminal: answers go in, and what was asked comes out.
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {flow, idFrom, whatNow} from '../../packages/cli/src/flow.mjs'
import {folderProblem, freeName, makeProject} from '../../packages/cli/src/project.mjs'
import {cut, table, wrap} from '../../packages/cli/src/ui.mjs'

const zones = [{id: 'z1', name: 'example.com', status: 'active'}, {id: 'z2', name: 'new.example', status: 'pending'}, {id: 'z3', name: 'example.org', status: 'active'}]
const VALID = /^[a-z][a-z0-9-]{1,40}[a-z0-9]$/
const taken = ['shop', 'shop-cloudlake', 'shop-cloudlake-2']
const wrong = (id) => (!VALID.test(id) ? 'not an ID' : taken.includes(id) ? `There is already a Worker "${id}"` : undefined)

/** `answers`: what somebody says to each question in turn. Nothing (undefined) takes what is suggested. */
async function talk(answers, given = {}) {
  const asked = []
  const refused = []
  const boxes = []
  const left = [...answers]
  const next = (message, suggested) => {
    asked.push(message)
    if (!left.length) throw new Error(`Nobody answers: ${message}`)
    return left.shift() ?? suggested
  }
  const result = await flow({wrong, domains: zones, workers: 'acme.workers.dev', person: 'Anna Holm', email: 'anna@example.com', ...given}, {
    async ask(message, {start = '', check}) {
      for (;;) {
        const text = next(message, start)
        const problem = check?.(text)
        if (!problem) return text
        refused.push(problem)
      }
    },
    async choose(message, options, {start} = {}) {
      const value = next(message, start ?? options[0][0])
      const option = options.find((one) => one[0] === value)
      expect(option, `${message} has no ${value}`).toBeDefined()
      expect(option[3], `${message}: ${value} is only shown`).toBeFalsy()
      return value
    },
    show: (title, rows) => boxes.push([title, Object.fromEntries(rows)]),
  })
  expect(left).toEqual([])
  return {result, asked, refused, boxes}
}

let folder
const before = process.cwd()
beforeAll(() => { folder = mkdtempSync(join(tmpdir(), 'cloudlake-flow-')) })
afterAll(() => { process.chdir(before); rmSync(folder, {recursive: true, force: true}) })

describe('a project ID from a name', () => {
  it('keeps letters that have a mark, and what is not a letter of the alphabet', () => {
    expect(['Cloudlake', 'Smith Co.', "Anna's Lake", 'Blå Bølge', 'Århus Æbler', 'Straße & Söhne', '2026 Site', 'x', '東京', '  '].map((one) => idFrom(one))).toEqual([
      'cloudlake', 'smith-co-cloudlake', 'annas-lake-cloudlake', 'bla-bolge-cloudlake', 'arhus-aebler-cloudlake', 'strasse-sohne-cloudlake', 'site-cloudlake', 'x-cloudlake', 'cloudlake', '',
    ])
    expect(idFrom('a very long name that goes on and on and on for ever')).toMatch(VALID)
  })
  it('gets a number when it is taken', () => {
    expect(idFrom('Shop', wrong)).toBe('shop-cloudlake-3')
    expect(idFrom('a'.repeat(60), (id) => (/a-cloudlake$/.test(id) ? 'taken' : wrong(id)))).toMatch(VALID)
  })
})

describe('the questions of create', () => {
  it('are a name, what to start with, and whether that is right', async () => {
    const {result, asked, boxes} = await talk(['Acme Website', undefined, undefined])
    expect(asked).toEqual(['What is your project called?', 'What do you want to start with?', 'Create it?'])
    expect(result).toEqual({title: 'Acme Website', start: 'demo', id: 'acme-website-cloudlake', host: '', region: '', email: 'anna@example.com', person: 'Anna Holm', folder: 'acme-website'})
    expect(boxes).toEqual([['Acme Website', {Folder: './acme-website', Address: 'https://acme-website-cloudlake.acme.workers.dev', Admin: 'anna@example.com', Region: 'Automatic, close to you', 'Project ID': 'acme-website-cloudlake'}]])
  })

  it('have no default for the name', async () => {
    const {refused, result} = await talk(['', 'Kiosk', 'none', undefined])
    expect(refused).toEqual(['Enter a name, such as Acme Website'])
    expect(result).toMatchObject({title: 'Kiosk', start: 'none', folder: undefined})
  })

  it('are not asked again when options have the answers', async () => {
    const {asked, result} = await talk([undefined], {own: {title: 'Acme', region: 'eu', start: 'demo'}})
    expect(asked).toEqual(['Create it?'])
    expect(result).toMatchObject({title: 'Acme', id: 'acme-cloudlake', region: 'eu'})
  })

  it('let everything be changed, and what follows from the name follows it', async () => {
    const {result, boxes} = await talk(['Acme', undefined, false, 'title', 'Kiosk', false, 'region', 'eu', false, 'email', 'bo@example.com', 'Bo', false, 'start', 'none', false, '', true])
    expect(result).toEqual({title: 'Kiosk', start: 'none', id: 'kiosk-cloudlake', host: '', region: 'eu', email: 'bo@example.com', person: 'Bo', folder: undefined})
    expect(boxes.at(-1)[1]).not.toHaveProperty('Folder')
  })

  it('keep an ID that somebody typed when the name changes', async () => {
    const {result} = await talk(['Acme', undefined, false, 'id', 'my-lake', false, 'title', 'Kiosk', true])
    expect(result).toMatchObject({title: 'Kiosk', id: 'my-lake'})
  })

  it('suggest an address under a domain, take a pasted one, and refuse one that is somewhere else', async () => {
    const {result, refused} = await talk(['Acme', undefined, false, 'host', 'example.com', undefined, false, 'host', 'example.org', 'cms.example.com', 'https://CMS.example.org/admin', true])
    expect(result.host).toBe('cms.example.org')
    expect(refused).toEqual(['Enter an address under example.org, such as cms.example.org'])
    expect((await talk(['Acme', undefined, false, 'host', 'example.com', undefined, false, 'host', '', true])).result.host).toBe('')
  })

  it('do not suggest an address that another Cloudlake uses', async () => {
    const {result, refused} = await talk(['Shoes', undefined, false, 'host', 'example.com', 'cms.example.com', undefined, true], {used: ['cms.example.com']})
    expect(refused).toEqual(['Another Cloudlake uses this address'])
    expect(result.host).toBe('shoes.example.com')
  })

  it('come back to what cannot be as it is before they go on', async () => {
    const {asked, refused, result} = await talk([undefined, 'shoe', undefined], {own: {title: 'Shop', id: 'shop', start: 'none'}})
    expect(asked).toEqual(['Project ID, for your code. You cannot change it later', 'Project ID, for your code. You cannot change it later', 'Create it?'])
    expect(refused).toEqual(['There is already a Worker "shop"'])
    expect(result.id).toBe('shoe')
    expect((await talk(['cms.example.com', undefined], {own: {title: 'Acme', start: 'none', host: 'cms.new.example'}}).catch((error) => error)).message).toContain('has no')
    expect((await talk(['anna@example.com', undefined, undefined], {own: {title: 'Acme', start: 'none'}, email: ''})).result.email).toBe('anna@example.com')
  })

  it('offer only the backend first in the folder of a website', async () => {
    expect((await talk(['Acme', undefined, undefined], {here: {uses: true, packages: true}})).result).toMatchObject({start: 'none', folder: undefined})
  })

  it('suggest a folder that is not there yet', async () => {
    process.chdir(folder)
    mkdirSync('acme')
    expect((await talk(['Acme', undefined, undefined])).result.folder).toBe('acme')
    writeFileSync('acme/notes.txt', 'mine')
    expect((await talk(['Acme', undefined, undefined])).result.folder).toBe('acme-2')
    expect(freeName('acme')).toBe('acme-2')
    const {refused, result} = await talk(['Acme', undefined, false, 'folder', 'acme', './sites/acme', true])
    expect(refused).toEqual([folderProblem('acme')])
    expect(result.folder).toBe('sites/acme')
    process.chdir(before)
  })
})

it('offers what to do next until nothing is left, or somebody is done', async () => {
  const did = []
  const thing = (key, end) => ({key, label: key, does: async () => { did.push(key); return end }})
  const seen = []
  const run = (answers, things) => whatNow(things, {choose: async (_, options) => { seen.push(options.map(([key]) => key)); return answers.shift() }})
  expect(await run(['site', 'dev'], [thing('password'), thing('site'), undefined, thing('dev', 'end')])).toBe('end')
  expect(did).toEqual(['site', 'dev'])
  expect(seen).toEqual([['password', 'site', 'dev', ''], ['password', 'dev', '']])
  expect(await run([''], [thing('password')])).toBeUndefined()
  expect(await run(['password'], [thing('password')])).toBeUndefined()
  expect(did).toEqual(['site', 'dev', 'password'])
})

it('makes a project that npm accepts, whatever it is called', () => {
  const at = join(folder, 'Ånna & Co')
  makeProject(at, {title: "Anna's $& Lake", name: 'annas-lake-cloudlake'})
  const made = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'))
  expect(made).toMatchObject({name: 'nna-co', private: true, workspaces: ['website', 'studio'], scripts: {dev: 'node dev.mjs', 'deploy:studio': 'npx cloudlake studio ./studio --deploy -c annas-lake-cloudlake'}})
  expect(readFileSync(join(at, 'README.md'), 'utf8')).toMatch(/^# Anna's \$& Lake\n/)
  // The website keeps a key in .dev.vars, and .env.local may have others.
  expect(readFileSync(join(at, '.gitignore'), 'utf8').split('\n')).toEqual(expect.arrayContaining(['node_modules', '.dev.vars*']))
})

it('cuts, wraps and lines up text by how wide it is, not by how many characters', () => {
  expect(cut('東京タワー', 5)).toBe('東京…')
  expect(cut('short', 5)).toBe('short')
  expect(wrap('one two three', 7)).toEqual(['one two', 'three'])
  expect(wrap('  one two\n\nthree', 6)).toEqual(['  one', '  two', '', 'three'])
  expect(table([['東京', 'a'], ['x', 'b']])).toBe('東京   a\nx      b')
})
