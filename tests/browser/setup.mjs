import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {administrator, adminToken, call, deployed, project, root, until} from '../support/api.mjs'

/** The local example website needs a viewer's token of this local server to show drafts. */
async function previewToken(admin) {
  const file = join(root, 'examples/website/.dev.vars')
  const known = existsSync(file) && /^API_READ_TOKEN=(.+)$/m.exec(readFileSync(file, 'utf8'))?.[1]
  if (!known || (await call('/v1/users/me', {token: known})).status !== 200) {
    const made = await call(`/v1/projects/${project}/tokens`, {method: 'POST', token: admin, body: {label: 'Example website, preview', roleName: 'viewer'}})
    if (!made.json?.key) throw new Error(`token: ${made.status}`)
    writeFileSync(file, `API_READ_TOKEN=${made.json.key}\n`, {mode: 0o600})
  }
  await until(async () => (await fetch('https://example.localhost:8443/preview/enable', {redirect: 'manual'})).status === 401, 30_000)
}

// Two people: the administrator, and an editor made for this run.
export default async function setup() {
  const ada = await administrator()
  const token = await adminToken()
  if (!deployed) await previewToken(token)
  // A run that was cut off left its editor behind, and two of them cannot be told apart.
  const members = `/v1/projects/${project}/members`
  for (const {id, email} of (await call(members, {token})).json) if (/^eva-\d+@example\.com$/.test(email)) await call(`${members}/${id}`, {method: 'DELETE', token})
  const eva = {name: 'Eva Editor', email: `eva-${Date.now()}@example.com`, password: `test ${crypto.randomUUID()}`, role: 'editor'}
  const made = await call(members, {method: 'POST', token, body: eva})
  if (made.status !== 201) throw new Error(`editor: ${made.status} ${made.text}`)
  const file = join(root, '.cloudlake/studio-people.json')
  writeFileSync(file, JSON.stringify({ada, eva}), {mode: 0o600})
  return async () => {
    await call(`${members}/${made.json.id}`, {method: 'DELETE', token})
  }
}
