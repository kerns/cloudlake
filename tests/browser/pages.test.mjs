// The server's own pages (/admin, sign-in) and the example website.
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {isValidSignature} from '@sanity/webhook'
import {V, administrator, adminToken, api, call, deployed, own, project} from '../support/api.mjs'
import {sql} from '../support/second-project.mjs'
import {png} from '../support/png.mjs'
import {dataset, expect, test} from './studio.mjs'

const site = process.env.SITE_URL ?? (deployed ? undefined : 'https://example.localhost:8443')

async function enter(page, {email, password}, path = '/admin') {
  await page.goto(api + path)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', {name: 'Sign in'}).click()
}
const role = async (token) => (await call(`/v1/projects/${project}/members`, {token})).status

const row = (page, text) => page.getByRole('main').locator('tbody tr').filter({hasText: text})
const more = async (page, name, action) => {
  // A dialog that is still closing takes the focus, and the menu with it.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', {name: `More for ${name}`, exact: true}).click()
  await page.getByRole('menuitem', {name: action}).click()
}
const heading = (page, name) => page.getByRole('heading', {name, level: 1, exact: true})
const hooks = `/${V}/hooks/projects/${project}`

// A test that fails half-way leaves nobody and nothing behind.
test.afterEach(async () => {
  const token = await adminToken()
  for (const [path, name] of [[`/v1/projects/${project}/members`, 'name'], [`/v1/projects/${project}/tokens`, 'label'], [`/v1/projects/${project}/cors`, 'origin'], [hooks, 'name']]) {
    for (const one of (await call(path, {token})).json) {
      if (/^(Test |https:\/\/test-)[0-9a-f]{8}/.test(one[name])) await call(`${path}/${one.id}`, {method: 'DELETE', token})
    }
  }
})

test('dashboard: people are added, given a role, and removed', async ({page, docs}) => {
  const name = `Test ${randomUUID().slice(0, 8)}`
  const guest = {email: `${name.replace(' ', '-').toLowerCase()}@example.com`}
  // What its own policy forbids shows up here, as does every other mistake.
  const troubles = []
  page.on('pageerror', (error) => troubles.push(error.message))
  page.on('console', (said) => said.type() === 'error' && troubles.push(said.text()))
  await enter(page, await administrator(), '/admin#/people')
  await expect(heading(page, 'People')).toBeVisible()
  expect(troubles).toEqual([])

  // What is wrong is said at the field, and nobody is added.
  await page.getByRole('button', {name: 'Add person'}).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Email').fill('no address')
  await dialog.getByRole('button', {name: 'Add person'}).click()
  await expect(dialog.getByRole('alert')).toHaveText('Enter a valid email address.')
  await expect(dialog.getByLabel('Email')).toBeFocused()
  await expect(row(page, name)).toHaveCount(0)
  await dialog.getByLabel('Email').fill(guest.email)
  await dialog.getByText('Viewer', {exact: true}).click()
  await dialog.getByRole('button', {name: 'Add person'}).click()
  const link = await dialog.getByRole('textbox', {name: 'Link'}).inputValue()
  expect(link).toMatch(/\/admin#sid=[\w-]{43}$/)
  // It is shown once, so only "Done" puts it away.
  await page.keyboard.press('Escape')
  await page.mouse.click(5, 5)
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', {name: 'Done'}).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, name)).toBeVisible()
  const member = async () => (await call(`/v1/projects/${project}/members`, {token: docs.token})).json.find((one) => one.email === guest.email)
  expect((await member()).role).toBe('viewer')
  // The server refuses a short password, whoever sends it.
  expect((await call(`/v1/projects/${project}/members`, {method: 'POST', token: docs.token, body: {name, email: `x${guest.email}`, password: 'short', role: 'viewer'}})).status).toBe(400)

  // Making someone admin asks first; saying no changes nothing.
  const choice = page.getByRole('combobox', {name: `Role of ${name}`})
  const choose = async (title) => { await choice.click(); await page.getByRole('option', {name: title}).click() }
  await choose('Admin')
  await page.getByRole('alertdialog').getByRole('button', {name: 'Cancel'}).click()
  await expect(choice).toContainText('Viewer')
  await choose('Editor')
  await expect(page.getByText(`${name} is now an editor`)).toBeVisible()
  await expect(choice).toContainText('Editor')
  expect((await member()).role).toBe('editor')

  // An editor may sign in here, but sees none of it.
  const other = await page.context().browser().newContext({ignoreHTTPSErrors: true})
  // Which Studio is first in the list differs by machine, and it need not run.
  await other.route((url) => url.origin !== new URL(api).origin, (route) => route.fulfill({contentType: 'text/html', body: '<h1>A Studio</h1>'}))
  const theirs = await other.newPage()
  // Also in a tab that was at the sign-in page just before.
  await theirs.goto(`${api}/admin`)
  await expect(theirs.getByRole('button', {name: 'Sign in'})).toBeVisible()
  await theirs.goto(link)
  // The link says whom it is for, and is not used up by looking.
  await expect(heading(theirs, 'Choose a password')).toBeVisible()
  await theirs.reload()
  await expect(theirs.getByLabel('Email')).toHaveValue(guest.email)
  guest.password = `first ${randomUUID()}`
  await theirs.getByLabel('Password').fill('too short')
  await theirs.getByRole('button', {name: 'Save and continue'}).click()
  await expect(theirs.getByRole('alert')).toHaveText('Use at least 12 characters.')
  await theirs.getByLabel('Password').fill(guest.password)
  await theirs.getByRole('button', {name: 'Save and continue'}).click()
  // An editor came for the Studio, not for a page that is closed to them.
  await expect(theirs.getByText('A Studio')).toBeVisible()
  const studios = (await call(`/v1/projects/${project}/cors`, {token: docs.token})).json.filter((one) => one.allowCredentials)
  expect(studios.map((one) => one.origin)).toContain(new URL(theirs.url()).origin)
  await theirs.goto(`${api}/admin`)
  await expect(heading(theirs, /^Hello /)).toBeVisible()
  await expect(theirs.getByRole('link', {name: 'Open Studio'})).toBeVisible()
  await expect(theirs.getByRole('button', {name: 'Change password'})).toBeVisible()
  await expect(theirs.getByRole('navigation')).toHaveCount(0)
  await expect(theirs.getByRole('table')).toHaveCount(0)
  // Their own password can be changed, with the present one only.
  await theirs.getByRole('button', {name: 'Change password'}).click()
  await theirs.getByLabel('Current password').fill('something else')
  await theirs.getByLabel('New password').fill('too short')
  await theirs.getByRole('button', {name: 'Save password'}).click()
  await expect(theirs.getByRole('alert')).toHaveText('Use at least 12 characters.')
  await theirs.getByLabel('New password').fill(`new ${randomUUID()}`)
  await theirs.getByRole('button', {name: 'Save password'}).click()
  await expect(theirs.getByRole('alert')).toHaveText('Current password is incorrect.')
  await theirs.getByLabel('Current password').fill(guest.password)
  await theirs.getByRole('button', {name: 'Save password'}).click()
  await expect(theirs.getByText('Password changed')).toBeVisible()
  await other.close()

  await more(page, name, 'Remove…')
  await page.getByRole('alertdialog').getByRole('button', {name: 'Remove'}).click()
  await expect(page.getByText(`${name} removed`)).toBeVisible()
  await expect(row(page, name)).toHaveCount(0)
  expect(await member()).toBeUndefined()
  // The keyboard's place is not lost with the row.
  await expect(heading(page, 'People')).toBeFocused()
  expect(troubles).toEqual([])

  await page.locator('[data-slot=sidebar-footer] button').click()
  // It says so when the server did not hear of it, and the way out stays open.
  await page.route('**/auth/logout', (route) => route.abort(), {times: 1})
  await page.getByRole('menuitem', {name: 'Sign out'}).click()
  await expect(heading(page, 'Sign-out failed')).toBeVisible()
  await page.getByRole('button', {name: 'Try again'}).click()
  await expect(heading(page, 'Signed out')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Password')).toBeVisible()
})

test('dashboard: a key is shown once, works, and stops when removed', async ({page, docs}) => {
  const label = `Test ${randomUUID().slice(0, 8)}`
  await enter(page, await administrator(), '/admin#/tokens')
  // The place asked for survives signing in.
  await expect(heading(page, 'API tokens')).toBeVisible()
  // The list cannot be fetched after the key is made: the key still shows.
  let broken = false
  await page.route('**/tokens', (route) => (broken && route.request().method() === 'GET' ? route.abort() : route.continue()))
  await page.getByRole('button', {name: 'Create token'}).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(label)
  broken = true
  // Nothing closes the form while the key is being made, or it would be lost.
  await page.route('**/tokens', async (route) => {
    if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 1000))
    await route.fallback()
  })
  await dialog.getByRole('button', {name: 'Create token'}).click()
  await expect(dialog.getByRole('button', {name: 'Working…'})).toBeVisible()
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', {name: 'Cancel'}).click({force: true})
  const token = await dialog.getByRole('textbox', {name: 'Token'}).inputValue()
  expect(token).toMatch(/^clt_/)
  await dialog.getByRole('button', {name: 'Done'}).click()
  await expect(page.getByRole('alert').filter({hasText: 'could not be reached'})).toBeVisible()
  broken = false
  await page.getByRole('button', {name: 'Try again'}).click()
  await expect(row(page, label)).toContainText('Can read all documents, including drafts')

  // A key to read reads drafts, and neither writes nor manages.
  const id = await docs.draft({title: label})
  expect((await call(`/${V}/data/doc/${dataset}/drafts.${id}`, {token})).json.documents[0].title).toBe(label)
  expect((await call(`/${V}/data/mutate/${dataset}`, {method: 'POST', token, body: {mutations: [{delete: {id: `drafts.${id}`}}]}})).status).toBe(403)
  expect(await role(token)).toBe(403)

  await expect(page.getByText(token)).toHaveCount(0)
  await page.reload()
  await expect(row(page, label)).toBeVisible()
  expect(await page.content()).not.toContain(token)

  await more(page, label, 'Revoke…')
  await page.getByRole('alertdialog').getByRole('button', {name: 'Revoke'}).click()
  await expect(page.getByText(`${label} revoked`)).toBeVisible()
  expect((await call(`/${V}/data/doc/${dataset}/drafts.${id}`, {token})).status).toBe(401)
})

test('dashboard: a webhook is made, sends, says why it failed, and is removed', async ({page, docs}) => {
  // The receiver runs on this computer, where a deployed server cannot reach it.
  const got = []
  let status = 404
  const receiver = createServer((request, response) => {
    let body = ''
    request.on('data', (part) => (body += part)).on('end', () => { got.push({headers: request.headers, body}); response.writeHead(status).end(`said ${status}`) })
  })
  await new Promise((done) => receiver.listen(0, '127.0.0.1', done))
  try {
    const name = `Test ${randomUUID().slice(0, 8)}`
    const type = `test${randomUUID().slice(0, 8)}`
    const address = deployed ? 'https://nowhere.invalid/hook' : `http://127.0.0.1:${receiver.address().port}/hook`
    await enter(page, await administrator(), '/admin#/webhooks')
    await page.getByRole('button', {name: 'Create webhook'}).click()
    const dialog = page.getByRole('dialog')
    const add = dialog.getByRole('button', {name: 'Create webhook'})
    await dialog.getByLabel('URL').fill('not an address')
    await add.click()
    await expect(dialog.getByRole('alert')).toContainText('Enter a full URL')
    await dialog.getByLabel('URL').fill(address)
    await dialog.getByText('More settings').click()
    await dialog.getByLabel('Filter').fill('_type ==')
    await dialog.getByText('More settings').click()
    await add.click()
    // What only the server can know is said at the field too.
    await expect(dialog.getByRole('alert')).toContainText('The filter or projection is not right')
    await expect(dialog.getByLabel('Filter')).toBeFocused()
    await dialog.getByLabel('Filter').fill(`_type == "${type}"`)
    await dialog.getByLabel('Name', {exact: true}).fill(name)
    await dialog.getByLabel('Projection').fill('{_id, title}')
    await dialog.getByLabel('HTTP headers').fill('X-One: 1\nno header')
    await add.click()
    await expect(dialog.getByRole('alert')).toContainText('got no header')
    await dialog.getByLabel('HTTP headers').fill('X-One: 1\nX-Two: a: b')
    await add.click()
    const secret = await dialog.getByRole('textbox', {name: 'Signing secret'}).inputValue()
    expect(secret).toMatch(/^[A-Za-z0-9]{43}$/)
    await dialog.getByRole('button', {name: 'Done'}).click()
    await expect(row(page, name)).toContainText('No deliveries yet')
    const hook = (await call(hooks, {token: docs.token})).json.find((one) => one.name === name)
    expect(hook).toMatchObject({dataset, url: address, httpMethod: 'POST', headers: {'X-One': '1', 'X-Two': 'a: b'}, rule: {on: ['create', 'update', 'delete'], filter: `_type == "${type}"`, projection: '{_id, title}'}, isDisabled: false, hasSecret: true})

    // It fails: the page says so by itself, and what was answered.
    const id = `${type}-one`
    docs.track(id)
    await page.getByRole('main').getByRole('link', {name}).click()
    await expect(heading(page, name)).toBeFocused()
    await expect(page.getByText('No deliveries', {exact: true})).toBeVisible()
    await docs.send([{create: {_id: id, _type: type, title: 'First'}}])
    await expect(row(page, id)).toContainText(deployed ? /Failed/ : 'Failed: 404, no route at this URL')
    // It opens by the keyboard as well, and stays open while the list is fetched again.
    await page.getByRole('button', {name: 'Details of First'}).press('Enter')
    const details = page.locator('[data-slot=detail]')
    await expect(details).toContainText('"title": "First"')
    if (!deployed) await expect(details).toContainText('said 404')
    await page.waitForTimeout(6_000)
    await expect(details).toBeVisible()
    await row(page, 'First').first().click()
    await expect(details).toHaveCount(0)
    await page.getByRole('link', {name: 'Overview'}).click()
    await page.getByRole('link', {name: `Deliveries of ${name}`}).click()
    await expect(heading(page, name)).toBeVisible()

    if (!deployed) {
      status = 200
      await docs.send([{patch: {id, set: {title: 'Second'}}}])
      await expect(row(page, 'Second')).toContainText('Delivered')
      expect(JSON.parse(got.at(-1).body)).toEqual({_id: id, title: 'Second'})
      expect(got.at(-1).headers['x-two']).toBe('a: b')
      expect(await isValidSignature(got.at(-1).body, got.at(-1).headers['sanity-webhook-signature'], secret)).toBe(true)
    }

    // A change keeps the rest, the secret too.
    await more(page, name, 'Edit…')
    await expect(dialog.getByLabel('Filter')).toHaveValue(`_type == "${type}"`)
    await dialog.getByText('Create', {exact: true}).click()
    await dialog.getByRole('button', {name: 'Save'}).click()
    await expect(page.getByText(`${name} saved`)).toBeVisible()
    const after = (await call(`${hooks}/${hook.id}`, {token: docs.token})).json
    expect(after).toEqual({...hook, rule: {...hook.rule, on: ['update', 'delete']}, updatedAt: after.updatedAt})
    await more(page, name, 'Disable…')
    await page.getByRole('alertdialog').getByRole('button', {name: 'Disable'}).click()
    await expect(page.getByText('This webhook is disabled and sends nothing.')).toBeVisible()
    await more(page, name, 'Delete…')
    await page.getByRole('alertdialog').getByRole('button', {name: 'Delete'}).click()
    await expect(heading(page, 'Webhooks')).toBeVisible()
    await expect(row(page, name)).toHaveCount(0)
    expect((await call(`${hooks}/${hook.id}`, {token: docs.token})).status).toBe(404)
  } finally {
    receiver.close()
  }
})

test('dashboard: a dataset asks before it is public or gone, an origin before it may send credentials', async ({page, docs}) => {
  const name = `test-${randomUUID().slice(0, 8)}`
  const at = () => call('/v1/datasets', {token: docs.token}).then(({json}) => json.find((one) => one.name === name))
  await enter(page, await administrator(), '/admin#/people')
  await page.getByRole('link', {name: 'Datasets'}).click()
  try {
    await page.getByRole('button', {name: 'Create dataset'}).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByRole('button', {name: 'Create dataset'}).click()
    await expect(row(page, name)).toContainText('00')
    expect((await at()).aclMode).toBe('private')
    await page.getByRole('button', {name: 'Export', exact: true}).click()
    await dialog.getByRole('combobox', {name: 'Dataset to export'}).click()
    await page.getByRole('option', {name, exact: true}).click()
    await expect(dialog).toContainText(`npx cloudlake export ${name} ${name}.tar.gz -c ${project}`)
    await expect(dialog).toContainText(`datasets import ${name}.tar.gz --dataset migration`)
    const sample = {_id: 'drafts.example', _type: 'post', title: 'Export sample'}
    expect((await call(`/${V}/data/mutate/${name}`, {method: 'POST', token: docs.token, body: {mutations: [{create: sample}]}})).status).toBe(200)
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', {name: 'Download NDJSON'}).click()])
    expect(download.suggestedFilename()).toBe(`${project}-${name}.ndjson`)
    expect(JSON.parse(await readFile(await download.path(), 'utf8'))).toMatchObject(sample)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    // A question goes away with its page.
    await more(page, name, 'Delete…')
    await page.goBack()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await page.goForward()
    await expect(heading(page, 'Datasets')).toBeVisible()
    await page.getByRole('combobox', {name: `Visibility of ${name}`}).click()
    await page.getByRole('option', {name: 'Public'}).click()
    expect((await at()).aclMode).toBe('private')
    await page.getByRole('alertdialog').getByRole('button', {name: 'Make public'}).click()
    await expect(page.getByText(`${name} is now public`)).toBeVisible()
    expect((await at()).aclMode).toBe('public')
    await more(page, name, 'Delete…')
    const question = page.getByRole('alertdialog')
    await expect(question.getByRole('button', {name: 'Delete'})).toBeDisabled()
    await question.getByRole('textbox').fill(name)
    await question.getByRole('button', {name: 'Delete'}).click()
    await expect(page.getByText(`${name} deleted`)).toBeVisible()
    expect(await at()).toBeUndefined()
  } finally {
    await call(`/v1/datasets/${name}`, {method: 'DELETE', token: docs.token})
  }

  await page.getByRole('link', {name: 'CORS origins'}).click()
  const allowed = () => call(`/v1/projects/${project}/cors`, {token: docs.token}).then(({json}) => json.find((one) => one.origin === `https://${name}.example.com`)?.allowCredentials)
  await page.getByRole('button', {name: 'Add origin'}).click()
  await page.getByRole('textbox', {name: 'Origin'}).fill(`${name}.example.com/some/page`)
  await page.getByRole('dialog').getByRole('button', {name: 'Add origin'}).click()
  await expect(row(page, name)).toContainText('Not allowed')
  await expect(row(page, name).getByRole('link')).toHaveAttribute('href', `https://${name}.example.com`)
  expect(await allowed()).toBe(false)
  await more(page, `${name}.example.com`, 'Allow credentials…')
  await page.getByRole('alertdialog').getByRole('button', {name: 'Allow credentials'}).click()
  await expect(row(page, name).getByRole('cell', {name: 'Allowed', exact: true})).toBeVisible()
  expect(await allowed()).toBe(true)
  await more(page, `${name}.example.com`, 'Remove…')
  await page.getByRole('alertdialog').getByRole('button', {name: 'Remove'}).click()
  // While the question is open, the page behind it does not count as visible.
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(row(page, name)).toHaveCount(0)
  expect(await allowed()).toBeUndefined()
})

test('the plugin opens Manage project in the dashboard with the same session', async ({person}) => {
  const page = await person('eva', '/structure')
  await page.getByTestId('studio-navbar').getByRole('button', {name: /Content/}).first().click()
  await expect(page.getByRole('link', {name: /Manage project/}).first()).toHaveAttribute('href', /^https:\/\/(?:www\.)?sanity\.io\/manage\/project\//)
  await page.context().route(/^https:\/\/(?:www\.)?sanity\.io\//, (route) => route.abort())
  const [admin] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', {name: /Manage project/}).first().click()])
  await expect(admin).toHaveURL((url) => [api, own].includes(url.origin))
  // Eva is an editor: the dashboard knows her without asking, and leads her to the Studio.
  await expect(heading(admin, /^Hello Eva/)).toBeVisible()
  await expect(admin.getByText('Only admins can use the dashboard')).toBeVisible()
  // Signing out there ends the Studio too; until then, a new Studio takes one click.
  const another = await page.context().newPage()
  await another.goto('/structure')
  await another.evaluate(() => localStorage.clear())
  await another.reload()
  await another.getByRole('link', {name: 'Email and password'}).click()
  await expect(another.getByRole('heading', {name: /^Continue as Eva/})).toBeVisible()
  await another.getByRole('button', {name: 'Continue'}).click()
  await expect(another.getByTestId('studio-navbar')).toBeVisible()
  await admin.getByRole('button', {name: 'Sign out'}).click()
  await expect(heading(admin, 'Signed out')).toBeVisible()
  await admin.getByRole('button', {name: 'Sign in again'}).click()
  await expect(admin.getByLabel('Password')).toBeVisible()
  await another.reload()
  await expect(another.getByTestId('studio-navbar')).toHaveCount(0)
})

test('the sign-in page says what to do about a forgotten password', async ({page}) => {
  await page.goto(`${api}/admin`)
  await expect(page.getByText('npx cloudlake people reset')).toBeHidden()
  await page.getByText('Forgot your password?').click()
  await expect(page.getByText('npx cloudlake people reset')).toBeVisible()
})

test('the dashboard waits while Cloudflare does not know a new address everywhere', async ({page}) => {
  await enter(page, await administrator())
  await expect(page.getByRole('heading', {level: 1, name: 'cloudlake-demo'})).toBeVisible()
  let strange = 0
  await page.route(/\/v1\//, (route) => (strange++ < 2 ? route.fulfill({status: 404, contentType: 'text/html', body: '<h1>There is nothing here yet</h1>'}) : route.fallback()))
  await page.reload()
  await expect(page.getByRole('heading', {level: 1, name: 'cloudlake-demo'})).toBeVisible()
  expect(strange).toBeGreaterThan(2)
  // What the server itself does not have is said at once.
  await page.unroute(/\/v1\//)
  await page.route(/\/v1\//, (route) => route.fulfill({status: 404, contentType: 'application/json', body: '{"message": "No such project"}'}))
  await page.reload()
  await expect(page.getByText('No such project')).toBeVisible({timeout: 1400})
})

test('the plugin takes a blocked Studio to the dashboard for approval', async ({page, docs}) => {
  test.skip(deployed, 'needs a second address for the Studio')
  const origin = 'https://new-studio.localhost:8443'
  const cors = `/v1/projects/${project}/cors`
  const listed = async () => (await call(cors, {token: docs.token})).json.find((one) => one.origin === origin)
  const forget = async () => { const one = await listed(); if (one) await call(`${cors}/${one.id}`, {method: 'DELETE', token: docs.token}) }
  await forget()
  try {
    await page.goto(origin)
    await expect(page.getByText('Connect this Studio to your project')).toBeVisible()
    await expect(page.getByRole('link', {name: 'Add CORS origin'})).toHaveAttribute('href', /^https:\/\/(?:www\.)?sanity\.io\/manage/)
    await page.context().route(/^https:\/\/(?:www\.)?sanity\.io\//, (route) => route.abort())
    const [admin] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', {name: 'Add CORS origin'}).click()])
    const {email, password} = await administrator()
    await admin.getByLabel('Email').fill(email)
    await admin.getByLabel('Password').fill(password)
    await admin.getByRole('button', {name: 'Sign in'}).click()
    // Filled in, but nothing is added by the link alone.
    const dialog = admin.getByRole('dialog')
    await expect(dialog.getByRole('textbox', {name: 'Origin'})).toHaveValue(origin)
    await expect(dialog.getByRole('checkbox')).toBeChecked()
    expect(await listed()).toBeUndefined()
    // The other way: the page shows who was turned away.
    await admin.keyboard.press('Escape')
    await admin.getByRole('button', {name: 'Add new-studio.localhost:8443'}).click()
    await expect(dialog.getByRole('textbox', {name: 'Origin'})).toHaveValue(origin)
    await dialog.getByText('Allow credentials').click()
    await dialog.getByRole('button', {name: 'Add origin'}).click()
    await expect(row(admin, 'new-studio').getByRole('cell', {name: 'Allowed', exact: true})).toBeVisible()
    await expect(admin.getByRole('button', {name: 'Add new-studio.localhost:8443'})).toHaveCount(0)
    expect((await listed()).allowCredentials).toBe(true)
    await page.reload()
    await expect(page.getByRole('link', {name: 'Email and password'})).toBeVisible()
  } finally {
    await forget()
  }
})

test('dashboard: the log shows requests as they come, holds still while somebody reads, and can be narrowed down', async ({page, docs}) => {
  const word = `Test ${randomUUID().slice(0, 8)}`
  const ask = (text, headers) => call(`/${V}/data/query/${dataset}?query=${encodeURIComponent(text)}&$word=${encodeURIComponent(JSON.stringify(word))}`, {headers})
  const troubles = []
  page.on('pageerror', (error) => troubles.push(error.message))
  await ask(`*[title == $word]{"first": "${word} 1"}`)
  await enter(page, await administrator(), '/admin#/log')
  await page.getByRole('searchbox').fill(word)
  const line = (n) => page.locator('[data-slot=line]').filter({hasText: `${word} ${n}`})
  const details = page.locator('[data-slot=detail]')
  await expect(line(1)).toBeVisible({timeout: 20_000})
  // One that comes later is there without doing anything.
  await ask(`"${word} 2"`)
  await expect(line(2)).toBeVisible({timeout: 20_000})
  const lines = page.getByRole('table', {name: 'Log'}).locator('[data-slot=line]')
  await expect(lines).toHaveCount(2)
  await expect(lines.first()).toContainText(`${word} 2`)

  // While a line is open, new ones wait.
  await line(1).click()
  await expect(details).toContainText(`"word": "${word}"`)
  const origin = `https://test-${randomUUID().slice(0, 8)}.example.com`
  await ask(`"${word} 3"`, {origin})
  await page.getByRole('button', {name: 'Show 1 new'}).click({timeout: 20_000})
  await expect(line(3)).toContainText('Blocked')
  await expect(lines).toHaveCount(3)

  await page.getByRole('combobox', {name: 'Status'}).click()
  await page.getByRole('option', {name: 'Failed'}).click()
  await expect(lines).toHaveCount(1)
  // And back again.
  await page.getByRole('combobox', {name: 'Status'}).click()
  await page.getByRole('option', {name: 'All statuses'}).click()
  await expect(lines).toHaveCount(3)
  await page.getByRole('combobox', {name: 'Origin'}).click()
  await page.getByRole('option', {name: origin.replace('https://', '')}).click()
  await expect(lines).toHaveCount(1)
  await page.getByRole('combobox', {name: 'Origin'}).click()
  await page.getByRole('option', {name: 'All origins'}).click()
  await page.getByRole('combobox', {name: 'Status'}).click()
  await page.getByRole('option', {name: 'Failed'}).click()
  await expect(lines).toHaveCount(1)
  await line(3).click()
  await expect(details).toContainText(`${origin} is not an allowed CORS origin`)
  // The address is filled in already.
  await details.getByRole('button', {name: 'Add origin'}).click()
  await expect(page.getByRole('dialog').getByRole('textbox', {name: 'Origin'})).toHaveValue(origin)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await line(3).click()

  // Nothing comes while it is paused; afterwards nothing is missing.
  await page.getByRole('button', {name: 'Pause'}).click()
  await page.waitForTimeout(2_500)
  await ask(`"${word} 4`)
  await page.waitForTimeout(6_000)
  await expect(lines).toHaveCount(1)
  await page.getByRole('button', {name: 'Resume'}).click()
  await expect(line(4)).toContainText('400', {timeout: 20_000})
  // Only what is not in the log is not found.
  await page.getByRole('searchbox').fill(`${word} nothing`)
  await expect(page.getByText('No matches in the last 7 days').or(page.getByText('Nothing since')).first()).toBeVisible()

  // An older search that ends late changes nothing in the present one.
  await page.getByRole('searchbox').fill('')
  await page.getByRole('combobox', {name: 'Status'}).click()
  await page.getByRole('option', {name: 'All statuses'}).click()
  const older = page.getByRole('button', {name: 'Show older'})
  await expect(older).toBeVisible()
  let letGo
  await page.route('**/log?*before=*', async (route) => { await new Promise((done) => (letGo = done)); await route.abort() }, {times: 1})
  await older.click()
  await expect(page.getByRole('button', {name: 'Loading…'})).toBeVisible()
  await page.getByRole('searchbox').fill(word)
  await expect(lines).toHaveCount(4)
  letGo()
  await page.waitForTimeout(500)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByRole('searchbox').fill('')
  await expect.poll(() => lines.count()).toBeGreaterThan(4)
  // Why it did not work is said beside the button, and stays.
  await page.route('**/log?*before=*', (route) => route.abort(), {times: 1})
  await older.click()
  await page.waitForTimeout(3_000)
  await expect(page.getByRole('alert')).toContainText('could not be reached')
  await older.click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(troubles).toEqual([])
})

test('dashboard: a menu stays open when a dialog was closed just before', async ({page}) => {
  await enter(page, await administrator(), '/admin#/tokens')
  await expect(heading(page, 'API tokens')).toBeVisible()
  await page.getByRole('link', {name: 'CORS origins'}).click()
  await page.getByRole('button', {name: 'Add origin'}).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', {name: /^More for /}).first().click()
  await page.waitForTimeout(500)
  await expect(page.getByRole('menuitem', {name: 'Remove…'})).toBeVisible()
})

test('dashboard: the menu of the project has its ID, and other Cloudlakes to go to', async ({page}) => {
  const {email, password} = await administrator()
  await enter(page, {email, password}, '/admin#/people')
  await expect(heading(page, 'People')).toBeVisible()
  const opener = page.getByRole('button', {name: `Project ${project}`})
  const items = page.getByRole('menuitem')
  await opener.click()
  await expect(items).toHaveText(['Copy project ID', 'Copy API URL'])
  await page.keyboard.press('Escape')
  const before = await page.locator('[data-slot="sidebar-header"]').boundingBox()
  sql(`INSERT INTO others VALUES ('${email}', 'Acme with a name that is far too long for any menu to show', 'https://acme.example.com')`)
  try {
    await page.reload()
    await opener.click()
    // The menu does not move what is below it.
    expect(await page.locator('[data-slot="sidebar-header"]').boundingBox()).toEqual(before)
    await expect(items).toHaveCount(4)
    const other = items.nth(1)
    await expect(items.first()).toHaveAttribute('aria-current', 'true')
    await expect(other).toHaveAttribute('href', 'https://acme.example.com/admin#/people')
    const [box, menu] = [await other.boundingBox(), await page.getByRole('menu').boundingBox()]
    expect(box.x + box.width).toBeLessThanOrEqual(menu.x + menu.width)
    await page.route('https://acme.example.com/**', (route) => route.fulfill({contentType: 'text/html', body: 'The other one'}))
    // The one that is open stays as it is.
    await page.evaluate(() => { location.hash = '#/log?kind=change' })
    await expect(heading(page, 'Log')).toBeVisible()
    await page.keyboard.press('Escape')
    await opener.click()
    await items.first().click()
    await expect(items).toHaveCount(0)
    expect(new URL(page.url()).hash).toBe('#/log?kind=change')
    await page.evaluate(() => { location.hash = '#/people' })
    await expect(heading(page, 'People')).toBeVisible()
    await opener.press('Enter')
    await expect(items.first()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(other).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('The other one')).toBeVisible()
  } finally {
    sql(`DELETE FROM others WHERE email = '${email}'`)
  }
})

test('dashboard fits a small phone', async ({page}) => {
  await page.setViewportSize({width: 320, height: 640})
  await enter(page, await administrator())
  for (const place of ['People', 'CORS origins', 'Webhooks', 'API tokens', 'Datasets', 'Log', 'Overview']) {
    await page.getByRole('button', {name: 'Menu', exact: true}).click()
    await page.getByRole('link', {name: place}).click()
    if (place !== 'Overview') await expect(heading(page, place)).toBeVisible()
    await expect(page.locator('[aria-busy]')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // A text that ends in … is measured by the box that cuts it, and code by the box it scrolls in.
    const outside = await page.evaluate(() => [...document.querySelectorAll('main *')].filter((node) => !node.parentElement.closest('.truncate, pre') && node.getBoundingClientRect().right > innerWidth + 1).map((node) => node.outerHTML.slice(0, 80)))
    expect(outside, place).toEqual([])
  }
})

test('the example website searches from the browser once it is a CORS origin', async ({page, docs}) => {
  test.skip(!site, 'no example website is deployed (SITE_URL)')
  const word = `lake${randomUUID().slice(0, 8)}`
  const id = await docs.draft({title: `The ${word}`, slug: {_type: 'slug', current: `test-${word}`}, publishedAt: new Date().toISOString()})
  await call(`/${V}/data/actions/${dataset}`, {method: 'POST', token: docs.token, body: {actions: [{actionType: 'sanity.action.document.publish', draftId: `drafts.${id}`, publishedId: id}]}})
  const {origin} = new URL(site)
  const cors = `/v1/projects/${project}/cors`
  const listed = async () => (await call(cors, {token: docs.token})).json.find((one) => one.origin === origin)
  const before = await listed()
  if (before) await call(`${cors}/${before.id}`, {method: 'DELETE', token: docs.token})
  try {
    await page.goto(`${site}/search?q=${word}`)
    // It says what is missing, and leads to the form where that is added.
    const open = page.getByRole('link', {name: 'Open CORS origins'})
    await expect(open).toHaveAttribute('href', `${api}/admin#/cors?add=${encodeURIComponent(origin)}`)
    await enter(page, await administrator(), `/admin#/cors?add=${encodeURIComponent(origin)}`)
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('textbox', {name: 'Origin'})).toHaveValue(origin)
    await dialog.getByRole('button', {name: 'Add origin'}).click()
    await expect(dialog).toHaveCount(0)
    expect((await listed()).allowCredentials).toBe(false)
    await page.goto(`${site}/search`)
    await page.getByLabel('Search in notes').fill(word)
    await page.getByRole('link', {name: `The ${word}`}).click()
    await expect(page.locator('h1')).toHaveText(`The ${word}`)
  } finally {
    const now = await listed()
    if (now) await call(`${cors}/${now.id}`, {method: 'DELETE', token: docs.token})
    if (before) await call(cors, {method: 'POST', token: docs.token, body: {origin, allowCredentials: before.allowCredentials}})
  }
})

test('sign-in explains itself when the address to return to is wrong', async ({page}) => {
  for (const [origin, text] of [['', 'parameter is missing or not a URL'], ['https://elsewhere.example', 'is not a CORS origin with credentials allowed']]) {
    await page.goto(`${api}/v1/auth/login?type=dual&projectId=${project}&origin=${encodeURIComponent(origin)}`)
    await expect(page.getByRole('heading', {name: 'Sign-in blocked'})).toBeVisible()
    await expect(page.getByText(text)).toBeVisible()
  }
})

test('the example website shows a published change within 10 seconds, and never a draft', async ({page, docs}) => {
  test.skip(!site, 'no example website is deployed (SITE_URL)')
  const id = await docs.draft({title: 'Not yet'})
  const slug = `test-${id}`
  const picture = await docs.upload('images', 'chart.png', png(60, 40, (x, y) => [x * 4, y * 6, Date.now() % 250]))
  const mainImage = {_type: 'image', asset: {_type: 'reference', _ref: picture._id}, alt: 'A test chart'}
  await docs.send([{patch: {id: `drafts.${id}`, set: {title: 'Secret draft', slug: {_type: 'slug', current: slug}, publishedAt: new Date().toISOString(), mainImage}}}])
  expect((await page.goto(`${site}/notes/${slug}`)).status()).toBe(404)

  const publish = async () => {
    const actions = [{actionType: 'sanity.action.document.publish', draftId: `drafts.${id}`, publishedId: id}]
    expect((await call(`/${V}/data/actions/${dataset}`, {method: 'POST', token: docs.token, body: {actions}})).status).toBe(200)
    return Date.now()
  }
  const shown = async (title, since) => {
    await expect.poll(async () => (await page.goto(`${site}/notes/${slug}`), page.locator('h1').textContent()), {intervals: [200], timeout: 10_000}).toBe(title)
    console.log(`"${title}" shown after ${Date.now() - since} ms`)
  }
  await shown('Secret draft', await publish())
  const image = page.getByRole('img', {name: 'A test chart'})
  await expect.poll(() => image.evaluate((node) => node.complete && node.naturalWidth)).toBeGreaterThan(0)

  // Changed again: the draft stays unseen until it is published.
  const {_rev, ...now} = await docs.raw(id)
  await docs.send([{createOrReplace: {...now, _id: `drafts.${id}`, title: 'Second title'}}])
  await page.waitForTimeout(2000)
  await page.goto(`${site}/notes/${slug}`)
  await expect(page.locator('h1')).toHaveText('Secret draft')
  await shown('Second title', await publish())

  expect((await page.goto(`${site}/notes/%`)).status()).toBe(404)
})
