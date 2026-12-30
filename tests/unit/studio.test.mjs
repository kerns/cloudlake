import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, expect, it, vi} from 'vitest'
import {state} from '../../packages/cli/src/ai.mjs'
import {connect} from '../../packages/server/connect/cloudlake.mjs'
import {complete, run, withPlugins} from '../../packages/cli/src/studio.mjs'
import {installPackages} from '../../packages/server/install.mjs'
import {deployStudio} from '../../packages/cli/src/deploy.mjs'

vi.mock('../../packages/cli/src/lakes.mjs', () => ({
  pick: async () => ({name: 'notes', url: 'https://notes.example.com'}),
}))
vi.mock('../../packages/cli/src/ai.mjs', () => ({state: vi.fn(async () => ({provider: null})), setUp: vi.fn()}))
vi.mock('../../packages/server/install.mjs', () => ({installPackages: vi.fn(() => ({ok: true}))}))
vi.mock('../../packages/cli/src/manage.mjs', () => ({allow: vi.fn()}))
vi.mock('../../packages/cli/src/deploy.mjs', () => ({VERSION: '0.1.0', deployStudio: vi.fn()}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('creates an independent npm project without building or uploading it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'studio-test-'))
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    await run({values: {new: true, plugin: []}, positionals: [folder]})
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
    expect(pkg.dependencies.sanity).toMatch(/^\^?\d/)
    expect(pkg.dependencies['@cloudlake/studio']).toMatch(/^file:cloudlake-studio-.*\.tgz$/)
    expect(existsSync(join(folder, pkg.dependencies['@cloudlake/studio'].slice(5)))).toBe(true)
    expect(existsSync(join(folder, 'cloudlake.mjs'))).toBe(false)
    expect(pkg.scripts).toEqual({dev: 'sanity dev', build: 'sanity build'})
    expect(pkg.overrides).toBeUndefined()
    expect(installPackages).toHaveBeenCalledWith(folder, {stdio: 'pipe'})
    expect(deployStudio).not.toHaveBeenCalled()
    expect(existsSync(join(folder, 'dist'))).toBe(false)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('https://notes.example.com/admin'))
  } finally {
    rmSync(folder, {recursive: true, force: true})
  }
})

it('puts the plugins in that were chosen, and nothing of the others', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const made = async (values, model) => {
    const folder = mkdtempSync(join(tmpdir(), 'studio-test-'))
    state.mockResolvedValue({provider: model ?? null})
    try {
      await run({values: {new: true, plugin: [], ...values}, positionals: [folder]})
      const {dependencies} = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
      const config = readFileSync(join(folder, 'sanity.config.ts'), 'utf8')
      expect(Boolean(dependencies['@cloudlake/ai'])).toBe(config.includes("import {ai} from '@cloudlake/ai'"))
      expect(Boolean(dependencies['sanity-plugin-media'])).toBe(config.includes("import {media} from 'sanity-plugin-media'"))
      expect(dependencies['@sanity/vision']).toBe(config.includes("import {visionTool} from '@sanity/vision'") ? dependencies.sanity : undefined)
      if (dependencies['@cloudlake/ai']) expect(existsSync(join(folder, dependencies['@cloudlake/ai'].slice(5)))).toBe(true)
      return /plugins: \[(.*)\]/.exec(config)[1]
    } finally {
      rmSync(folder, {recursive: true, force: true})
    }
  }
  // Without a terminal: AI only where it works already.
  expect(await made({})).toBe('structureTool(), media(), visionTool({ai: false})')
  expect(await made({}, 'openai')).toBe('structureTool(), media(), ai(), visionTool({ai: false})')
  expect(await made({plugins: 'ai, media'})).toBe('structureTool(), media(), ai()')
  expect(await made({plugins: 'vision'})).toBe('structureTool(), visionTool({ai: false})')
  expect(await made({plugins: 'none'}, 'openai')).toBe('structureTool()')
  await expect(made({plugins: 'media,i18n'})).rejects.toThrow('There is no plugin "i18n"')
  expect(() => withPlugins('plugins: []', ['ai'])).toThrow('The starter has changed')
}, 60_000)

it('only passes settings to the client and never takes ownership of Studio links', () => {
  const listen = vi.fn()
  vi.stubGlobal('document', {addEventListener: listen})
  const client = vi.fn((options) => options)
  const studio = connect('https://notes.example.com').studio(client)
  expect(studio.unstable_clientFactory({dataset: 'news', useCdn: true})).toEqual({
    dataset: 'news', apiHost: 'https://notes.example.com', useProjectHostname: false, useCdn: false,
  })
  expect(connect('').studio(client)).toEqual({})
  expect(listen).not.toHaveBeenCalled()
})

it('keeps the normal Studio configuration when disconnected and scopes the optional links', async () => {
  const {cloudlake} = await import('../../packages/studio-plugin/index.js')
  const listeners = {}
  vi.stubGlobal('document', {addEventListener: (type, listen) => { listeners[type] = listen }})
  vi.stubGlobal('Element', class { closest() { return this.link } })
  expect(cloudlake({})).toEqual({})
  const url = 'https://news.example.com'
  const config = cloudlake({url, links: false})
  expect(config).toMatchObject({projectId: 'news', apiHost: 'https://example.com', tasks: {enabled: false}})
  expect(config.unstable_clientFactory({dataset: 'demo', apiVersion: '2025-02-19', projectId: 'news'}).config()).toMatchObject({apiHost: url, useCdn: false, useProjectHostname: false})
  expect(listeners).toEqual({})
  expect(cloudlake({url, tasks: true}).tasks.enabled).toBe(true)
  const target = new Element()
  for (const address of ['https://sanity.io/manage/project/other', 'https://sanity.io/docs', 'https://sanity.io/manage/project/news/usage', 'https://another.example/manage/project/news']) {
    target.link = new URL(address)
    listeners.click({target})
    expect(target.link.href).toBe(address)
  }
  target.link = new URL('https://www.sanity.io/manage/project/news/members?invite=true')
  listeners.auxclick({target})
  expect(target.link.href).toBe(url + '/admin#/people')
})

it('only corrects the Cloudlake task host and stops a build when Studio changes', async () => {
  const {cloudlakeTasks} = await import('../../packages/studio-plugin/vite.js')
  expect(cloudlakeTasks(undefined)).toBe(false)
  const plugin = cloudlakeTasks('https://news.example.com')
  const source = 'let apiHost = c.apiHost, name = `addon-dataset-${dataset}`'
  const id = '/node_modules/sanity/lib/TasksSidebar.lazy-example.js'
  plugin.error = (message) => { throw new Error(message) }
  expect(plugin.transform(source, '/custom.js')).toBeNull()
  expect(() => plugin.buildEnd()).toThrow('Unsupported Studio Tasks')
  expect(plugin.transform(source, id).code).toContain('c.apiHost === "https://news.example.com" ? "https://example.com" : c.apiHost')
  plugin.buildEnd()
  plugin.transform(source, id)
  expect(() => plugin.buildEnd()).toThrow('Unsupported Studio Tasks')
})

it('waits for the script of a new Studio, not only for its page', async () => {
  let asked = 0
  const get = async (url) => {
    if (new URL(url).pathname === '/') return new Response('<div id="sanity"></div><script src="/static/a.js" type="module"></script>')
    // It is there, gone again at another place, and then there to stay.
    asked++
    return asked === 2 || asked > 4 ? new Response('') : new Response('', {status: 404})
  }
  expect(await complete('https://studio.example', {wait: 0, get})).toBe(true)
  expect(asked).toBe(9)
  expect(await complete('https://studio.example', {wait: 0, tries: 6, get: async () => new Response('', {status: 404})})).toBe(false)
})
