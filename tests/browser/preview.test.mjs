// The Studio's Preview: the example website with drafts in it.
import {randomUUID} from 'node:crypto'
import {V, call, deployed} from '../support/api.mjs'
import {dataset, expect, test, title} from './studio.mjs'

const site = process.env.SITE_URL ?? (deployed ? undefined : 'https://example.localhost:8443')
test.skip(!site, 'no example website is deployed (SITE_URL)')

async function published(docs, text) {
  const id = await docs.draft({title: text, slug: {_type: 'slug', current: `test-${randomUUID()}`}, publishedAt: new Date().toISOString()})
  await publish(docs, id)
  return {id, path: `/notes/${(await docs.raw(id)).slug.current}`}
}
async function publish(docs, id) {
  const actions = [{actionType: 'sanity.action.document.publish', draftId: `drafts.${id}`, publishedId: id}]
  expect((await call(`/${V}/data/actions/${dataset}`, {method: 'POST', token: docs.token, body: {actions}})).status).toBe(200)
}
const plain = (text) => text.replace(/[​-‏⁠-⁯﻿]/g, '')

test('preview: typing shows on the website at once, and only there', async ({person, page: visitor, docs}) => {
  const note = await published(docs, 'As published')
  const page = await person('ada', `/presentation?preview=${encodeURIComponent(note.path)}`)
  const frame = page.frameLocator('iframe')
  const headline = frame.locator('h1')
  const reads = (text) => expect.poll(async () => plain(await headline.textContent()), {intervals: [50]}).toBe(text)
  await reads('As published')

  // Clicking the headline opens its field.
  await frame.locator('sanity-visual-editing').waitFor({state: 'attached'})
  await expect(async () => {
    await headline.click()
    await expect(title(page)).toBeFocused({timeout: 2_000})
  }).toPass()
  await title(page).fill('First words')
  const typed = Date.now()
  await reads('First words')
  console.log(`typing shown after ${Date.now() - typed} ms`)
  await visitor.goto(site + note.path)
  await expect(visitor.locator('h1')).toHaveText('As published')

  // The visitor's page is open while the change is published.
  await page.getByTestId('action-publish').click()
  await expect(visitor.locator('h1')).toHaveText('First words')
  await expect(visitor.locator('.draft')).toHaveCount(0)
})

test('preview: only the Studio opens it', async ({page, docs}) => {
  const note = await published(docs, 'Public')
  await docs.send([{create: {...(await docs.raw(note.id)), _id: `drafts.${note.id}`, _rev: undefined, title: 'Secret'}}])
  expect((await page.request.get(`${site}/preview/enable?sanity-preview-secret=guess`, {maxRedirects: 0})).status()).toBe(401)
  const forged = `${Date.now() + 9e6}.${Buffer.from('x'.repeat(32)).toString('base64')}`
  for (const cookie of ['preview=1', `preview=${forged}`]) {
    const answer = await page.request.get(site + note.path, {headers: {cookie}})
    expect(await answer.text()).not.toContain('Secret')
  }
})
