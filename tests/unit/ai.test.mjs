// `cloudlake ai` without a real Cloudflare or model, and the plugin's text.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {wrangler} from '../../packages/cli/src/cloudflare.mjs'
import {run} from '../../packages/cli/src/ai.mjs'
import {mode} from '../../packages/cli/src/ui.mjs'
import {blocksFrom, changes, closed, groups, kindOf, longest, outline, pieces, stylesOf} from '../../packages/studio-ai/text.js'

const server = {now: {}, asked: []}
vi.mock('../../packages/cli/src/cloudflare.mjs', () => ({wrangler: vi.fn()}))
vi.mock('../../packages/cli/src/lakes.mjs', async () => {
  const {Refused} = await import('../../packages/cli/src/ui.mjs')
  return {
    connection: async () => ({project: 'notes', lake: {name: 'notes', account: {id: 'account'}}}),
    call: async (path, method, body) => {
      if (path === '/v1/datasets') return [{name: 'news'}]
      if (path.endsWith('/ai')) {
        if (!server.now) throw new Refused('Not found', {status: 404})
        return {days: [], key: false, provider: null, model: null, url: null, limit: null, ...server.now}
      }
      server.asked.push([path, method, body])
      return {proposals: ['Seals at rest']}
    },
  }
})

describe('cloudlake ai', () => {
  const out = []
  const ai = (values, ...positionals) => run({values, positionals})
  // Without the mark of a change, which is new every time.
  const kept = () => wrangler.mock.calls.map(([args, {input}]) => [args.join(' '), JSON.parse(input, (name, value) => (name === 'AI_SETTINGS' && value ? value.replace(/,"id":"[0-9a-f-]{36}"/, '') : value))])
  let provider
  beforeEach(() => {
    out.length = server.asked.length = 0
    server.now = {}
    provider = 200
    mode.yes = true
    vi.stubEnv('CLOUDLAKE_AI_KEY', 'sk-test')
    for (const name of ['log', 'error']) vi.spyOn(console, name).mockImplementation((text) => out.push(text))
    // What is kept is what the server knows afterwards.
    wrangler.mockImplementation((args, {input}) => {
      const {AI_SETTINGS, AI_KEY} = JSON.parse(input)
      server.now = AI_SETTINGS ? {...JSON.parse(AI_SETTINGS), key: AI_KEY === undefined ? server.now.key : Boolean(AI_KEY)} : {}
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', {status: provider})))
  })
  afterEach(() => {
    mode.yes = false
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    wrangler.mockReset()
  })

  it('checks the key, keeps it as a secret, and tries it once', async () => {
    await ai({provider: 'anthropic'})
    expect(fetch).toHaveBeenCalledWith('https://api.anthropic.com/v1/models/claude-sonnet-5-5', expect.objectContaining({headers: {'x-api-key': 'sk-test', 'anthropic-version': '2026-10-21'}}))
    expect(kept()).toEqual([['secret bulk --name notes', {AI_SETTINGS: '{"provider":"anthropic","model":"claude-sonnet-5-5","limit":500}', AI_KEY: 'sk-test'}]])
    expect(server.asked.map(([path]) => path)).toEqual(['/v2025-02-19/ai/write/news'])
    expect(out.join('\n')).toContain('Seals at rest')
    expect(out.join('\n')).not.toContain('sk-test')
  })

  it('changes nothing when the provider refuses the key or has no such model', async () => {
    provider = 401
    await expect(ai({model: 'gpt-6-luna'})).rejects.toThrow('OpenAI does not accept this API key')
    provider = 404
    await expect(ai({model: 'gpt-9'})).rejects.toThrow('has no model gpt-9')
    expect(wrangler).not.toHaveBeenCalled()
  })

  it('keeps the key for another model or limit, but never sends it to another address or provider', async () => {
    server.now = {provider: 'openai', model: 'gpt-6-luna', limit: 500, key: true}
    vi.stubEnv('CLOUDLAKE_AI_KEY', '')
    await ai({limit: '20'})
    await ai({model: 'gpt-6.2-sol'})
    expect(kept().map(([, all]) => [JSON.parse(all.AI_SETTINGS), 'AI_KEY' in all])).toEqual([
      [{provider: 'openai', model: 'gpt-6-luna', limit: 20}, false], [{provider: 'openai', model: 'gpt-6.2-sol', limit: 20}, false],
    ])
    for (const change of [{url: 'https://gateway.example'}, {provider: 'anthropic'}]) await expect(ai(change)).rejects.toThrow('CLOUDLAKE_AI_KEY')
    expect(wrangler).toHaveBeenCalledTimes(2)
  })

  it('needs no key for Workers AI, and deletes the one that was there', async () => {
    server.now = {provider: 'openai', model: 'gpt-6-luna', limit: 500, key: true}
    await ai({provider: 'cloudflare'})
    expect(fetch).not.toHaveBeenCalled()
    expect(kept()[0][1]).toEqual({AI_SETTINGS: '{"provider":"cloudflare","model":"@cf/google/gemma-4-26b-a4b-it","limit":500}', AI_KEY: null})
  })

  it('switches off, and deletes both secrets', async () => {
    server.now = {provider: 'openai', model: 'gpt-6-luna', limit: 500, key: true}
    await ai({}, 'off')
    expect(kept()).toEqual([['secret bulk --name notes', {AI_SETTINGS: null, AI_KEY: null}]])
  })

  it('can always be repaired and switched off, also when what is kept makes no sense', async () => {
    server.now = {broken: true, key: true}
    await ai({})
    expect(out[0]).toContain('npx cloudlake ai setup')
    await ai({}, 'off')
    server.now = {key: true}
    await ai({}, 'off')
    expect(wrangler).toHaveBeenCalledTimes(2)
  })

  it('without a terminal only says how it is, and refuses what makes no sense', async () => {
    await ai({})
    expect(out[0]).toContain('AI is not set up')
    for (const [wrong, words] of [[{provider: 'acme'}, 'Unknown provider'], [{model: 'llama'}, 'Add --provider'], [{provider: 'openai', limit: '0'}, '--limit'], [{provider: 'openai', url: 'http://a.b'}, 'https://'], [{provider: 'cloudflare', url: 'https://a.b'}, '--url does not work']]) {
      await expect(ai(wrong)).rejects.toThrow(words)
    }
    server.now = undefined
    await expect(ai({provider: 'openai'})).rejects.toThrow('npx cloudlake update -c notes')
    expect(wrangler).not.toHaveBeenCalled()
  })
})

describe('the text of a field', () => {
  // As Studio compiles them: each type knows the one it is made of.
  const [string, text] = ['string', 'text'].map((name) => ({name, jsonType: 'string', type: null}))
  const block = (styles) => ({name: 'block', jsonType: 'object', fields: [{name: 'style', type: {options: {list: styles.map((value) => ({value}))}}}]})
  const body = (styles = ['normal', 'h2', 'lead']) => ({name: 'array', jsonType: 'array', of: [block(styles)]})
  const paragraph = (_key, ...texts) => ({_type: 'block', _key, style: 'normal', children: texts.map((text, n) => ({_type: 'span', _key: `${_key}${n}`, text, marks: []}))})

  it('is offered for text people write, and for nothing else', () => {
    const title = {name: 'title', jsonType: 'string', type: string}
    expect([kindOf(title), kindOf(text), kindOf(body())]).toEqual(['line', 'text', 'blocks'])
    for (const options of [{list: ['a']}, {ai: false}, {aiAssist: {exclude: true}}]) expect(kindOf({...title, options})).toBeUndefined()
    for (const name of ['url', 'datetime', 'email']) expect(kindOf({name, jsonType: 'string', type: null})).toBeUndefined()
    expect(kindOf({name: 'number', jsonType: 'number'})).toBeUndefined()
  })

  it('goes to the model with the titles editors see, without what is hidden or left out', () => {
    const field = (name, type, more) => ({name, type: {...type, title: name.toUpperCase(), ...more}})
    const type = {fields: [
      field('title', string), field('secret', string, {hidden: true}), field('maybe', string, {hidden: () => false}), field('notes', text, {options: {ai: false}}),
      field('slug', {name: 'slug', jsonType: 'object', fields: [field('current', string)]}),
      field('body', {...body(), of: [...body().of, {name: 'image', jsonType: 'object', fields: [field('alt', string)]}]}), field('tags', {name: 'array', jsonType: 'array', of: [string]}),
    ]}
    expect(outline({title: ' Seals ', secret: 'x', maybe: 'x', notes: 'x', slug: {current: 'x'}, body: [paragraph('a', 'They ', 'rest.'), {_type: 'image', alt: 'A seal'}], tags: ['sea', 'sand']}, type))
      .toBe('TITLE: Seals\nBODY:\nThey rest.\n[A seal]\nTAGS: sea, sand')
    expect(outline({title: 'x'.repeat(50_000)}, type).length).toBeLessThan(41_000)
  })

  it('stays here when the type around it, a fieldset or a member of a list is left out', () => {
    const field = (name, type, more) => ({name, type: {...type, title: name, ...more}})
    const object = (name, fields, more) => ({name, jsonType: 'object', fields, ...more})
    const [no, alt] = [{options: {ai: false}}, field('alt', string)]
    const people = {name: 'array', jsonType: 'array', of: [object('person', [field('name', string)], no), object('group', [field('name', string)])]}
    const type = object('post', [
      field('inside', string), field('photo', object('image', [alt]), no), field('words', {name: 'array', jsonType: 'array', of: [{...string, ...no}]}), field('people', people),
      field('body', {...body(), of: [...body().of, object('image', [field('alt', string, no)]), object('figure', [alt])]}),
    ], {fieldsets: [{single: true, field: alt}, {name: 'private', hidden: true, fields: [{name: 'inside'}]}]})
    const value = {
      inside: 'x', photo: {_type: 'image', alt: 'x'}, words: ['x'], people: [{_type: 'person', _key: 'p', name: 'x'}, {_type: 'group', _key: 'g', name: 'Band'}],
      body: [{_type: 'image', alt: 'x'}, {_type: 'figure', alt: 'A seal'}, paragraph('a', 'Rest')],
    }
    expect(outline(value, type)).toBe('people, name: Band\nbody:\n[A seal]\nRest')
    expect(closed(value, type, ['photo', 'alt'])).toBe(true)
    expect(closed(value, type, ['people', {_key: 'p'}, 'name'])).toBe(true)
    expect(closed(value, type, ['people', {_key: 'g'}, 'name'])).toBe(false)
    expect(closed(value, type, ['body'])).toBe(false)
  })

  it('goes in parts when it is long, with every paragraph whole and in order', () => {
    const paragraphs = [3000, 2000, 2000, 9000, 10].map((n) => [{text: 'x'.repeat(n)}])
    expect(groups(paragraphs).map((all) => all.length)).toEqual([2, 1, 1, 1])
    expect(groups(paragraphs).flat()).toEqual(paragraphs)
    expect(groups([])).toEqual([])
  })

  it('knows the length and the styles a field takes', () => {
    expect(longest({validation: [{_rules: [{flag: 'min', constraint: 2}, {flag: 'max', constraint: 60}]}]})).toBe(60)
    expect(longest({validation: [{_rules: [{flag: 'max', constraint: {path: 'limit'}}]}]})).toBeUndefined()
    expect(longest(string)).toBeUndefined()
    expect([stylesOf(body()), stylesOf(body(['lead'])), stylesOf(body([]))]).toEqual([['normal', 'h2'], ['lead'], ['normal']])
  })

  it('comes back span by span, and leaves alone what somebody changed meanwhile', () => {
    const before = [paragraph('a', 'Teh ', 'seal'), {_type: 'image', _key: 'i'}, paragraph('b', 'sleps')]
    const asked = pieces(before)
    expect(asked.map((one) => one.map(({text}) => text))).toEqual([['Teh ', 'seal'], ['sleps']])
    const now = [paragraph('new', 'Hello'), ...before.slice(0, 2), paragraph('b', 'slept')]
    expect(changes(asked, ['The ', 'seal', 'sleeps'], now)).toEqual({patches: [{path: [{_key: 'a'}, 'children', {_key: 'a0'}, 'text'], text: 'The '}], missed: 1})
  })

  it('drafts become blocks with keys of their own', () => {
    const [one, two] = blocksFrom([{style: 'h2', text: 'Seals'}, {style: 'normal', text: 'They rest.'}], body())
    expect(one).toMatchObject({_type: 'block', style: 'h2', markDefs: [], children: [{_type: 'span', text: 'Seals', marks: []}]})
    expect(new Set([one._key, two._key, one.children[0]._key]).size).toBe(3)
  })
})
