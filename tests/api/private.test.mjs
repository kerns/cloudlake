// What search engines are told to leave alone.
import {expect, it} from 'vitest'
import {V, api, call, freshDataset, project} from '../support/api.mjs'
import {png} from '../support/png.mjs'

const robots = async (path, options) => (await fetch(path.startsWith('http') ? path : api + path, {redirect: 'manual', ...options})).headers.get('x-robots-tag')

it('nothing is indexed but the pictures and files of a public dataset', async () => {
  for (const path of ['/', '/admin', '/setup', `/v1/auth/login?origin=x&projectId=${project}`, `/${V}/data/query/production?query=1`, '/nothing']) {
    expect(await robots(path), path).toMatch(/^noindex/)
  }
  for (const [mode, wanted] of [['public', /^all$/], ['private', /^noindex/]]) {
    const ds = await freshDataset(mode)
    try {
      const {json} = await call(`/${V}/assets/images/${ds.name}`, {method: 'POST', token: ds.token, body: png(8, 8, () => [1, 2, 3])})
      const {pathname} = new URL(json.document.url)
      expect(await robots(pathname), mode).toMatch(wanted)
      expect(await robots(`${pathname}?w=4`), mode).toMatch(wanted)
    } finally {
      await ds.drop()
    }
  }
})
