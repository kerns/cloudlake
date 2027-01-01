import {administrator, api, deployed} from '../support/api.mjs'
import {model, wordsIn} from '../support/model.mjs'
import {png} from '../support/png.mjs'
import {sql} from '../support/second-project.mjs'
import {expect, open, saved, summary, test as base, title} from './studio.mjs'

const test = base.extend({
  ai: async ({}, use) => {
    const ai = await model()
    await use(ai)
    await ai.close()
  },
})
test.skip(deployed, 'The stand-in for the model listens on this computer')

const block = (key, ...children) => ({_type: 'block', _key: key, style: 'normal', markDefs: [], children: children.map(([text, ...marks], n) => ({_type: 'span', _key: `${key}${n}`, text, marks}))})

/** Opens the AI menu of a field, as somebody does who points at it. */
async function menu(page, field) {
  const at = page.getByTestId(`field-${field}`)
  await at.hover({position: {x: 20, y: 8}})
  await at.getByRole('button', {name: 'AI', exact: true}).first().click()
}
const pick = (page, name) => page.getByRole('menuitem', {name, exact: true}).click()
const shot = (page, name) => page.screenshot({path: `test-results/ai-${name}.png`})

test('a proposal becomes the draft\'s text', async ({person, docs, ai}) => {
  const id = await docs.draft({title: 'Harbour seals', body: [block('a', ['They sleep on the sandbank.'])]})
  const page = await person('eva', '/structure/post')
  await open(page, id)
  let go
  const waiting = new Promise((resolve) => (go = resolve))
  ai.reply = async () => (await waiting, {proposals: ['Seals sleep on the sandbank by day.', 'Where the seals rest.', 'A sandbank full of seals.']})
  await menu(page, 'summary')
  await shot(page, 'menu')
  await pick(page, 'Suggest')
  await expect(page.getByRole('dialog')).toContainText('Writing…')
  await shot(page, 'busy')
  go()
  await expect(page.getByRole('dialog').getByRole('button', {name: 'Where the seals rest.'})).toBeVisible()
  await shot(page, 'suggest')
  expect(wordsIn(ai.asked[0])).toContain('Title: Harbour seals\nBody:\nThey sleep on the sandbank.')
  await page.getByLabel('Instructions').fill('Ask a question')
  ai.reply = () => ({proposals: ['Where do seals sleep?']})
  await page.keyboard.press('Enter')
  await page.getByRole('button', {name: 'Where do seals sleep?'}).click()
  expect(wordsIn(ai.asked[1])).toContain('Ask a question')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(summary(page)).toHaveValue('Where do seals sleep?')
  await saved(page)
  await expect.poll(async () => (await docs.raw(`drafts.${id}`)).summary).toBe('Where do seals sleep?')
})

test('what a colleague wrote in the meantime stays', async ({person, docs, ai}) => {
  const id = await docs.draft({title: 'Seals', summary: 'Old words'})
  const page = await person('eva', '/structure/post')
  await open(page, id)
  ai.reply = () => ({proposals: ['New words']})
  await menu(page, 'summary')
  await pick(page, 'Suggest')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Old words')
  await expect(dialog.getByRole('button', {name: 'New words'})).toBeVisible()
  await docs.send([{patch: {id: `drafts.${id}`, set: {summary: 'From a colleague'}}}])
  await expect(dialog).toContainText('From a colleague')
  await dialog.getByRole('button', {name: 'New words'}).click()
  await expect(page.getByText('The field was changed in the meantime')).toBeVisible()
  expect((await docs.raw(`drafts.${id}`)).summary).toBe('From a colleague')
  await page.getByRole('button', {name: 'Try again'}).click()
  await dialog.getByRole('button', {name: 'New words'}).click()
  await expect(summary(page)).toHaveValue('New words')
  await expect(summary(page)).toBeFocused()
})

test('correcting rich text keeps links, bold and pictures', async ({person, docs, ai}) => {
  const picture = {_type: 'image', _key: 'p'}
  const body = [block('a', ['Teh seals '], ['sleep', 'strong'], [' al day.']), picture, block('b', ['This is right.'])]
  const id = await docs.draft({title: 'Seals', body})
  const page = await person('eva', '/structure/post')
  await open(page, id)
  ai.reply = (question) => {
    expect(wordsIn(question)).toContain('{"n":1,"text":"sleep"}')
    return {pieces: ['The seals ', 'sleep', ' all day.', 'This is right.'].map((text, n) => ({n, text}))}
  }
  await menu(page, 'body')
  await pick(page, 'Correct spelling and grammar')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('The seals sleep all day.')
  await expect(dialog).not.toContainText('This is right.')
  await shot(page, 'correct')
  await dialog.getByRole('button', {name: 'Replace'}).click()
  await expect.poll(async () => (await docs.raw(`drafts.${id}`)).body).toEqual([block('a', ['The seals '], ['sleep', 'strong'], [' all day.']), picture, block('b', ['This is right.'])])

  ai.reply = () => ({pieces: ['The seals ', 'sleep', ' all day.', 'This is right.'].map((text, n) => ({n, text}))})
  await menu(page, 'body')
  await pick(page, 'Correct spelling and grammar')
  await expect(dialog).toContainText('No mistakes found.')
  await expect(dialog.getByRole('button', {name: 'Replace'})).toHaveCount(0)
})

test('a draft fills an empty rich text field', async ({person, docs, ai}) => {
  const id = await docs.draft({title: 'Seals'})
  const page = await person('eva', '/structure/post')
  await open(page, id)
  ai.reply = () => ({paragraphs: [{style: 'h2', text: 'Where they sleep'}, {style: 'normal', text: 'On the sandbank.'}]})
  await menu(page, 'body')
  await pick(page, 'Write a draft…')
  expect(ai.asked).toHaveLength(0)
  // As a person does: typing at once, spaces and all.
  await expect(page.getByLabel('Instructions')).toBeFocused()
  await page.keyboard.type('Sleeping places at sea')
  await expect(page.getByLabel('Instructions')).toHaveValue('Sleeping places at sea')
  await page.getByRole('button', {name: 'Write', exact: true}).click()
  await expect(page.getByRole('dialog')).toContainText('On the sandbank.')
  await shot(page, 'draft')
  await page.getByRole('button', {name: 'Insert', exact: true}).click()
  await expect.poll(async () => (await docs.raw(`drafts.${id}`)).body?.map(({style, children}) => [style, children[0].text])).toEqual([['h2', 'Where they sleep'], ['normal', 'On the sandbank.']])
})

test('an alternative text is written from the picture', async ({person, docs, ai}) => {
  const image = await docs.upload('images', 'seal.png', png(400, 300, (x) => [30, 90, x % 256]))
  const id = await docs.draft({title: 'Seals', mainImage: {_type: 'image', asset: {_type: 'reference', _ref: image._id}}})
  const page = await person('eva', '/structure/post')
  await open(page, id)
  ai.reply = (question) => {
    expect(question.input.at(-1).content.map(({type}) => type)).toEqual(['input_text', 'input_image'])
    return {proposals: ['A grey seal asleep on wet sand']}
  }
  await page.getByTestId('field-mainImage.alt').scrollIntoViewIfNeeded()
  await menu(page, 'mainImage.alt')
  await pick(page, 'Describe the image')
  await page.getByRole('button', {name: 'A grey seal asleep on wet sand'}).click()
  await expect.poll(async () => (await docs.raw(`drafts.${id}`)).mainImage.alt).toBe('A grey seal asleep on wet sand')
})

test('a problem is said, nothing changes, and other fields have no AI', async ({person, docs, ai}) => {
  const id = await docs.draft({title: 'Seals'})
  const page = await person('eva', '/structure/post')
  await open(page, id)
  ai.reply = () => ({status: 401, body: {}})
  await menu(page, 'title')
  await pick(page, 'Shorten')
  await expect(page.getByRole('dialog')).toContainText('OpenAI did not accept the API key. An administrator can enter another one in the dashboard, under AI.')
  await shot(page, 'problem')
  await page.keyboard.press('Escape')
  await expect(title(page)).toHaveValue('Seals')
  for (const field of ['slug', 'publishedAt']) {
    await page.getByTestId(`field-${field}`).hover({position: {x: 20, y: 8}})
    await expect(page.getByTestId(`field-${field}`).getByRole('button', {name: 'AI', exact: true})).toHaveCount(0)
  }
})

test('an administrator changes the model in the dashboard, and turns AI off', async ({page, ai}) => {
  const forget = () => sql('DELETE FROM ai_settings')
  forget()
  try {
    const {email, password} = await administrator()
    await page.goto(`${api}/admin#/ai`)
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', {name: 'Sign in'}).click()
    const main = page.getByRole('main')
    await expect(main.getByRole('definition').first()).toHaveText('stand-in')
    await shot(page, 'dashboard')

    await main.getByRole('button', {name: 'Change model'}).click()
    const dialog = page.getByRole('dialog')
    // A provider's own fields are there only when it is chosen.
    await dialog.getByText('Anthropic', {exact: true}).click()
    await expect(dialog.getByLabel('Anthropic API key')).toBeVisible()
    await expect(dialog.getByLabel('OpenAI API key')).toHaveCount(0)
    await dialog.getByRole('button', {name: 'Save'}).click()
    await expect(dialog.getByRole('alert')).toHaveText('API key is required.')
    await expect(dialog.getByLabel('Anthropic API key')).toBeFocused()
    await shot(page, 'dashboard-change')
    await dialog.getByText('Cloudflare Workers AI', {exact: true}).click()
    for (const name of ['Anthropic', 'OpenAI']) await expect(dialog.getByLabel(`${name} API key`)).toHaveCount(0)

    // What does not work is not kept, and what was filled in stays.
    await dialog.getByText('OpenAI', {exact: true}).click()
    await dialog.getByLabel('Model ID').fill('better')
    await dialog.getByLabel('OpenAI API key').fill('sk-typed')
    ai.reply = () => ({status: 401, body: {}})
    await dialog.getByRole('button', {name: 'Save'}).click()
    await expect(dialog.getByRole('alert')).toHaveText('OpenAI did not accept the API key. Nothing was changed.')
    ai.reply = () => ({proposals: ['Seals at rest']})
    await dialog.getByRole('button', {name: 'Save'}).click()
    await expect(page.getByText('Seals at rest')).toBeVisible()
    await expect(dialog).toHaveCount(0)
    await expect(main.getByRole('definition').first()).toHaveText('better')
    expect(ai.asked.at(-1)).toMatchObject({model: 'better', authorization: 'Bearer sk-typed'})

    await main.getByRole('button', {name: 'Turn off…'}).click()
    await page.getByRole('alertdialog').getByRole('button', {name: 'Turn off'}).click()
    await expect(main.getByText('AI is turned off')).toBeVisible()
    await shot(page, 'dashboard-off')
  } finally {
    forget()
  }
})
