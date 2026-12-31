// First-time setup: creates the administrator, the project and its first
// dataset. It works once, and only with the setup code, a Worker secret.
import {type Env, PRODUCT} from '../env'
import {boom} from '../errors'
import {forgetDirectory} from '../directory'
import {hashPassword, sameSecret, shortId} from './crypto'
import {sameOrigin} from './login'
import {mark, page, setupPage} from './pages'

const MIN_CODE = 16
export const MIN_PASSWORD = 12

export async function setup(env: Env, request: Request, url: URL): Promise<Response> {
  const wantsJson = request.headers.get('content-type')?.startsWith('application/json') ?? false
  const refuse = (status: number, message: string, values?: Record<string, string>) => {
    if (wantsJson) throw boom(status, message)
    return values ? setupPage(values, message, status) : page('Set up', `${mark(PRODUCT)}<h1>${message}</h1>`, {status})
  }
  if (await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first()) {
    return refuse(409, 'This server is already set up.')
  }
  if (!env.SETUP_CODE || env.SETUP_CODE.length < MIN_CODE) {
    return refuse(503, `Set the SETUP_CODE secret (${MIN_CODE} characters or more) first.`)
  }
  if (request.method === 'GET') return setupPage()
  if (request.method !== 'POST') throw boom(405, 'Method not allowed')
  sameOrigin({request, url})
  const values = (wantsJson ? await request.json() : Object.fromEntries(await request.formData())) as Record<string, string>
  const {code = '', name = '', email = '', password = '', studio = ''} = values
  if (!(await sameSecret(code, env.SETUP_CODE))) {
    // The code is long and random; the pause only keeps logs readable.
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    return refuse(403, 'The setup code is incorrect.', values)
  }
  if (!/^[^\s@]+@[^\s@]+$/.test(email.trim())) return refuse(400, 'Enter a valid email address.', values)
  if (!name.trim()) return refuse(400, 'Name is required.', values)
  // The command line leaves it out: it has the browser ask for one.
  if (!(wantsJson && values.password === undefined) && password.length < MIN_PASSWORD) {
    return refuse(400, `The password needs at least ${MIN_PASSWORD} characters.`, values)
  }
  let origins = ['http://localhost:3333']
  try {
    if (studio.trim()) origins = [...new Set([...origins, new URL(studio.trim()).origin])]
  } catch {
    return refuse(400, 'The Studio URL is not a valid URL.', values)
  }
  // Studio puts the project ID in front of `workers.dev`, so there it has to be
  // the Worker's own name, also when that was changed while deploying.
  const project = url.hostname.endsWith('.workers.dev') ? url.hostname.split('.')[0]! : env.PROJECT_ID
  const now = new Date().toISOString()
  const user = shortId('u')
  // What people call it; the command line asks for that.
  const title = String(values.title ?? '').trim().slice(0, 100) || project
  const {DB} = env
  // One transaction, and the first statement only inserts when nobody exists:
  // of two people setting up at once, one fails as a whole.
  try {
    await DB.batch([
      DB.prepare(
        `INSERT INTO users (id, email, name, password, created_at, updated_at)
         VALUES ((SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM users)), ?2, ?3, ?4, ?5, ?5)`,
      ).bind(user, email.trim(), name.trim(), password && (await hashPassword(password)), now),
      DB.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)').bind(project, title, now),
      DB.prepare("INSERT INTO members (project_id, user_id, role, created_at) VALUES (?, ?, 'administrator', ?)").bind(
        project, user, now,
      ),
      DB.prepare(
        "INSERT INTO datasets (project_id, name, acl_mode, object, created_at, created_by) VALUES (?, 'production', 'public', ?, ?, ?)",
      ).bind(project, shortId('ds-', 20), now, user),
      ...origins.map((origin) =>
        DB.prepare(
          'INSERT INTO cors_origins (project_id, origin, allow_credentials, created_at, updated_at) VALUES (?1, ?2, 1, ?3, ?3)',
        ).bind(project, origin, now),
      ),
    ])
  } catch (error) {
    if (await DB.prepare('SELECT 1 FROM users LIMIT 1').first()) return refuse(409, 'This server is already set up.')
    throw error
  }
  forgetDirectory()
  if (wantsJson) return Response.json({userId: user, projectId: project, dataset: 'production'}, {status: 201})
  return page(
    'Ready',
    `${mark(PRODUCT)}<h1>${PRODUCT} is ready</h1><p>Project ID: <code>${project}</code>. Dataset: <code>production</code>, public.</p><p>The same email and password sign you in to the Studio and the dashboard.</p>
<a class="button" href="/admin">Open the dashboard</a>`,
  )
}
