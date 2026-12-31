import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {test as base, expect} from '@playwright/test'
import {V, adminToken, api, call, own, root} from '../support/api.mjs'

export {expect}
export const dataset = process.env.DATASET ?? 'production'
const people = () => JSON.parse(readFileSync(join(root, '.cloudlake/studio-people.json'), 'utf8'))

export async function signIn(page, who, path = '/structure/post') {
  const person = people()[who]
  await page.goto(path)
  await page.getByRole('link', {name: 'Email and password'}).click()
  await page.getByLabel('Email').fill(person.email)
  await page.getByLabel(/^Password/).fill(person.password)
  await page.getByRole('button', {name: 'Sign in'}).click()
  await expect(page.getByTestId('studio-navbar')).toBeVisible()
}

const known = new Set([api, own ?? api, process.env.STUDIO_URL ?? 'https://studio.localhost:8443', process.env.SITE_URL ?? 'https://example.localhost:8443'].map((url) => new URL(url).host))
const elsewhere = (url) => /^(https?|wss?):/.test(url) && !known.has(new URL(url).host)

export const test = base.extend({
  /** Opens a browser session of its own, signed in as `who`. `before` runs in each page first. */
  person: async ({browser, viewport}, use) => {
    const contexts = []
    const strays = []
    const answers = []
    await use(async (who, path, options, before) => {
      const context = await browser.newContext({viewport, ...options})
      contexts.push(context)
      // Nothing may leave for another server. The Studio's own headers should
      // already see to that; this stops and reports whatever they let through.
      await context.route(elsewhere, (route) => {
        strays.push(route.request().url())
        return route.abort()
      })
      // A Studio that asks for something the server has never heard of.
      context.on('response', (response) => {
        if (response.status() === 404 && !elsewhere(response.url())) answers.push(response.text().catch(() => ''))
      })
      if (before) await context.addInitScript(before)
      const page = await context.newPage()
      page.on('websocket', (socket) => elsewhere(socket.url()) && strays.push(socket.url()))
      await signIn(page, who, path)
      return page
    })
    const unknown = (await Promise.all(answers)).flatMap((body) => /This server has no [A-Z]+ [^"]+/.exec(body)?.[0] ?? [])
    for (const context of contexts) await context.close()
    expect([...new Set(unknown)], 'addresses the server does not have').toEqual([])
    expect([...new Set(strays)], 'requests to other servers').toEqual([])
  },
  /** Makes documents and removes them after the test. */
  docs: async ({}, use) => {
    const token = await adminToken()
    const ids = []
    const assets = []
    const send = async (mutations) => {
      const done = await call(`/${V}/data/mutate/${dataset}?returnDocuments=true`, {method: 'POST', token, body: {mutations}})
      if (done.status !== 200) throw new Error(`${done.status} ${done.text}`)
      return done.json
    }
    await use({
      token,
      track: (id) => ids.push(id.replace(/^drafts\./, '')),
      trackAsset: (id) => assets.push(id),
      async upload(kind, filename, body) {
        const {json} = await call(`/${V}/assets/${kind}/${dataset}?filename=${filename}`, {method: 'POST', token, body})
        assets.push(json.document._id)
        return json.document
      },
      async draft(fields) {
        const id = crypto.randomUUID()
        ids.push(id)
        await send([{create: {_id: `drafts.${id}`, _type: 'post', ...fields}}])
        return id
      },
      send,
      raw: async (id) => (await call(`/${V}/data/doc/${dataset}/${id}`, {token})).json.documents[0],
      find: async (query, params = {}) => {
        const {json} = await call(`/${V}/data/query/${dataset}?perspective=raw`, {method: 'POST', token, body: {query, params}})
        return json.result
      },
      anonymous: async (id) =>
        (await call(`/${V}/data/query/${dataset}?query=${encodeURIComponent(`*[_id in ["${id}", "drafts.${id}"]]`)}`)).json.result,
    })
    if (ids.length) await send(ids.flatMap((id) => [{delete: {id}}, {delete: {id: `drafts.${id}`}}]))
    if (assets.length) await send(assets.map((id) => ({delete: {id}})))
  },
})

export const open = async (page, id) => {
  await page.goto(`/structure/post;${id}`)
  await expect(title(page)).toBeEditable()
}
export const title = (page) => page.getByTestId('field-title').getByTestId('string-input')
export const summary = (page) => page.getByTestId('field-summary').locator('textarea')
export const saved = (page) => expect(page.getByTestId('pane-footer')).toContainText(/Saved|just now|Last/)
/** Picks an entry of the menu next to Publish. */
export async function choose(page, name) {
  await page.getByTestId('action-menu-button').last().click()
  await page.getByRole('menuitem', {name}).click()
}
