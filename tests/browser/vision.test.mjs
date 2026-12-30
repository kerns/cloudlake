import {randomUUID} from 'node:crypto'
import {V, api, call} from '../support/api.mjs'
import {dataset, expect, test} from './studio.mjs'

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

test('A query in the log opens in Vision with its parameters, and one that cannot be shown there does not', async ({person, docs, baseURL}) => {
  const word = `Test ${randomUUID().slice(0, 8)}`
  const studio = new URL(baseURL).origin
  const ask = (query, more = {}) => call(`/${V}/data/query/${dataset}?${new URLSearchParams({query, $word: JSON.stringify(word), ...more})}`, {token: docs.token, headers: {origin: studio}})
  await ask(`{"said": $word, "sum": 40 + 2}`, {perspective: 'published'})
  await ask(`{"kept": $token}`, {$token: '"abc"'})
  await ask(`{"stack": $word}`, {perspective: 'rTest,drafts'})
  await ask(`{"long": $word, "x": "${'x'.repeat(4_100)}"}`)
  const page = await person('ada', '/structure')
  await page.goto(`${api}/admin#/log?${new URLSearchParams({text: word})}`)
  const line = (text) => page.locator('[data-slot=line]').filter({hasText: text})
  const details = page.locator('[data-slot=detail]')
  const link = details.getByRole('link', {name: 'Open in Vision'})
  for (const text of ['"kept"', '"stack"', '"long"']) {
    await line(text).click()
    await expect(details).toContainText(text)
    await expect(link).toHaveCount(0)
    await line(text).click()
  }
  await line('"said"').click()
  const [vision] = await Promise.all([page.waitForEvent('popup'), link.click()])
  // It has run already, as whoever is signed in there.
  const shown = (id) => vision.getByTestId(id).filter({visible: true})
  await expect(shown('vision-result')).toContainText(word)
  await expect(shown('vision-result')).toContainText('42')
  await expect(shown('vision-query-editor')).toContainText('"said": $word')
  expect(new URL(vision.url()).searchParams.get('vision[url]')).toContain('perspective=published')
})

test('Vision gives an agent in the browser its tools', async ({person, docs}) => {
  const word = `Test ${randomUUID().slice(0, 8)}`
  const [{id}] = (await docs.send([{create: {_type: 'post', title: word}}])).results
  docs.track(id)
  // Stands in for a browser with WebMCP.
  const page = await person('ada', '/vision', {}, () => {
    const tools = new Map()
    window.agentTools = tools
    Object.defineProperty(document, 'modelContext', {value: {registerTool: (tool, {signal}) => {
      tools.set(tool.name, tool)
      signal.addEventListener('abort', () => tools.get(tool.name) === tool && tools.delete(tool.name))
    }}})
  })
  const use = async (name, input) => {
    const {isError, content} = await page.evaluate(async ([name, input]) => window.agentTools.get(name).execute(input), [name, input])
    return {isError, text: content[0].text}
  }
  await expect.poll(() => page.evaluate(() => window.agentTools.size)).toBeGreaterThan(5)
  const query = '*[_type == "post" && title == $word]{title}'
  expect(JSON.parse((await use('vision_run_query', {query, params: {word}})).text).result).toEqual([{title: word}])
  expect(JSON.parse((await use('vision_get_state')).text)).toMatchObject({dataset})
  expect((await use('vision_describe_schema', {})).text).toContain('post')
  expect((await use('vision_check_query', {query: '*[_type == "post"]{nothingLikeIt}'})).text).toContain('nothingLikeIt')
  expect(JSON.parse((await use('vision_explain_query', {query, params: {word}})).text)).toMatchObject({plan: expect.stringContaining('INDEX documents_type'), standsOut: []})
  // A dry run says what would change, and changes nothing.
  const dry = JSON.parse((await use('vision_preview_mutations', {mutations: [{patch: {id, set: {title: 'Other'}}}]})).text)
  expect(dry.documents).toMatchObject([{before: {title: word}, after: {title: 'Other'}}])
  expect((await call(`/${V}/data/doc/${dataset}/${id}`, {token: docs.token})).json.documents[0].title).toBe(word)
})

test('Vision shows the plan of a query', async ({person}) => {
  const page = await person('ada', '/vision')
  await page.getByTestId('vision-query-editor').locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('*[_type == "post"')
  await page.getByText('Explain', {exact: true}).click()
  await page.getByRole('button', {name: 'Show the query plan'}).click()
  await expect(page.getByText('documents_type').first()).toBeVisible()
})
