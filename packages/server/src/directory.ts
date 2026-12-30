// What D1 knows: projects, datasets, allowed origins and who a token is.
import {ShortCache} from './cache'
import type {Env, Role} from './env'
import {sha256} from './auth/crypto'

export interface Project {
  id: string
  name: string
  created_at: string
  updated_at: string
}

export interface DatasetRow {
  project_id: string
  name: string
  acl_mode: 'public' | 'private'
  object: string
  created_at: string
  created_by: string
  /** The dataset whose tasks this one holds. */
  addon_for: string | null
}

export interface Origin {
  id: number
  origin: string
  allow_credentials: number
  created_at: string
  updated_at: string
}

/** Who sent a request: a signed-in user, or an API token. */
export interface Identity {
  kind: 'user' | 'token'
  id: string
  name: string
  email: string | null
  /** None: signed in, but not a member of this project. */
  role: Role | null
  /** The hash of the credential, which names it without revealing it. */
  hash: string
  expiresAt: number | null
}

export const SESSION_PREFIX = 'cls_'
export const TOKEN_PREFIX = 'clt_'
/** Either of them in a text, for the log to hide. */
export const OWN_KEY = new RegExp(`(?:${SESSION_PREFIX}|${TOKEN_PREFIX})[\\w-]{16,}`)

// Long enough to spare D1 a burst of requests. A dataset made private and a
// web address removed can take this long to work everywhere. Who someone is, is
// never remembered: signing out and revoking a token work at once.
const TTL = 10_000
const projects = new ShortCache<Project | null>(TTL)
const datasets = new ShortCache<DatasetRow[]>(TTL)
const origins = new ShortCache<Origin[]>(TTL)

export function forgetDirectory() {
  for (const cache of [projects, datasets, origins]) cache.forget()
}

export const findProject = (env: Env, id: string) =>
  projects.get(id, () => env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first<Project>())

/** The server's only project, or nothing when it has none yet, or several. */
export const onlyProject = async (env: Env) => {
  const {results} = await env.DB.prepare('SELECT * FROM projects LIMIT 2').all<Project>()
  return results.length === 1 ? results[0]! : null
}

export const listDatasets = (env: Env, project: string, fresh = false) => {
  if (fresh) datasets.forget(project)
  return datasets.get(project, async () => {
    const rows = await env.DB.prepare('SELECT * FROM datasets WHERE project_id = ? ORDER BY name')
      .bind(project)
      .all<DatasetRow>()
    return rows.results
  })
}

/** One that is not known here may have been made a moment ago: it looks again. */
export async function findDataset(env: Env, project: string, name: string, fresh = false) {
  const named = (rows: DatasetRow[]) => rows.find((row) => row.name === name)
  return named(await listDatasets(env, project, fresh)) ?? named(await listDatasets(env, project, true))
}

export const listOrigins = (env: Env, project: string, fresh = false) => {
  if (fresh) origins.forget(project)
  return origins.get(project, async () => {
    const rows = await env.DB.prepare('SELECT * FROM cors_origins WHERE project_id = ? ORDER BY id')
      .bind(project)
      .all<Origin>()
    return rows.results
  })
}

/** Whose `credential` this is, in `project`. */
export async function identify(env: Env, project: string, credential: string): Promise<Identity | null> {
  const hash = await sha256(credential)
  const found = await (credential.startsWith(TOKEN_PREFIX) ? apiToken(env, project, hash) : session(env, project, hash))
  return found && (found.expiresAt === null || found.expiresAt > Date.now()) ? found : null
}

async function apiToken(env: Env, project: string, hash: string): Promise<Identity | null> {
  const row = await env.DB.prepare('SELECT id, label, role FROM tokens WHERE hash = ? AND project_id = ?')
    .bind(hash, project)
    .first<{id: string; label: string; role: Role}>()
  return row && {kind: 'token', id: row.id, name: row.label, email: null, role: row.role, hash, expiresAt: null}
}

async function session(env: Env, project: string, hash: string): Promise<Identity | null> {
  const row = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, m.role, s.expires_at FROM sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN members m ON m.user_id = u.id AND m.project_id = s.project_id
     WHERE s.hash = ? AND s.project_id = ? AND s.expires_at > ?`,
  )
    .bind(hash, project, Date.now())
    .first<{id: string; name: string; email: string; role: Role | null; expires_at: number}>()
  return (
    row && {
      kind: 'user',
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      hash,
      expiresAt: row.expires_at,
    }
  )
}

/** Whether `origin` matches an entry such as `https://*.example.com`. */
export function originMatches(pattern: string, origin: string): boolean {
  if (pattern === '*' || pattern === origin) return true
  if (!pattern.includes('*')) return false
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]*')
  return new RegExp(`^${source}$`).test(origin)
}

export async function originAllowed(env: Env, project: string, origin: string) {
  const matching = async (fresh = false) => (await listOrigins(env, project, fresh)).filter((row) => originMatches(row.origin, origin))
  let rows = await matching()
  if (rows.length === 0) {
    // Perhaps it was added a moment ago.
    rows = await matching(true)
  }
  return {allowed: rows.length > 0, withCredentials: rows.some((row) => row.allow_credentials === 1)}
}
