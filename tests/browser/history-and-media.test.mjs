import {V, call} from '../support/api.mjs'
import {png} from '../support/png.mjs'
import {dataset, expect, open, test, title} from './studio.mjs'

test('an old version can be looked at and brought back', async ({person, docs}) => {
  const id = await docs.draft({title: 'Version one', summary: 'The first'})
  const publish = {actions: [{actionType: 'sanity.action.document.publish', draftId: `drafts.${id}`, publishedId: id}]}
  expect((await call(`/${V}/data/actions/${dataset}`, {method: 'POST', token: docs.token, body: publish})).status).toBe(200)
  const page = await person('ada')
  await open(page, id)
  await title(page).fill('Version two')
  await expect.poll(async () => (await docs.raw(`drafts.${id}`))?.title).toBe('Version two')

  // This says "Saved" first, and becomes a button a moment later.
  await page.getByTestId('pane-footer').getByRole('button', {name: /just now|ago|seconds?/i}).click()
  await page.getByText('History', {exact: true}).click()
  await page.getByTestId('timeline-item-button').filter({hasText: 'Published'}).first().click()
  await expect(title(page)).toHaveValue('Version one')
  await expect(title(page)).not.toBeEditable()
  await page.getByTestId('action-reverttorevision').click()
  await page.getByRole('button', {name: 'Confirm'}).click()
  await expect.poll(async () => (await docs.raw(`drafts.${id}`))?.title).toBe('Version one')
  await expect(title(page)).toBeEditable()
  await expect(title(page)).toHaveValue('Version one')
  // Bringing back is an edit of its own: "Version two" is still in the history.
  const old = await call(`/${V}/data/history/${dataset}/transactions/drafts.${id}?excludeContent=true`, {token: docs.token})
  expect(old.text.trim().split('\n').length).toBeGreaterThanOrEqual(3)
})

test('the media plugin shows, finds, tags and filters pictures', async ({person, docs}) => {
  const mark = Date.now().toString(36)
  const colour = Date.now() % 251
  const heron = await docs.upload('images', `heron-${mark}.png`, png(90, 60, (x) => [x, colour, 10]))
  const otter = await docs.upload('images', `otter-${mark}.png`, png(90, 60, (x) => [10, x, colour]))
  const page = await person('ada', '/media')
  const card = (name) => page.getByText(`${name}-${mark}.png`, {exact: true})
  await expect(card('heron')).toBeVisible()
  await expect(card('otter')).toBeVisible()
  await expect(page.locator(`img[src*="${heron.sha1hash}"]`).first()).toBeVisible()

  // Search.
  const search = page.getByPlaceholder('Search')
  await search.fill(`heron-${mark}`)
  await expect(card('otter')).toHaveCount(0)
  await expect(card('heron')).toBeVisible()
  await search.fill('')
  await expect(card('otter')).toBeVisible()

  // A new tag, put on one of them.
  const tag = `birds-${mark}`
  await page.locator('button:has([data-sanity-icon="edit"]), button:has([data-sanity-icon="compose"])').first().click()
  await page.getByRole('dialog').getByRole('textbox').fill(tag)
  await page.getByRole('dialog').getByRole('button', {name: 'Save and close'}).click()
  await expect(page.getByText(tag, {exact: true})).toBeVisible()
  const {json} = await call(`/${V}/data/query/${dataset}?query=${encodeURIComponent(`*[_type == "media.tag" && name.current == "${tag}"][0]._id`)}`, {token: docs.token})
  expect(json.result).toBeTruthy()
  docs.track(json.result)
  await page.locator(`img[src*="${heron.sha1hash}"]`).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[id*="react-select"]').first().fill(tag)
  await dialog.getByText(tag, {exact: true}).last().click()
  await dialog.getByRole('button', {name: 'Save and close'}).click()
  await expect.poll(async () => JSON.stringify((await docs.raw(heron._id)).opt ?? '')).toContain(json.result)
  expect((await docs.raw(otter._id)).opt).toBeUndefined()

  // Filter by the tag.
  const row = page.getByText(tag, {exact: true}).last()
  await row.hover()
  await page.locator('button:has([data-sanity-icon="search"])').last().click()
  await expect(card('otter')).toHaveCount(0)
  await expect(card('heron')).toBeVisible()
  await docs.send([{patch: {id: heron._id, unset: ['opt']}}])
})
