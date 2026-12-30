import {createHash} from 'node:crypto'
import {V, api, call} from '../support/api.mjs'
import {png} from '../support/png.mjs'
import {cable} from './network.mjs'
import {choose, dataset, expect, open, saved, summary, test, title} from './studio.mjs'

test('signing in, staying signed in, and signing out', async ({person}) => {
  const page = await person('ada')
  await page.reload()
  await expect(page.getByTestId('studio-navbar')).toBeVisible()
  await page.locator('#user-menu').or(page.getByRole('button', {name: /user menu/i})).first().click()
  await page.getByRole('menuitem', {name: /sign out/i}).click()
  await expect(page.getByRole('link', {name: 'Email and password'})).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', {name: 'Email and password'})).toBeVisible()
})

test('a wrong password is refused', async ({page}) => {
  await page.goto('/')
  await page.getByRole('link', {name: 'Email and password'}).click()
  await page.getByLabel('Email').fill('nobody@example.com')
  await page.getByLabel(/^Password/).fill('not the password')
  await page.getByRole('button', {name: 'Sign in'}).click()
  await expect(page.getByRole('alert')).toContainText('wrong')
})

test('an edit survives a reload', async ({person, docs}) => {
  const page = await person('ada')
  await page.getByTestId('action-intent-button').click()
  await expect(title(page)).toBeEditable()
  const text = `Survivor ${Date.now()}`
  await title(page).fill(text)
  const current = () => /;([0-9a-f-]{36})/.exec(page.url())?.[1]
  await expect.poll(current).toBeTruthy()
  const id = current()
  docs.track(id)
  await expect.poll(async () => (await docs.raw(`drafts.${id}`))?.title).toBe(text)
  await page.reload()
  await expect(title(page)).toHaveValue(text)
  await expect(page.getByTestId('document-list-pane').getByText(text)).toBeVisible()
})

test('two sessions see each other’s edits without reloading', async ({person, docs}) => {
  const id = await docs.draft({title: 'Shared'})
  const [ada, eva] = [await person('ada'), await person('eva')]
  await open(ada, id)
  await open(eva, id)
  await title(ada).fill('Written by Ada')
  await expect(title(eva)).toHaveValue('Written by Ada')
  await summary(eva).fill('Added by Eva')
  await expect(summary(ada)).toHaveValue('Added by Eva')
  // The list on the left follows too.
  await expect(eva.getByTestId('document-list-pane').getByText('Written by Ada')).toBeVisible()
})

test('simultaneous edits to different fields both survive', async ({person, docs}) => {
  const id = await docs.draft({title: 'Start', summary: 'Start'})
  const [ada, eva] = [await person('ada'), await person('eva')]
  await open(ada, id)
  await open(eva, id)
  const [one, two] = ['The title Ada is typing right now', 'The summary Eva is typing right now']
  await title(ada).fill('')
  await summary(eva).fill('')
  await Promise.all([title(ada).pressSequentially(one, {delay: 40}), summary(eva).pressSequentially(two, {delay: 40})])
  for (const page of [ada, eva]) {
    await expect(title(page)).toHaveValue(one)
    await expect(summary(page)).toHaveValue(two)
  }
  await expect.poll(async () => docs.raw(`drafts.${id}`)).toMatchObject({title: one, summary: two})
})

test('after a dropped connection a session catches up: nothing missing, nothing twice', async ({person, docs}) => {
  const id = await docs.draft({title: 'Online', summary: ''})
  const line = await cable()
  const [ada, eva] = [await person('ada', undefined, {proxy: line.proxy}), await person('eva')]
  await open(ada, id)
  await open(eva, id)
  expect(line.connections).toBeGreaterThan(0)
  line.unplug()
  // Each edit adds to the text, so a missing or repeated one would show.
  for (let n = 1; n <= 5; n++) {
    const {summary: before} = await docs.raw(`drafts.${id}`)
    await docs.send([{patch: {id: `drafts.${id}`, diffMatchPatch: {summary: `@@ -${before.length || 0},0 +${(before.length || 0) + 1},2 @@\n+${n},\n`}}}])
  }
  await title(eva).fill('Changed while Ada was away')
  await expect(summary(eva)).toHaveValue('1,2,3,4,5,')
  await expect.poll(async () => (await docs.raw(`drafts.${id}`)).title).toBe('Changed while Ada was away')
  await expect(title(ada)).toHaveValue('Online')
  line.plug()
  await expect(title(ada)).toHaveValue('Changed while Ada was away', {timeout: 60_000})
  await expect(summary(ada)).toHaveValue('1,2,3,4,5,')
  // And it works both ways again.
  await title(ada).fill('Ada is back')
  await expect(title(eva)).toHaveValue('Ada is back')
  line.close()
})

test('a draft is invisible to anonymous queries until published', async ({person, docs}) => {
  const id = await docs.draft({title: 'Secret plan'})
  const page = await person('ada')
  await open(page, id)
  expect(await docs.anonymous(id)).toEqual([])
  await page.getByTestId('action-publish').click()
  await expect.poll(() => docs.anonymous(id)).toMatchObject([{_id: id, title: 'Secret plan'}])

  // An edit after that stays private as well, until it is discarded. An answer
  // may be a few seconds old, but none may ever hold the edit.
  let leaked = false
  const seen = async () => {
    const answer = await docs.anonymous(id)
    leaked ||= JSON.stringify(answer).includes('Secret change')
    return answer
  }
  await title(page).fill('Secret change')
  await expect.poll(async () => (await docs.raw(`drafts.${id}`))?.title).toBe('Secret change')
  await saved(page)
  await expect.poll(seen).toMatchObject([{title: 'Secret plan'}])
  for (let n = 0; n < 20; n++) await seen()
  expect(leaked).toBe(false)
  await choose(page, /discard changes/i)
  await page.getByTestId('confirm-dialog').or(page.getByRole('dialog')).getByRole('button', {name: /discard|confirm/i}).click()
  await expect(title(page)).toHaveValue('Secret plan')
  await expect.poll(() => docs.raw(`drafts.${id}`)).toBeUndefined()

  // Studio offers this on the published version only.
  await page.getByTestId('document-header-Published-chip').click()
  await page.getByRole('button', {name: 'Unpublish'}).click()
  await page.getByRole('dialog').getByRole('button', {name: /unpublish/i}).click()
  await expect.poll(() => docs.anonymous(id)).toEqual([])
  await expect.poll(async () => (await docs.raw(`drafts.${id}`))?.title).toBe('Secret plan')

  await open(page, id)
  await choose(page, /delete/i)
  await page.getByRole('dialog').getByRole('button', {name: /delete/i}).click()
  await expect.poll(() => docs.raw(`drafts.${id}`)).toBeUndefined()
})

test('an uploaded image displays and is stored unchanged', async ({person, docs}) => {
  const id = await docs.draft({title: 'With a picture'})
  const page = await person('ada')
  await open(page, id)
  // Different every time, so it cannot have been there before.
  const shade = Date.now() % 251
  const picture = Buffer.from(png(320, 200, (x, y) => [x % 256, y, shade]))
  const input = page.getByTestId('image-input')
  await input.scrollIntoViewIfNeeded()
  const chooser = page.waitForEvent('filechooser')
  await input.getByTestId('file-input-upload-button-sanity-default').click()
  await (await chooser).setFiles({name: 'gradient.png', mimeType: 'image/png', buffer: picture})
  const shown = input.locator('img').first()
  await expect(shown).toBeVisible()
  await expect.poll(() => shown.evaluate((img) => img.complete && img.naturalWidth)).toBeGreaterThan(0)
  await expect.poll(async () => (await docs.raw(`drafts.${id}`)).mainImage?.asset?._ref).toMatch(/^image-/)
  const ref = (await docs.raw(`drafts.${id}`)).mainImage.asset._ref
  docs.trackAsset(ref)
  const asset = await docs.raw(ref)
  expect(asset).toMatchObject({originalFilename: 'gradient.png', sha1hash: createHash('sha1').update(picture).digest('hex')})
  // R2 holds the original, byte for byte.
  const stored = await fetch(asset.url)
  expect(Buffer.compare(Buffer.from(await stored.arrayBuffer()), picture)).toBe(0)
  expect(stored.headers.get('etag')).toBeTruthy()
  // The list shows a small version of it.
  await expect(page.getByTestId('document-list-pane').locator('img').first()).toBeVisible()
})

test('a file is uploaded and can be downloaded', async ({person, docs}) => {
  const id = await docs.draft({title: 'With a file'})
  const page = await person('ada')
  await open(page, id)
  await page.getByText('Attachment', {exact: true}).scrollIntoViewIfNeeded()
  const text = `notes ${Date.now()}`
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId('file-input-upload-button-sanity-default').last().click()
  await (await chooser).setFiles({name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from(text)})
  await expect.poll(async () => (await docs.raw(`drafts.${id}`)).attachment?.asset?._ref).toMatch(/^file-/)
  await expect(page.getByText('notes.txt').first()).toBeVisible()
  const ref = (await docs.raw(`drafts.${id}`)).attachment.asset._ref
  docs.trackAsset(ref)
  const {url} = await docs.raw(ref)
  expect((await call(url)).text).toBe(text)
})

test('people see who else is in a document', async ({person, docs}) => {
  const id = await docs.draft({title: 'Together'})
  const [ada, eva] = [await person('ada'), await person('eva')]
  await open(ada, id)
  await open(eva, id)
  await title(eva).click()
  const others = ada.getByTestId('document-panel-scroller').or(ada.getByTestId('document-pane')).first()
  await expect(others.locator('[data-ui="Avatar"]', {hasText: 'EE'}).first()).toBeVisible()
  await eva.close()
  await expect(others.locator('[data-ui="Avatar"]', {hasText: 'EE'})).toHaveCount(0, {timeout: 40_000})
})

test('signed-out people cannot write', async ({docs}) => {
  const id = await docs.draft({title: 'Mine'})
  const body = {mutations: [{patch: {id: `drafts.${id}`, set: {title: 'Taken'}}}]}
  expect((await call(`/${V}/data/mutate/${dataset}`, {method: 'POST', body})).status).toBe(401)
  const actions = [{actionType: 'sanity.action.document.publish', draftId: `drafts.${id}`, publishedId: id}]
  expect((await call(`/${V}/data/actions/${dataset}`, {method: 'POST', body: {actions}})).status).toBe(401)
  expect((await fetch(`${api}/${V}/assets/images/${dataset}`, {method: 'POST', body: png(2, 2, () => [0, 0, 0])})).status).toBe(401)
  expect((await docs.raw(`drafts.${id}`)).title).toBe('Mine')
})
