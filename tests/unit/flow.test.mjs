// The questions of `cloudlake create` without a terminal: answers go in, and what was asked comes out.
import {execFileSync} from 'node:child_process'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, dirname, join} from 'node:path'
import {stripVTControlCharacters} from 'node:util'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {flow, idFrom, whatNow} from '../../packages/cli/src/flow.mjs'
import {ignore, inGit} from '../../packages/cli/src/places.mjs'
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
  const notes = []
  const lists = []
  const left = [...answers]
  const next = (message, suggested) => {
    asked.push(message)
    if (!left.length) throw new Error(`Nobody answers: ${message}`)
    return left.shift() ?? suggested
  }
  const result = await flow({wrong, domains: [], workers: 'acme.workers.dev', person: 'Anna Holm', email: 'anna@example.com', ...given}, {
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
      lists.push([message, options.map(([, label]) => stripVTControlCharacters(label))])
      const option = options.find((one) => one[0] === value)
      expect(option, `${message} has no ${value}`).toBeDefined()
      expect(option[3], `${message}: ${value} is only shown`).toBeFalsy()
      return value
    },
    show: (title, rows) => boxes.push([title, Object.fromEntries(rows)]),
    note: (text) => notes.push(text),
    sure: async (message) => next(message, true),
  })
  expect(left).toEqual([])
  return {result, asked, refused, boxes, notes, lists}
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
    expect(boxes).toEqual([['Acme Website', {Folder: './acme-website', Website: 'https://acme-website-cloudlake-website.acme.workers.dev', Studio: 'https://acme-website-cloudlake-studio.acme.workers.dev', Dashboard: 'https://acme-website-cloudlake.acme.workers.dev/admin', Admin: 'anna@example.com', Region: 'Automatic, close to you', 'Project ID': 'acme-website-cloudlake'}]])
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

  it('show what everything is now in the list of what to change', async () => {
    const {lists} = await talk(['Acme', undefined, false, 'region', 'weur', false, '', true])
    expect(lists.filter(([message]) => message === 'What do you want to change?').map(([, lines]) => lines.find((one) => one.startsWith('Region')))).toEqual(['Region      Automatic, close to you', 'Region      Western Europe'])
    expect(lists.at(-2)[1]).toEqual(['Name        Acme', 'Start with  A demo website and a Studio', 'Folder      acme', 'Address     workers.dev', 'Admin       anna@example.com', 'Region      Western Europe', 'Project ID  acme-cloudlake', 'Nothing'])
  })

  it('keep an ID that somebody typed when the name changes', async () => {
    const {result} = await talk(['Acme', undefined, false, 'id', 'my-lake', false, 'title', 'Kiosk', true])
    expect(result).toMatchObject({title: 'Kiosk', id: 'my-lake'})
  })

  describe('about the address', () => {
    const own = {domains: zones}
    it('come only when the account has a domain that is ready', async () => {
      expect((await talk(['Acme', undefined, undefined], {domains: [zones[1]]})).asked).not.toContain('Which address should it have?')
      const {asked, result} = await talk(['Acme', undefined, undefined, undefined], own)
      expect(asked).toEqual(['What is your project called?', 'What do you want to start with?', 'Which address should it have?', 'Create it?'])
      expect(result.host).toBe('')
    })
    it('give the website, the Studio and the dashboard one each', async () => {
      const looked = []
      const {result, boxes} = await talk(['Acme', undefined, true, 'example.com', undefined, undefined], {...own, free: async (hosts, id) => { looked.push([hosts, id]); return hosts.map(() => ({})) }})
      expect(result.host).toBe('acme-cms.example.com')
      expect(boxes[0][1]).toMatchObject({Website: 'https://acme.example.com', Studio: 'https://acme-studio.example.com', Dashboard: 'https://acme-cms.example.com/admin'})
      expect(looked).toEqual([[['acme-cms.example.com', 'acme-studio.example.com', 'acme.example.com'], 'acme-cloudlake']])
    })
    it('take a pasted one, and refuse the domain itself and one that is somewhere else', async () => {
      const {result, refused} = await talk(['Acme', 'none', true, 'example.org', 'cms.example.com', 'example.org', 'https://CMS.example.org/admin', true], own)
      expect(result.host).toBe('cms.example.org')
      expect(refused).toEqual(['Enter an address under example.org, such as cms.example.org', 'example.org itself stays with your main website. Use a name in front of it'])
      expect((await talk(['Acme', undefined, true, 'example.com', undefined, false, 'host', false, true], own)).result.host).toBe('')
    })
    it('do not suggest an address that another Cloudlake uses', async () => {
      const {result, refused} = await talk(['Shoes', 'none', true, 'example.com', 'cms.example.com', undefined, true], {...own, used: ['cms.example.com']})
      expect(refused).toEqual(['Another Cloudlake uses this address'])
      expect(result.host).toBe('shoes-cms.example.com')
    })
    it('ask for another one when something is there', async () => {
      const free = async (hosts) => hosts.map((host) => (host === 'shop.example.com' ? {taken: 'shop.example.com already has a DNS record.'} : {}))
      const {result, notes} = await talk(['Shop', undefined, true, 'example.com', undefined, 'store.example.com', undefined], {...own, free})
      expect(notes).toEqual([expect.stringContaining('shop.example.com already has a DNS record.')])
      expect(result.host).toBe('store-cms.example.com')
      // An address from an option is looked at as well.
      expect((await talk([true, 'example.com', 'store.example.com', undefined], {...own, free, own: {title: 'Shop', start: 'demo', host: 'shop-cms.example.com'}})).result.host).toBe('store-cms.example.com')
    })
    it('look again when a website comes along', async () => {
      const free = async (hosts) => hosts.map((host) => (host === 'shop.example.com' ? {taken: 'In use.'} : {}))
      const {result, notes} = await talk(['Shop', 'none', true, 'example.com', 'shop-cms.example.com', false, 'start', 'demo', false, true], {...own, free})
      expect(notes).toHaveLength(1)
      expect(result).toMatchObject({start: 'demo', host: ''})
    })
    it('say so when a wildcard leads somewhere, and take no for an answer', async () => {
      const {result, notes, asked} = await talk(['Shop', undefined, true, 'example.com', undefined, false, 'store.example.com', true, undefined], {...own, free: async (hosts) => hosts.map(() => ({shared: '*.example.com'}))})
      expect(notes[0]).toContain('*.example.com is a wildcard')
      expect(asked.filter((one) => one === 'Use them for this project?')).toHaveLength(2)
      expect(result.host).toBe('store-cms.example.com')
    })
    it('suggest the own domain when the free address looks like it', async () => {
      const all = [{id: 'z', name: 'acme.com', status: 'active'}]
      expect((await talk(['Shop', undefined, undefined, undefined, undefined], {domains: all, workers: 'acme-com.workers.dev'})).result.host).toBe('shop-cms.acme.com')
    })
  })

  it('come back to what cannot be as it is before they go on', async () => {
    const {asked, refused, result} = await talk([undefined, 'shoe', undefined], {own: {title: 'Shop', id: 'shop', start: 'none'}})
    expect(asked).toEqual(['Project ID, for your code. You cannot change it later', 'Project ID, for your code. You cannot change it later', 'Create it?'])
    expect(refused).toEqual(['There is already a Worker "shop"'])
    expect(result.id).toBe('shoe')
    expect((await talk(['cms.example.com', undefined], {domains: zones, own: {title: 'Acme', start: 'none', host: 'cms.new.example'}}).catch((error) => error)).message).toContain('has no')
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

it('offers what to do next until somebody is done, and ticks what is', async () => {
  const did = []
  const thing = (key, result) => ({key, label: key, does: async () => { did.push(key); return result }})
  const seen = []
  const run = (answers, things) => whatNow(things, {choose: async (_, options, {start}) => { seen.push([options.filter(([, label]) => label.includes('✓')).map(([key]) => key), start]); return answers.shift() }})
  await run(['site', 'site', 'dev', 'password', ''], [thing('password'), thing('site'), undefined, thing('dev', false)])
  expect(did).toEqual(['site', 'site', 'dev', 'password'])
  // The next one that is not done is suggested. What did not work is not ticked.
  expect(seen).toEqual([[[], 'password'], [['site'], 'password'], [['site'], 'password'], [['site'], 'password'], [['password', 'site'], 'dev']])
})

it('makes a project that npm accepts, whatever it is called', () => {
  const at = join(folder, 'Ånna & Co')
  makeProject(at, {title: "Anna's $& Lake", name: 'annas-lake-cloudlake'})
  const made = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'))
  expect(made).toMatchObject({name: 'nna-co', private: true, workspaces: ['website', 'studio'], scripts: {dev: 'node dev.mjs', 'deploy:studio': 'npx cloudlake@latest deploy ./studio -c annas-lake-cloudlake'}})
  expect(readFileSync(join(at, 'README.md'), 'utf8')).toMatch(/^# Anna's \$& Lake\n/)
  expect(readFileSync(join(at, 'README.md'), 'utf8')).toContain('-c annas-lake-cloudlake\n')
})

describe('Git', () => {
  const git = (at, ...args) => execFileSync('git', ['-c', 'core.excludesFile=/dev/null', ...args], {cwd: at, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']})
  const put = (at, files) => { for (const file of files) { mkdirSync(dirname(join(at, file)), {recursive: true}); writeFileSync(join(at, file), 'x') } }
  const commits = (at) => git(at, 'ls-files', '--others', '--exclude-standard').trim().split('\n').sort()
  const secrets = ['.env', '.env.local', '.env.production', '.dev.vars', 'website/.env', 'website/.env.local', 'website/.dev.vars', 'website/.dev.vars.staging', 'studio/.env.local', 'studio/.env.production']
  const junk = ['.DS_Store', 'website/.DS_Store', 'npm-debug.log', 'node_modules/a/b.js', 'website/.wrangler/state', 'studio/dist/index.html', 'studio/.sanity/app.js', 'lake-production-2027-01-01.tar.gz', 'website/production.ndjson']

  it('gets everything of a project that belongs in it, and no keys, exports or leftovers', () => {
    const at = join(folder, 'for-git')
    makeProject(at, {title: 'Lake', name: 'lake'})
    const wanted = ['studio/.env', 'studio/sanity.config.ts', 'website/.env.example', 'website/wrangler.jsonc', 'package-lock.json']
    put(at, [...secrets, ...junk, ...wanted])
    git(at, 'init', '-q')
    expect(commits(at)).toEqual(['.gitignore', 'README.md', 'dev.mjs', 'package.json', ...wanted].sort())
    // The same inside a repository that somebody has already.
    const above = join(folder, 'theirs')
    put(above, ['index.js'])
    git(above, 'init', '-q')
    cpSync(at, join(above, 'cms'), {recursive: true, filter: (from) => basename(from) !== '.git'})
    expect(commits(above)).toEqual(['index.js', ...['.gitignore', 'README.md', 'dev.mjs', 'package.json', ...wanted].map((file) => `cms/${file}`)].sort())
  })

  it('leaves out the settings of a website that is connected, and its .gitignore keeps what it has', () => {
    const at = join(folder, 'website')
    const file = join(at, '.env.local')
    put(at, ['index.js'])
    // Without Git there is nothing to do.
    expect([inGit(file), ignore(file), existsSync(join(at, '.gitignore'))]).toEqual([false, false, false])
    git(at, 'init', '-q')
    expect([inGit(file), ignore(file), inGit(file), ignore(file)]).toEqual([true, true, false, false])
    expect(readFileSync(join(at, '.gitignore'), 'utf8')).toBe('.env.local\n')
    // One of their own, without a new line at the end.
    writeFileSync(join(at, '.gitignore'), '# ours\nnode_modules\n.env')
    expect([ignore(file), inGit(file)]).toEqual([true, false])
    expect(readFileSync(join(at, '.gitignore'), 'utf8')).toBe('# ours\nnode_modules\n.env\n.env.local\n')
    // A pattern that covers it already is enough.
    writeFileSync(join(at, '.gitignore'), '.env*\n')
    expect(ignore(file)).toBe(false)
    expect(readFileSync(join(at, '.gitignore'), 'utf8')).toBe('.env*\n')
  })

  it('notices a file that is in it already, which .gitignore does not change', () => {
    const at = join(folder, 'tracked')
    const file = join(at, '.env.local')
    put(at, ['.env.local'])
    git(at, 'init', '-q')
    git(at, 'add', '.env.local')
    expect([ignore(file), inGit(file), ignore(file)]).toEqual([true, true, false])
  })
})

it('cuts, wraps and lines up text by how wide it is, not by how many characters', () => {
  expect(cut('東京タワー', 5)).toBe('東京…')
  expect(cut('short', 5)).toBe('short')
  expect(wrap('one two three', 7)).toEqual(['one two', 'three'])
  expect(wrap('  one two\n\nthree', 6)).toEqual(['  one', '  two', '', 'three'])
  expect(table([['東京', 'a'], ['x', 'b']])).toBe('東京   a\nx      b')
})
