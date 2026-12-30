// Scheduled publishing and releases, clicked through in the Studio.
import {randomUUID} from 'node:crypto'
import {act, deployed} from '../support/api.mjs'
import {choose, dataset, expect, open, test, title} from './studio.mjs'

const site = process.env.SITE_URL ?? (deployed ? undefined : 'https://example.localhost:8443')
const ask = async (docs, id) => (await docs.anonymous(id))[0]?.title
const releases = async (docs, text) => docs.find(`*[_type == "system.release" && metadata.title == $text]{_id, state, publishAt}`, {text})
/** As the field shows a time: Dec 27, 2026 21:20 */
const shown = (time) => {
  const part = (options) => new Intl.DateTimeFormat('en-US', options).format(time)
  return `${part({month: 'short'})} ${String(time.getDate()).padStart(2, '0')}, ${time.getFullYear()} ${part({hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})}`
}
const forget = async (docs, ids) => {
  for (const id of ids) expect((await act(dataset, docs.token, {actionType: 'sanity.action.release.delete', releaseId: id.split('.').pop()})).status).toBe(200)
}
async function pickTime(page, time) {
  const field = page.getByRole('dialog').getByRole('textbox', {name: /Publish on/})
  await field.fill(shown(time))
  await field.press('Tab')
}

test('a post scheduled in the Studio appears on the website by itself', async ({person, page: visitor, docs}) => {
  test.setTimeout(240_000)
  const text = `Scheduled ${randomUUID().slice(0, 8)}`
  const id = await docs.draft({title: text, slug: {_type: 'slug', current: `test-${randomUUID()}`}, publishedAt: new Date().toISOString()})
  const page = await person('ada')
  await open(page, id)
  await choose(page, /schedule/i)
  // The next whole minute that leaves some time to look around first.
  const at = new Date(Math.ceil((Date.now() + 20_000) / 60_000) * 60_000)
  await pickTime(page, at)
  await page.getByRole('dialog').getByRole('button', {name: 'Schedule', exact: true}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(async () => (await docs.find('*[_type == "system.release" && state == "scheduled" && publishAt == $at]', {at: at.toISOString().replace('.000Z', 'Z')})).length).toBeGreaterThan(0)
  expect(await ask(docs, id)).toBeUndefined()
  // Under a schedule the text is locked.
  await expect(title(page)).not.toBeEditable()

  if (site) {
    await visitor.goto(site)
    await expect(visitor.getByRole('heading', {name: text})).toHaveCount(0)
  }
  await expect.poll(() => ask(docs, id), {timeout: at - Date.now() + 20_000, intervals: [250]}).toBe(text)
  const late = Date.now() - at
  console.log(`published ${late} ms after the chosen time`)
  expect(late).toBeGreaterThanOrEqual(-1_000)
  if (site) await expect(visitor.getByRole('heading', {name: text})).toBeVisible()
  await forget(docs, await docs.find('*[_type == "system.release" && state == "published" && metadata.cardinality == "one" && metadata.intendedPublishAt == $at]._id', {at: at.toISOString()}))
})

test('a release publishes several documents together', async ({person, docs}) => {
  const mark = randomUUID().slice(0, 8)
  const name = `Test release ${mark}`
  const [one, two] = [`First ${mark}`, `Second ${mark}`]
  const ids = [await docs.draft({title: one}), await docs.draft({title: two})]
  const page = await person('ada', '/releases')
  const trouble = []
  page.on('response', (answer) => answer.status() >= 400 && trouble.push(`${answer.status()} ${answer.url()}`))

  await page.getByRole('button', {name: 'New release'}).first().click()
  await page.getByRole('dialog').getByPlaceholder('Untitled release').fill(name)
  await page.getByRole('dialog').getByRole('button', {name: 'Create release'}).click()
  for (const text of [one, two]) {
    await page.getByRole('button', {name: 'Add document'}).click()
    await page.getByPlaceholder('Search', {exact: true}).fill(text)
    await page.getByRole('option').or(page.getByTestId('search-results')).getByText(text).first().click()
    await expect(page.getByTestId('table-row').filter({hasText: text})).toBeVisible()
  }
  for (const id of ids) expect(await docs.anonymous(id)).toEqual([])

  await page.getByTestId('publish-all-button').click()
  await page.getByTestId('confirm-publish-dialog').getByRole('button', {name: /run|publish/i}).click()
  await expect.poll(async () => [await ask(docs, ids[0]), await ask(docs, ids[1])]).toEqual([one, two])
  expect((await releases(docs, name))[0].state).toBe('published')

  // What happened is listed.
  await page.goto(`/releases/${(await releases(docs, name))[0]._id.split('.').pop()}`)
  await page.getByRole('button', {name: 'Activity'}).click()
  await expect(page.getByText(/^Published the/).first()).toBeVisible()
  expect(trouble).toEqual([])
  await forget(docs, (await releases(docs, name)).map(({_id}) => _id))
})
