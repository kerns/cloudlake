import {expect, test} from './studio.mjs'

test('Vision asks the server a question in GROQ', async ({person}) => {
  const page = await person('ada', '/vision')
  const editor = page.getByTestId('vision-query-editor').locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('{"sum": 40 + 2')
  await page.getByTestId('vision-fetch-button').click()
  await expect(page.getByTestId('vision-result')).toContainText('42')
  // Nothing is offered that only Sanity's own service can do.
  await expect(page.getByTestId('vision-query-action-chips').getByRole('button', {name: 'Edit'})).toHaveCount(0)
})
