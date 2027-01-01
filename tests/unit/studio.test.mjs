import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, expect, it, vi} from 'vitest'
import {state} from '../../packages/cli/src/ai.mjs'
import {connect} from '../../packages/server/connect/cloudlake.mjs'
import {complete, connected, make, previewed, run, withPlugins} from '../../packages/cli/src/studio.mjs'
import {installPackages} from '../../packages/server/install.mjs'
import {deployStudio} from '../../packages/cli/src/deploy.mjs'

vi.mock('../../packages/cli/src/lakes.mjs', () => ({
  pick: async () => ({name: 'notes', url: 'https://notes.example.com'}),
  nameOf: async () => "Anna's notes",
}))
vi.mock('../../packages/cli/src/ai.mjs', () => ({state: vi.fn(async () => ({provider: null})), setUp: vi.fn()}))
vi.mock('../../packages/server/install.mjs', async (original) => ({...(await original()), installPackages: vi.fn(() => ({ok: true}))}))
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
    expect(pkg.dependencies['@kerns/cloudlake-studio-connect']).toMatch(/^file:kerns-cloudlake-studio-connect-.*\.tgz$/)
    expect(existsSync(join(folder, pkg.dependencies['@kerns/cloudlake-studio-connect'].slice(5)))).toBe(true)
    expect(existsSync(join(folder, 'cloudlake.mjs'))).toBe(false)
    expect(pkg.scripts).toEqual({dev: 'sanity dev', build: 'sanity build'})
    expect(pkg.overrides).toBeUndefined()
    expect(installPackages).toHaveBeenCalledWith(folder, {stdio: 'pipe'})
    expect(deployStudio).not.toHaveBeenCalled()
    expect(existsSync(join(folder, 'dist'))).toBe(false)
    expect(readFileSync(join(folder, 'sanity.config.ts'), 'utf8')).toContain("title: 'Anna\\'s notes'")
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
      expect(Boolean(dependencies['@kerns/cloudlake-studio-ai'])).toBe(config.includes("import {ai} from '@kerns/cloudlake-studio-ai'"))
      expect(Boolean(dependencies['sanity-plugin-media'])).toBe(config.includes("import {media} from 'sanity-plugin-media'"))
      expect(dependencies['@sanity/vision']).toBe(config.includes("import {visionTool} from '@sanity/vision'") ? dependencies.sanity : undefined)
      if (dependencies['@kerns/cloudlake-studio-ai']) expect(existsSync(join(folder, dependencies['@kerns/cloudlake-studio-ai'].slice(5)))).toBe(true)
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

it('makes the Studio of the demo website, with its document types and Preview', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const folder = join(mkdtempSync(join(tmpdir(), 'studio-test-')), 'demo')
  try {
    await make({name: 'notes', url: 'https://notes.example.com', title: "Anna's notes"}, {all: true, site: 'https://site.example.com'}, folder)
    const config = readFileSync(join(folder, 'sanity.config.ts'), 'utf8')
    expect(config).toContain("title: 'Anna\\'s notes'")
    expect(existsSync(join(folder, 'schema/lake.ts'))).toBe(true)
    expect(existsSync(join(folder, 'schema/index.ts'))).toBe(true)
    expect(previewed(folder)).toBe('https://site.example.com')
    // Everything the files ask for is in the list of packages.
    const {dependencies} = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
    const files = [config, readFileSync(join(folder, 'structure.ts'), 'utf8'), ...readdirSync(join(folder, 'schema')).map((name) => readFileSync(join(folder, 'schema', name), 'utf8'))]
    const wanted = new Set(files.flatMap((text) => [...text.matchAll(/from '([^.'][^']*)'/g)].map(([, name]) => name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/'))))
    expect([...wanted].filter((name) => !dependencies[name])).toEqual([])
  } finally {
    rmSync(folder, {recursive: true, force: true})
  }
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
  const {cloudlake} = await import('../../packages/studio-connect/index.js')
  const listeners = {}
  vi.stubGlobal('document', {addEventListener: (type, listen) => { listeners[type] = listen }})
  vi.stubGlobal('Element', class { closest() { return this.link } })
  expect(cloudlake({})).toEqual({})
  const url = 'https://news.example.com'
  const config = cloudlake({url, links: false})
  expect(config).toMatchObject({projectId: 'news', apiHost: 'https://example.com', tasks: {enabled: false}})
  expect(config.unstable_clientFactory({dataset: 'demo', apiVersion: '2025-02-19', projectId: 'news'}).config()).toMatchObject({apiHost: url, useCdn: false, useProjectHostname: false})
  expect(listeners).toEqual({})
  // Only where the build found the task form and corrected it.
  expect(cloudlake({url, tasks: true}).tasks.enabled).toBe(false)
  for (const known of [true, false]) {
    globalThis.__CLOUDLAKE_TASKS__ = known
    expect(cloudlake({url, tasks: true}).tasks.enabled).toBe(known)
    expect(cloudlake({url}).tasks.enabled).toBe(false)
  }
  delete globalThis.__CLOUDLAKE_TASKS__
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

it('corrects the address in the task form, whatever its file is called, and leaves Tasks out when Studio changed', async () => {
  const {cloudlakeTasks} = await import('../../packages/studio-connect/vite.js')
  expect(cloudlakeTasks(undefined)).toBe(false)
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cloudlake-tasks-')))
  const lib = join(root, 'node_modules/sanity/lib')
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const built = (files) => {
    rmSync(join(root, 'node_modules'), {recursive: true, force: true})
    mkdirSync(lib, {recursive: true})
    writeFileSync(join(lib, '../package.json'), '{"name": "sanity"}')
    for (const [name, code] of Object.entries(files)) writeFileSync(join(lib, name), code)
    const plugin = cloudlakeTasks('https://news.example.com')
    plugin.error = (message) => { throw new Error(message) }
    const {define} = plugin.config({root})
    plugin.buildStart()
    return {plugin, on: define.__CLOUDLAKE_TASKS__}
  }
  const form = 'let apiHost = c.apiHost, name = `addon-dataset-${dataset}`'
  try {
    for (const name of ['TasksSidebar.lazy-1.js', 'Something-else.js']) {
      const {plugin, on} = built({[name]: form, 'other.js': 'let apiHost = c.apiHost'})
      expect(on).toBe('true')
      expect(plugin.transform('let apiHost = c.apiHost', join(lib, 'other.js'))).toBeNull()
      expect(() => plugin.buildEnd()).toThrow('autoUpdates')
      expect(plugin.transform(form, join(lib, name)).code).toContain('c.apiHost === "https://news.example.com" ? "https://example.com" : c.apiHost')
      plugin.buildEnd()
    }
    expect(warned).not.toHaveBeenCalled()
    // Written differently, there twice, or not there at all: the Studio is built, without Tasks.
    for (const files of [{'a.js': form.replace('apiHost = c.apiHost', '{apiHost} = c')}, {'a.js': `${form}; ${form}`}, {'a.js': form, 'b.js': form}, {}]) {
      warned.mockClear()
      const {plugin, on} = built(files)
      expect(on).toBe('false')
      expect(plugin.transform(form, join(lib, 'a.js'))).toBeNull()
      plugin.buildEnd()
      expect(warned.mock.calls[0][0]).toContain('built without Tasks')
    }
  } finally {
    warned.mockRestore()
    rmSync(root, {recursive: true, force: true})
  }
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

it('sees whether a built Studio uses the Cloudlake, or only lists its address among the settings', () => {
  const folder = mkdtempSync(join(tmpdir(), 'studio-test-'))
  const settings = '({PROD:!0,SANITY_STUDIO_CLOUDLAKE_URL:`https://cms.example.com`,SSR:!1})'
  const uses = (code) => {
    writeFileSync(join(folder, 'studio.js'), settings + code)
    return connected(folder, 'cms.example.com')
  }
  try {
    expect(uses('connect({url:`https://cms.example.com`})')).toBe(true)
    expect(uses('const {SANITY_STUDIO_CLOUDLAKE_URL:e}=env;connect({url:e})')).toBe(true)
    expect(uses('connect({url:{}.NEXT_PUBLIC_CLOUDLAKE_URL})')).toBe(false)
  } finally {
    rmSync(folder, {recursive: true, force: true})
  }
})
