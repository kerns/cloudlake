// Projects, datasets, people, tokens and allowed addresses.
import {type Call, askDataset} from './call'
import {commentsOf} from './comments'
import {type Role, ROLES, isRole} from './env'
import {boom} from './errors'
import {
  type DatasetRow, type Identity, TOKEN_PREFIX, forgetDirectory, listDatasets, listOrigins, originAllowed,
} from './directory'
import {hashPassword, secret, sha256, shortId, verifyPassword} from './auth/crypto'
import {FORGET, browserOf, remember} from './auth/browser'
import {invitation} from './auth/login'
import {PRIVATE} from './auth/pages'
import {MIN_PASSWORD} from './auth/setup'

const json = Response.json
const roleView = (role: Role) => ({name: role, title: ROLES[role].title, description: ROLES[role].description})

async function body(call: Call): Promise<Record<string, any>> {
  try {
    const value = await call.request.json()
    if (value && typeof value === 'object') return value as Record<string, any>
  } catch {
    // Falls through.
  }
  throw boom(400, 'The request body is not a JSON object')
}

// --- The signed-in user

export async function authId(call: Call): Promise<Response> {
  const who = await call.who()
  if (!who) throw boom(401, 'Session not found', {errorCode: 'SIO-401-ANF'})
  return json({id: who.id, expiry: who.expiresAt && Math.floor(who.expiresAt / 1000)}, {headers: PRIVATE})
}

export async function me(call: Call): Promise<Response> {
  const who = await call.who()
  if (!who) throw boom(401, 'Session not found', {errorCode: 'SIO-401-ANF'})
  return json(
    {
      id: who.id,
      // The same in every project.
      sanityUserId: who.id,
      name: who.name,
      email: who.email ?? '',
      provider: who.kind === 'user' ? 'password' : 'sanity-token',
      profileImage: null,
      role: who.role ?? '',
      roles: who.role ? [roleView(who.role)] : [],
    },
    {headers: PRIVATE},
  )
}

/** Signs this browser out: the Studio and the dashboard, whichever of them asked. */
export async function logout(call: Call): Promise<Response> {
  // An expired session is signed out already.
  const who = await call.who().catch(() => undefined)
  const mine = who?.kind === 'user' ? who.hash : null
  const cookie = (await browserOf(call)) ?? null
  const ended = await call.env.DB.prepare(
    `SELECT hash, browser FROM sessions WHERE project_id = ?1 AND (hash = ?2 OR browser = ?3 OR browser = (SELECT browser FROM sessions WHERE hash = ?2))`,
  )
    .bind(call.project.id, mine, cookie)
    .all<{hash: string; browser: string | null}>()
  const hashes = ended.results.map((one) => one.hash)
  const browsers = [cookie, ...ended.results.map((one) => one.browser)].filter(Boolean)
  if (hashes.length || browsers.length) {
    await call.env.DB.batch([
      call.env.DB.prepare('DELETE FROM browsers WHERE hash IN (SELECT value FROM json_each(?))').bind(JSON.stringify(browsers)),
      call.env.DB.prepare('DELETE FROM sessions WHERE hash IN (SELECT value FROM json_each(?))').bind(JSON.stringify(hashes)),
    ])
    call.ctx.waitUntil(closeSockets(call, hashes))
    forgetDirectory()
  }
  return new Response(null, {status: 204, headers: {...PRIVATE, ...(cookie && {'set-cookie': FORGET})}})
}

/** Ends the live connections of credentials that no longer count. */
async function closeSockets(call: Call, hashes: (string | null)[], datasets?: DatasetRow[]) {
  for (const dataset of datasets ?? (await listDatasets(call.env, call.project.id, true))) {
    for (const hash of hashes) {
      await askDataset(call.env, dataset, '/close', {hash})
      await askDataset(call.env, commentsOf(dataset), '/close', {hash})
    }
  }
}

// --- The project

interface Member {
  id: string
  name: string
  email: string
  role: Role
  created_at: string
}

const members = async (call: Call): Promise<Member[]> =>
  (
    await call.env.DB.prepare(
      `SELECT u.id, u.name, u.email, m.role, m.created_at FROM members m JOIN users u ON u.id = m.user_id
       WHERE m.project_id = ? ORDER BY m.created_at, u.id`,
    )
      .bind(call.project.id)
      .all<Member>()
  ).results

const projectView = (call: Call, all: Member[], who: Identity | undefined) => ({
  id: call.project.id,
  displayName: call.project.name,
  studioHost: null,
  // Studio needs one before it shows comments. There is one per project here.
  organizationId: call.project.id,
  isBlocked: false,
  isDisabled: false,
  isDisabledByUser: false,
  activityFeedEnabled: false,
  metadata: {},
  features: [],
  pendingInvites: 0,
  createdAt: call.project.created_at,
  updatedAt: call.project.updated_at,
  members: all.map((member) => ({
    id: member.id,
    createdAt: member.created_at,
    updatedAt: member.created_at,
    isCurrentUser: member.id === who?.id,
    isRobot: false,
    role: member.role,
    roles: [roleView(member.role)],
  })),
})

export async function project(call: Call): Promise<Response> {
  const who = await call.need('viewer')
  return json(projectView(call, await members(call), who))
}

export async function projectList(call: Call): Promise<Response> {
  const who = await call.need('viewer')
  return json([projectView(call, await members(call), who)])
}

export async function updateProject(call: Call): Promise<Response> {
  const who = await call.need('administrator')
  const {displayName} = await body(call)
  if (typeof displayName !== 'string' || !displayName.trim()) throw boom(400, 'displayName is needed')
  const now = new Date().toISOString()
  await call.env.DB.prepare('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?')
    .bind(displayName.trim().slice(0, 100), now, call.project.id)
    .run()
  forgetDirectory()
  return json({...projectView(call, await members(call), who), displayName: displayName.trim().slice(0, 100)})
}

/** The other Cloudlakes this admin also manages, as the command line last saw them. */
export async function others(call: Call): Promise<Response> {
  const {email} = await call.need('administrator')
  const {results} = await call.env.DB.prepare('SELECT name, url FROM others WHERE email = ? ORDER BY name COLLATE NOCASE, url').bind(email ?? '').all()
  return json(results, {headers: PRIVATE})
}

export async function roles(call: Call): Promise<Response> {
  await call.need('viewer')
  return json(
    (Object.keys(ROLES) as Role[]).map((role) => ({
      projectId: call.project.id, ...roleView(role), isCustom: false, appliesToUsers: true, appliesToRobots: true,
    })),
  )
}

// --- Datasets

const datasetView = (row: DatasetRow) => ({
  name: row.name, aclMode: row.acl_mode, createdAt: row.created_at, createdByUserId: row.created_by,
  addonFor: row.addon_for, datasetProfile: row.addon_for ? 'comments' : 'content', features: [], tags: [],
})

export async function datasetList(call: Call): Promise<Response> {
  const who = await call.who()
  const rows = await listDatasets(call.env, call.project.id, true)
  const [profile, addonFor] = [call.query.get('datasetProfile'), call.query.get('addonFor')]
  const wanted = rows
    .filter((row) => who?.role || row.acl_mode === 'public')
    .map(datasetView)
    .filter((one) => (!profile || one.datasetProfile === profile) && (!addonFor || one.addonFor === addonFor))
  return json(wanted)
}

const DATASET_NAME = /^[a-z0-9][-_a-z0-9]{0,63}$/

export async function createDataset(call: Call): Promise<Response> {
  const who = await call.need('administrator')
  const name = call.params.name!
  if (!DATASET_NAME.test(name)) {
    throw boom(400, 'A dataset name has 1 to 64 lowercase letters, digits, dashes and underscores')
  }
  // An empty request makes a public dataset, as at Sanity; one that cannot be read makes none.
  const empty = !(await call.request.clone().text()).trim()
  const sent = empty ? {} : await body(call)
  const aclMode = sent.aclMode ?? 'public'
  if (aclMode !== 'public' && aclMode !== 'private') throw boom(400, 'aclMode is "public" or "private"')
  const added = await call.env.DB.prepare(
    `INSERT INTO datasets (project_id, name, acl_mode, object, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT DO NOTHING`,
  )
    .bind(call.project.id, name, aclMode, shortId('ds-', 20), new Date().toISOString(), who.id)
    .run()
  if (added.meta.changes === 0) throw boom(409, `Dataset "${name}" already exists`)
  forgetDirectory()
  return json({datasetName: name, aclMode})
}

/** Makes the dataset for the tasks of another one, when the first task is made. */
export async function setUpAddon(call: Call): Promise<Response> {
  const who = await call.need('editor')
  const dataset = await call.dataset()
  if (dataset.addon_for) throw boom(400, 'This dataset belongs to another one already')
  const existing = async () => (await listDatasets(call.env, call.project.id, true)).find((row) => row.addon_for === dataset.name)
  for (const suffix of ['comments', `comments-${shortId('', 6)}`]) {
    // Two people may ask at once: one row at most is added for a dataset.
    await call.env.DB.prepare(
      `INSERT INTO datasets (project_id, name, acl_mode, object, created_at, created_by, addon_for)
       SELECT ?1, ?2, 'private', ?3, ?4, ?5, ?6 WHERE NOT EXISTS (SELECT 1 FROM datasets WHERE project_id = ?1 AND addon_for = ?6)
       ON CONFLICT DO NOTHING`,
    )
      .bind(call.project.id, `${dataset.name.slice(0, 48)}-${suffix}`, shortId('ds-', 20), new Date().toISOString(), who.id, dataset.name)
      .run()
    const found = await existing()
    if (found) {
      forgetDirectory()
      return json({datasetName: found.name})
    }
  }
  throw boom(409, 'The dataset for tasks could not be made')
}

export async function updateDataset(call: Call): Promise<Response> {
  await call.need('administrator')
  const dataset = await call.dataset(call.params.name)
  const {aclMode} = await body(call)
  if (aclMode !== 'public' && aclMode !== 'private') throw boom(400, 'aclMode is "public" or "private"')
  if (dataset.addon_for && aclMode === 'public') throw boom(400, 'A dataset with tasks stays private')
  await call.env.DB.prepare('UPDATE datasets SET acl_mode = ? WHERE project_id = ? AND name = ?')
    .bind(aclMode, call.project.id, dataset.name)
    .run()
  forgetDirectory()
  if (aclMode === 'private') await closeSockets(call, [null], [dataset])
  return json({datasetName: dataset.name, aclMode})
}

export async function deleteDataset(call: Call): Promise<Response> {
  await call.need('administrator')
  const dataset = await call.dataset(call.params.name)
  // Its comments and tasks go with it.
  const gone = [dataset, ...(await listDatasets(call.env, call.project.id, true)).filter((row) => row.addon_for === dataset.name)]
  // Its content first: when that fails, the dataset is still there to delete again.
  for (const one of gone) {
    await askDataset(call.env, one, '/destroy', {})
    await askDataset(call.env, commentsOf(one), '/destroy', {})
    call.ctx.waitUntil(deleteAll(call.env.MEDIA, `${one.object}/`))
  }
  await call.env.DB.prepare('DELETE FROM datasets WHERE project_id = ?1 AND (name = ?2 OR addon_for = ?2)')
    .bind(call.project.id, dataset.name)
    .run()
  forgetDirectory()
  return json({deleted: true})
}

async function deleteAll(bucket: R2Bucket, prefix: string) {
  for (;;) {
    const {objects, truncated} = await bucket.list({prefix, limit: 1000})
    if (objects.length > 0) await bucket.delete(objects.map(({key}) => key))
    if (!truncated) return
  }
}

/** Who is in which role, and what that role may do, as Studio reads it. */
export async function groups(call: Call) {
  const all = await members(call)
  return (Object.keys(ROLES) as Role[]).map((role) => ({
    members: all.filter((member) => member.role === role).map(({id}) => id), grants: grantsOf(role),
  }))
}

const grantsOf = (role: Role) => [
  {filter: 'true', permissions: role === 'viewer' ? ['read', 'history'] : ['read', 'create', 'update', 'history', 'editHistory']},
]

export async function acl(call: Call): Promise<Response> {
  const dataset = await call.dataset(call.params.name)
  const who = await call.who()
  if (who?.role) return json(grantsOf(who.role))
  return json(dataset.acl_mode === 'public' ? [{filter: '_id in path("*")', permissions: ['read']}] : [])
}

// --- People

interface UserRow {
  id: string
  name: string
  email: string
}

export async function users(call: Call): Promise<Response> {
  await call.need('viewer')
  const ids = call.params.ids!.split(',').slice(0, 200)
  const rows = await call.env.DB.prepare(
    `SELECT u.id, u.name, u.email FROM users u
     WHERE u.id IN (SELECT value FROM json_each(?1)) AND EXISTS (SELECT 1 FROM members m WHERE m.user_id = u.id AND m.project_id = ?2)
     UNION ALL SELECT t.id, t.label, '' FROM tokens t WHERE t.project_id = ?2 AND t.id IN (SELECT value FROM json_each(?1))`,
  )
    .bind(JSON.stringify(ids), call.project.id)
    .all<UserRow>()
  const found = rows.results.map((row) => ({id: row.id, sanityUserId: row.id, displayName: row.name, email: row.email, imageUrl: null}))
  if (ids.length > 1) return json(found)
  if (!found[0]) throw boom(404, 'User not found')
  return json(found[0])
}

export async function memberList(call: Call): Promise<Response> {
  await call.need('administrator')
  return json((await members(call)).map(({id, name, email, role, created_at}) => ({id, name, email, role, createdAt: created_at})))
}

export async function addMember(call: Call): Promise<Response> {
  await call.need('administrator')
  const {name, email, password, role} = await body(call)
  if (typeof name !== 'string' || !name.trim()) throw boom(400, 'A name is needed')
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email.trim())) throw boom(400, 'An email address is needed')
  if (password !== undefined && (typeof password !== 'string' || password.length < MIN_PASSWORD)) {
    throw boom(400, `The password needs ${MIN_PASSWORD} characters or more`)
  }
  if (!isRole(role)) throw boom(400, `The role is one of ${Object.keys(ROLES).join(', ')}`)
  const {DB} = call.env
  if (await DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email.trim()).first()) {
    throw boom(409, 'Someone with this email address already exists')
  }
  const id = shortId('u')
  const now = new Date().toISOString()
  // Without a password they choose one themselves, with a link that works once.
  const link = password === undefined ? await invitation(call, id) : undefined
  await DB.batch([
    DB.prepare('INSERT INTO users (id, email, name, password, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)').bind(
      id, email.trim(), name.trim(), password === undefined ? '' : await hashPassword(password as string), now,
    ),
    DB.prepare('INSERT INTO members (project_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').bind(call.project.id, id, role, now),
    ...(link?.make ?? []),
  ])
  return json({id, name: name.trim(), email: email.trim(), role, createdAt: now, ...(link && {invitation: link.code})}, {status: 201})
}

const sessionsOf = async (call: Call, user: string) =>
  (
    await call.env.DB.prepare('SELECT hash FROM sessions WHERE user_id = ? AND project_id = ?')
      .bind(user, call.project.id)
      .all<{hash: string}>()
  ).results.map((row) => row.hash)

/** Refused when `change` would leave the project without an administrator. */
const KEEP_ONE = `(SELECT COUNT(*) FROM members WHERE project_id = ?1 AND role = 'administrator' AND user_id <> ?2) > 0`

export async function updateMember(call: Call): Promise<Response> {
  await call.need('administrator')
  const {role} = await body(call)
  if (!isRole(role)) throw boom(400, `The role is one of ${Object.keys(ROLES).join(', ')}`)
  const user = call.params.user!
  const done = await call.env.DB.prepare(
    `UPDATE members SET role = ?3 WHERE project_id = ?1 AND user_id = ?2 AND (?3 = 'administrator' OR ${KEEP_ONE})`,
  )
    .bind(call.project.id, user, role)
    .run()
  if (done.meta.changes === 0) throw boom(409, 'No such person, or this is the last administrator')
  forgetDirectory()
  return json({id: user, role})
}

export async function removeMember(call: Call): Promise<Response> {
  await call.need('administrator')
  const user = call.params.user!
  const hashes = await sessionsOf(call, user)
  const done = await call.env.DB.prepare(`DELETE FROM members WHERE project_id = ?1 AND user_id = ?2 AND ${KEEP_ONE}`)
    .bind(call.project.id, user)
    .run()
  if (done.meta.changes === 0) throw boom(409, 'No such person, or this is the last administrator')
  // Someone in no project at all has nothing left to sign in to.
  await call.env.DB.batch([
    call.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND project_id = ?').bind(user, call.project.id),
    call.env.DB.prepare('DELETE FROM users WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM members WHERE user_id = ?1)').bind(user),
  ])
  forgetDirectory()
  await closeSockets(call, hashes)
  return new Response(null, {status: 204})
}

/** Changes one's own password, or, as an administrator, someone else's. */
export async function changePassword(call: Call): Promise<Response> {
  const who = await call.need('viewer')
  const {password, current} = await body(call)
  const user = call.params.user!
  const own = user === who.id && who.kind === 'user'
  // An admin who gives none gets a link with which they choose one themselves.
  if ((password !== undefined || own) && (typeof password !== 'string' || password.length < MIN_PASSWORD)) {
    throw boom(400, `The password needs ${MIN_PASSWORD} characters or more`)
  }
  if (own) {
    const row = await call.env.DB.prepare('SELECT password FROM users WHERE id = ?').bind(user).first<{password: string}>()
    if (!row || (row.password && !(await verifyPassword(String(current ?? ''), row.password)))) throw boom(403, 'The current password is wrong')
  } else {
    await call.need('administrator')
  }
  const hashes = (await sessionsOf(call, user)).filter((hash) => hash !== who.hash)
  if (!(await call.env.DB.prepare('SELECT 1 FROM members WHERE user_id = ? AND project_id = ?').bind(user, call.project.id).first())) throw boom(404, 'No such person')
  const link = password === undefined ? await invitation(call, user) : undefined
  // The new password was just typed here, so this browser stays known; all others are forgotten by the database itself.
  const here = own && call.request.headers.get('sec-fetch-site') === 'same-origin' ? await remember(call, user) : undefined
  const done = await call.env.DB.batch([
    call.env.DB.prepare(
      'UPDATE users SET password = ?1, updated_at = ?2 WHERE id = ?3 AND EXISTS (SELECT 1 FROM members WHERE user_id = ?3 AND project_id = ?4)',
    ).bind(password === undefined ? '' : await hashPassword(password as string), new Date().toISOString(), user, call.project.id),
    // Everyone signed in with the old password is signed out.
    call.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND hash <> ?').bind(user, who.hash),
    // A link from before the change must not work after it.
    ...(link?.make ?? [call.env.DB.prepare('DELETE FROM login_codes WHERE user_id = ?').bind(user)]),
    ...(here ? [...here.make, call.env.DB.prepare('UPDATE sessions SET browser = ? WHERE hash = ?').bind(here.browser, who.hash)] : []),
  ])
  if (done[0]!.meta.changes === 0) throw boom(404, 'No such person')
  forgetDirectory()
  await closeSockets(call, hashes)
  if (link) return json({invitation: link.code}, {headers: PRIVATE})
  return new Response(null, {status: 204, headers: here && {'set-cookie': here.cookie}})
}

// --- API tokens

interface TokenRow {
  id: string
  label: string
  role: Role
  created_at: string
}

const tokenView = (row: TokenRow) => ({
  id: row.id, label: row.label, projectUserId: row.id, createdAt: row.created_at, roles: [roleView(row.role)],
})

export async function tokenList(call: Call): Promise<Response> {
  await call.need('administrator')
  const rows = await call.env.DB.prepare('SELECT id, label, role, created_at FROM tokens WHERE project_id = ? ORDER BY created_at')
    .bind(call.project.id)
    .all<TokenRow>()
  return json(rows.results.map(tokenView))
}

export async function createToken(call: Call): Promise<Response> {
  const who = await call.need('administrator')
  const {label, roleName} = await body(call)
  if (typeof label !== 'string' || !label.trim()) throw boom(400, 'A label is needed')
  if (!isRole(roleName)) throw boom(400, `roleName is one of ${Object.keys(ROLES).join(', ')}`)
  const key = secret(TOKEN_PREFIX)
  const row: TokenRow = {id: shortId('t'), label: label.trim().slice(0, 100), role: roleName, created_at: new Date().toISOString()}
  await call.env.DB.prepare(
    'INSERT INTO tokens (id, project_id, label, hash, role, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(row.id, call.project.id, row.label, await sha256(key), row.role, row.created_at, who.id)
    .run()
  // The only time the token itself is shown.
  return json({...tokenView(row), key}, {status: 201, headers: PRIVATE})
}

export async function deleteToken(call: Call): Promise<Response> {
  await call.need('administrator')
  const gone = await call.env.DB.prepare('DELETE FROM tokens WHERE id = ? AND project_id = ? RETURNING hash')
    .bind(call.params.id, call.project.id)
    .first<{hash: string}>()
  if (!gone) throw boom(404, 'Token not found')
  forgetDirectory()
  await closeSockets(call, [gone.hash])
  return new Response(null, {status: 204})
}

// --- Allowed addresses

export async function checkCors(call: Call): Promise<Response> {
  const origin = call.request.headers.get('origin') ?? ''
  const result = await originAllowed(call.env, call.project.id, origin)
  // Readable even when refused, so Studio can explain what to add.
  return json({result}, {headers: {'access-control-allow-origin': '*'}})
}

export async function corsList(call: Call): Promise<Response> {
  await call.need('viewer')
  const rows = await listOrigins(call.env, call.project.id, true)
  return json(rows.map((row) => ({
    id: row.id, origin: row.origin, allowCredentials: row.allow_credentials === 1, projectId: call.project.id,
    createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: null,
  })))
}

export async function addCors(call: Call): Promise<Response> {
  await call.need('administrator')
  const {origin, allowCredentials = false} = await body(call)
  const plain = typeof origin === 'string' && /^(\*|https?:\/\/[^/\s?#@]+)$/.test(origin)
  if (!plain) throw boom(400, 'The address looks like https://studio.example.com, without a path')
  // A session token would go to whoever owns a matching address.
  if (allowCredentials && /^(\*|https?:\/\/\*(\.[^.]+)?(:.*)?)$/.test(origin)) {
    throw boom(400, 'An address that matches everything cannot be used for signing in')
  }
  const now = new Date().toISOString()
  await call.env.DB.prepare(
    `INSERT INTO cors_origins (project_id, origin, allow_credentials, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
     ON CONFLICT (project_id, origin) DO UPDATE SET allow_credentials = ?3, updated_at = ?4`,
  )
    .bind(call.project.id, origin, allowCredentials === true ? 1 : 0, now)
    .run()
  forgetDirectory()
  const row = (await listOrigins(call.env, call.project.id, true)).find((one) => one.origin === origin)!
  return json({id: row.id, origin, allowCredentials: allowCredentials === true, projectId: call.project.id, createdAt: row.created_at, updatedAt: row.updated_at}, {status: 201})
}

export async function deleteCors(call: Call): Promise<Response> {
  await call.need('administrator')
  await call.env.DB.prepare('DELETE FROM cors_origins WHERE id = ? AND project_id = ?')
    .bind(Number(call.params.id), call.project.id)
    .run()
  forgetDirectory()
  return json({id: Number(call.params.id), deleted: true})
}

// --- What Studio remembers for a user

const MAX_VALUE = 200_000

const readValues = async (call: Call, user: string, scope: string, keys?: string[]) =>
  (
    await call.env.DB.prepare(
      `SELECT key, value FROM user_values WHERE user_id = ?1 AND scope = ?2
       AND (?3 IS NULL OR key IN (SELECT value FROM json_each(?3))) ORDER BY key LIMIT 1000`,
    )
      .bind(user, scope, keys ? JSON.stringify(keys) : null)
      .all<{key: string; value: string}>()
  ).results.map(({key, value}) => ({key, value: JSON.parse(value) as unknown}))

async function writeValues(call: Call, user: string, scope: string, pairs: {key: string; value: unknown}[]) {
  const now = new Date().toISOString()
  await call.env.DB.batch(
    pairs.map(({key, value}) => {
      const text = JSON.stringify(value ?? null)
      if (typeof key !== 'string' || !key || key.length > 500) throw boom(400, 'A key is needed')
      if (text.length > MAX_VALUE) throw boom(413, `The value of ${key} is too large`)
      return call.env.DB.prepare(
        `INSERT INTO user_values (user_id, scope, key, value, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT DO UPDATE SET value = ?4, updated_at = ?5`,
      ).bind(user, scope, key, text, now)
    }),
  )
}

export async function keyValues(call: Call): Promise<Response> {
  const {id} = await call.need('viewer')
  const scope = `keyvalue ${call.project.id}`
  const keys = call.params.keys?.split(',')
  if (call.isRead) return json(await readValues(call, id, scope, keys))
  if (call.request.method === 'DELETE') {
    await call.env.DB.prepare(
      'DELETE FROM user_values WHERE user_id = ? AND scope = ? AND key IN (SELECT value FROM json_each(?))',
    )
      .bind(id, scope, JSON.stringify(keys ?? []))
      .run()
    return new Response(null, {status: 204})
  }
  const sent = await body(call)
  const pairs = Array.isArray(sent) ? sent : [sent]
  if (pairs.length === 0 || pairs.length > 100) throw boom(400, 'Between 1 and 100 values are needed')
  await writeValues(call, id, scope, pairs as {key: string; value: unknown}[])
  return json(pairs)
}

// The preferences API of @sanity/sdk: a value per key, or a list of items
// that is changed item by item.

interface ListItem {
  ref: string
  data?: unknown
}

interface ListChange {
  key: string
  add?: ListItem[]
  at?: 'start' | 'end'
  remove?: string[]
}

export async function preferences(call: Call): Promise<Response> {
  const {id} = await call.need('viewer')
  const {key, project: inProject} = call.params
  const scope = `preferences ${inProject ?? '*'}`
  const view = (name: string, value: unknown) => ({
    key: name, activeValue: value ?? null, canEdit: true,
    activeLevel: value === undefined ? 'default' : inProject ? 'user@project' : 'user',
  })
  const stored = async (keys: string[]) =>
    new Map((await readValues(call, id, scope, keys)).map((one) => [one.key, one.value]))
  switch (call.request.method) {
    case 'PUT': {
      const {value} = await body(call)
      await writeValues(call, id, scope, [{key: key!, value}])
      return json({...view(key!, value), value})
    }
    case 'DELETE':
      await call.env.DB.prepare('DELETE FROM user_values WHERE user_id = ? AND scope = ? AND key = ?').bind(id, scope, key).run()
      return json(view(key!, undefined))
    case 'PATCH': {
      const changes = (await body(call)).data as ListChange[]
      if (!Array.isArray(changes) || changes.length > 100) throw boom(400, '`data` is a list of at most 100 changes')
      const lists = await stored(changes.map((change) => change.key))
      for (const {key: name, add = [], at = 'end', remove = []} of changes) {
        const items = (lists.get(name) ?? []) as ListItem[]
        if (!Array.isArray(items)) throw boom(400, `"${name}" does not hold a list`)
        const added = new Map(add.map((item) => [item.ref, item]))
        const kept = items.filter((item) => !remove.includes(item.ref)).map((item) => {
          const newer = added.get(item.ref)
          added.delete(item.ref)
          return newer ?? item
        })
        lists.set(name, at === 'start' ? [...added.values(), ...kept] : [...kept, ...added.values()])
      }
      await writeValues(call, id, scope, [...lists].map(([name, value]) => ({key: name, value})))
      return json({data: changes.map((change) => view(change.key, lists.get(change.key)))})
    }
    default: {
      const keys = key ? [key] : call.query.getAll('keys')
      const values = await stored(keys)
      const data = keys.map((name) => view(name, values.get(name)))
      return json(key ? data[0] : {data})
    }
  }
}
