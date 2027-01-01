// Plain http leads to https, on Cloudflare only.
import {readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {expect, it, vi} from 'vitest'

it('the demo website leads to https, and says what went wrong only on your own computer', async () => {
  const {default: site} = await import('../../examples/website/src/index.js')
  const query = '*[_type == "post" && ]'
  const server = createServer((request, response) => {
    response.writeHead(400, {'content-type': 'application/json'}).end(JSON.stringify({error: {type: 'queryParseError', description: 'expected an expression', query, start: 21, end: 22}}))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const env = {PROJECT_ID: 'lake', DATASET: 'production', API_URL: `http://127.0.0.1:${server.address().port}`}
  const there = await site.fetch(new Request('http://www.example.com/notes?a=1', {headers: {'x-forwarded-proto': 'http'}}), env)
  expect([there.status, there.headers.get('location')]).toEqual([308, 'https://www.example.com/notes?a=1'])

  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const here = await site.fetch(new Request('http://localhost:8787/notes'), env)
    expect(here.status).toBe(502)
    expect(await here.text()).toContain('expected an expression')
    expect(logged).toHaveBeenLastCalledWith(expect.stringMatching(/^GROQ query parse error:\n> 1 \| .+\n +\| +\^ expected an expression$/))
    const online = await (await site.fetch(new Request('https://www.example.com/notes', {headers: {'x-forwarded-proto': 'https'}}), env)).text()
    expect(online).toContain('This page could not be made')
    expect(online).not.toContain('expected an expression')
  } finally {
    server.close()
    logged.mockRestore()
  }
})

it('a published Studio leads to https, its start page too', async () => {
  const text = readFileSync(join(import.meta.dirname, '../../packages/cli/src/deploy.mjs'), 'utf8')
  const code = /const PAGES = `([^`]+)`/.exec(text)[1]
  const {default: studio} = await import(`data:text/javascript,${encodeURIComponent(code)}`)
  const env = {ASSETS: {fetch: async ({url}) => new Response(`page ${url}`)}}
  const ask = (url, headers = {}) => studio.fetch(new Request(url, {headers}), env)
  const sent = await ask('http://studio.example.com/structure/post;abc?x=1')
  expect([sent.status, sent.headers.get('location')]).toEqual([308, 'https://studio.example.com/structure/post;abc?x=1'])
  expect((await ask('http://studio.example.com/')).status).toBe(308)
  expect(await (await ask('https://studio.example.com/')).text()).toBe('page https://studio.example.com/')
  expect(await (await ask('https://studio.example.com/structure', {accept: 'text/html'})).text()).toBe('page https://studio.example.com/')
  expect((await ask('https://studio.example.com/nothing.js')).status).toBe(404)
})
