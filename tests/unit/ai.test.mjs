// `cloudlake ai` without a real Cloudflare or model, and the plugin's text.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {wrangler} from '../../packages/cli/src/cloudflare.mjs'
import {run} from '../../packages/cli/src/ai.mjs'
import {mode} from '../../packages/cli/src/ui.mjs'
import {blocksFrom, changes, closed, groups, kindOf, longest, outline, pieces, stylesOf} from '../../packages/studio-ai/text.js'

const server = {now: {}, sent: [], secrets: []}
vi.mock('../../packages/cli/src/cloudflare.mjs', () => ({wrangler: vi.fn()}))
vi.mock('../../packages/cli/src/lakes.mjs', async () => {
  const {Refused} = await import('../../packages/cli/src/ui.mjs')
  return {
    connection: async () => ({project: 'notes', lake: {name: 'notes', account: {id: 'account'}}}),
    call: async (path, method = 'GET', body) => {
      expect(path).toBe('/v1/projects/notes/ai')
      if (!server.now) throw new Refused('Not found', {status: 404})
      if (method !== 'GET') {
        if (server.refusal) throw new Refused(...server.refusal)
        server.sent.push([method, body])
        // As the server does: a key stays with its provider and address.
        server.now = method === 'DELETE' ? {} : {...body, key: body.provider !== 'cloudflare'}
      }
      return {days: [], key: false, provider: null, model: null, url: null, limit: null, ...server.now, ...(method === 'PUT' && {proposal: 'Seals at rest'})}
    },
  }
})

describe('cloudlake ai', () => {
  const out = []
  const ai = (values, ...positionals) => run({values, positionals})
  beforeEach(() => {
    out.length = server.sent.length = server.secrets.length = 0
    server.now = {}
    server.refusal = undefined
    mode.yes = true
    vi.stubEnv('CLOUDLAKE_AI_KEY', 'sk-test')
    for (const name of ['log', 'error']) vi.spyOn(console, name).mockImplementation((text) => out.push(text))
    wrangler.mockImplementation(async () => ({stdout: JSON.stringify(server.secrets.map((name) => ({name, type: 'secret_text'})))}))
  })
  afterEach(() => {
    mode.yes = false
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    wrangler.mockReset()
  })

  it('gives the key to the server, and shows what the model said, never the key', async () => {
    await ai({provider: 'anthropic'})
    expect(server.sent).toEqual([['PUT', {provider: 'anthropic', model: 'claude-sonnet-5-5', url: undefined, limit: 500, key: 'sk-test'}]])
    expect(out.join('\n')).toContain('Seals at rest')
    expect(out.join('\n')).not.toContain('sk-test')
  })

  it('says why the server did not take it', async () => {
    server.refusal = ['OpenAI did not accept the API key. Nothing was changed.', {status: 422}]
    await expect(ai({model: 'gpt-6-luna'})).rejects.toThrow('OpenAI did not accept the API key')
    server.refusal = ['PUT is not supported here', {status: 405}]
    await expect(ai({model: 'gpt-6-luna'})).rejects.toThrow('npx cloudlake update -c notes')
  })

  it('keeps the key for another model or limit, but asks for it at another address or provider', async () => {
    server.now = {provider: 'openai', model: 'gpt-6-luna', limit: 500, key: true}
    vi.stubEnv('CLOUDLAKE_AI_KEY', '')
    await ai({limit: '20'})
    await ai({model: 'gpt-6.2-sol'})
    expect(server.sent).toEqual([['PUT', {provider: 'openai', model: 'gpt-6-luna', limit: 20}], ['PUT', {provider: 'openai', model: 'gpt-6.2-sol', limit: 20}]])
    for (const change of [{url: 'https://gateway.example'}, {provider: 'anthropic'}]) await expect(ai(change)).rejects.toThrow('CLOUDLAKE_AI_KEY')
    expect(server.sent).toHaveLength(2)
  })

  it('needs no key for Workers AI', async () => {
    server.now = {provider: 'openai', model: 'gpt-6-luna', limit: 500, key: true}
    await ai({provider: 'cloudflare'})
    expect(server.sent).toEqual([['PUT', {provider: 'cloudflare', model: '@cf/google/gemma-4-26b-a4b-it', limit: 500}]])
  })

  it('switches off, also when what is kept makes no sense', async () => {
    for (const now of [{provider: 'openai', model: 'gpt-6-luna', limit: 500, key: true}, {broken: true}]) {
      server.now = now
      await ai({}, 'off')
    }
    expect(server.sent.map(([method]) => method)).toEqual(['DELETE', 'DELETE'])
    await ai({}, 'off')
    expect(server.sent).toHaveLength(2)
    server.now = {broken: true}
    await ai({})
    expect(out.at(-1)).toContain('npx cloudlake ai setup')
  })

  it('leaves no key behind among the secrets of the Worker, where versions up to 0.1.3 kept it', async () => {
    server.secrets = ['SETUP_CODE', 'AI_KEY', 'AI_SETTINGS']
    await ai({provider: 'cloudflare'})
    expect(wrangler.mock.calls.map(([args, {input} = {}]) => [args.slice(0, 2).join(' '), input && JSON.parse(input)])).toEqual([['secret list', undefined], ['secret bulk', {AI_KEY: null, AI_SETTINGS: null}]])
    wrangler.mockClear()
    server.secrets = ['SETUP_CODE']
    await ai({}, 'off')
    expect(wrangler).toHaveBeenCalledTimes(1)
  })

  it('without a terminal only says how it is, and refuses what makes no sense', async () => {
    await ai({})
    expect(out[0]).toContain('AI is turned off')
    for (const [wrong, words] of [[{provider: 'acme'}, 'Unknown provider'], [{model: 'llama'}, 'Add --provider'], [{provider: 'openai', limit: '0'}, '--limit'], [{provider: 'openai', url: 'http://a.b'}, 'https://'], [{provider: 'cloudflare', url: 'https://a.b'}, '--url does not work']]) {
      await expect(ai(wrong)).rejects.toThrow(words)
    }
    server.now = undefined
    await expect(ai({provider: 'openai'})).rejects.toThrow('npx cloudlake update -c notes')
    expect(server.sent).toEqual([])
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
