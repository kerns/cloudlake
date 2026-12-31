// Editors working together: comments in the margin, and tasks.
import {randomUUID} from 'node:crypto'
import {V, call, project} from '../support/api.mjs'
import {dataset, expect, open, test, title} from './studio.mjs'

/** Errors that belong to the features under test. */
const watch = (page, trouble) =>
  page.on('response', (answer) => answer.status() >= 400 && /comments|datasets/.test(answer.url()) && trouble.push(`${answer.status()} ${answer.url()}`))

test('two people discuss a field, and resolve it', async ({person, docs}) => {
  const id = await docs.draft({title: 'Working title'})
  const trouble = []
  const [ada, eva] = [await person('ada'), await person('eva')]
  for (const page of [ada, eva]) {
    watch(page, trouble)
    await open(page, id)
  }
  await ada.getByTestId('field-title').hover()
  await ada.getByTestId('field-title').getByRole('button', {name: 'Add comment'}).click()
  await ada.getByTestId('comment-input-editable').first().fill('Is this the final title? ')
  await ada.getByTestId('comment-input-mention-button').first().click()
  await expect(ada.getByTestId('comments-mentions-menu').getByText(/Eva/)).toBeVisible()
  await ada.keyboard.type('Eva')
  await expect(ada.getByTestId('comments-mentions-menu').getByText(/Ada/)).toHaveCount(0)
  await ada.keyboard.press('Enter')
  await expect(ada.getByTestId('comments-mentions-menu')).toHaveCount(0)
  await ada.getByTestId('comment-input-send-button').first().click()

  // Eva sees it without reloading, opens it and answers.
  const field = eva.getByTestId('field-title')
  await field.getByRole('button', {name: /comment/i}).filter({hasText: '1'}).click()
  const thread = eva.getByTestId('comments-list-item').filter({hasText: 'Is this the final title?'})
  await expect(thread).toContainText(/@Eva/)
  await thread.getByTestId('comment-input-editable').fill('Yes, keep it.')
  await thread.getByTestId('comment-input-send-button').click()
  const seen = ada.getByTestId('comments-list-item').filter({hasText: 'Is this the final title?'})
  await expect(seen).toContainText('Yes, keep it.')

  // Resolved for one is resolved for both.
  await seen.hover()
  await seen.getByTestId('comments-list-item-status-button').first().click()
  await expect(seen).toHaveCount(0)
  await expect(thread).toHaveCount(0)
  const store = `organizationId=${project}&resourceType=dataset&resourceId=${project}.${dataset}`
  const mine = encodeURIComponent(`*[target.sourceDocumentId == "drafts.${id}" && !defined(parentCommentId)]._id`)
  const {result} = (await call(`/vX/collaboration/comments/query?${store}&query=${mine}`, {token: docs.token})).json
  expect(result).toHaveLength(1)
  for (const one of result) await call(`/vX/collaboration/comments/${one}?${store}`, {method: 'DELETE', token: docs.token})
  // None of it is in the document.
  expect(Object.keys(await docs.raw(`drafts.${id}`)).filter((name) => !name.startsWith('_'))).toEqual(['title'])
  expect(trouble).toEqual([])
})

test('a task given to someone shows up on their list', async ({person, docs}) => {
  test.skip(process.env.SANITY_STUDIO_TASKS === 'off', 'This Studio was built without Tasks')
  const id = await docs.draft({title: 'Needs work'})
  const what = `Check the depths ${randomUUID().slice(0, 8)}`
  // A Studio that was open before the first task ever made in a dataset looks
  // for tasks again when it is reloaded, not sooner. So there is room for them already.
  const {datasetName} = (await call(`/vX/comments/${dataset}/setup`, {method: 'POST', token: docs.token})).json
  const trouble = []
  const [ada, eva] = [await person('ada'), await person('eva')]
  for (const page of [ada, eva]) watch(page, trouble)
  await open(ada, id)
  await ada.getByTestId('tasks-toolbar').click()
  await ada.getByRole('button', {name: 'New task'}).first().click()
  await ada.getByPlaceholder('Task title').fill(what)
  await ada.getByText('Select assignee').click()
  await ada.getByRole('menuitem', {name: /Eva/}).click()
  await ada.getByRole('button', {name: 'Create Task'}).click()

  await eva.getByTestId('tasks-toolbar').click()
  const item = eva.getByTestId('tasks-list-item').filter({hasText: what})
  await expect(item).toBeVisible()
  await item.getByText(what).click()
  // It leads to the document, and can be talked about.
  await expect(eva.getByText('Eva Editor').first()).toBeVisible()
  await expect(eva.getByText('Add a comment...')).toBeVisible()
  await eva.getByTestId('comment-input-editable').last().fill('On it.')
  await eva.getByTestId('comment-input-send-button').last().click()
  await ada.getByRole('tab', {name: 'Subscribed'}).click()
  await ada.getByTestId('tasks-list-item').getByText(what).click()
  await expect(ada.getByText('On it.')).toBeVisible()

  const done = await call(`/${V}/data/mutate/${datasetName}`, {method: 'POST', token: docs.token, body: {mutations: [{delete: {query: '*[title == $what]', params: {what}}}]}})
  expect(done.status).toBe(200)
  await expect(eva.getByTestId('tasks-list-item').filter({hasText: what})).toHaveCount(0)
  expect(trouble).toEqual([])
})
