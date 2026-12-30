// A browser somebody signed in with is remembered, so that the dashboard opens
// for people who are in the Studio, and the other way round with one click.
// Only the sign-in page looks at this cookie. Everything else needs a session
// token in a header, so another website still cannot act for anybody.
import type {Call} from '../call'
import {secret, sha256} from './crypto'

/** `__Host-`: only this very host can set it, not a neighbour under the same domain. */
const NAME = '__Host-cloudlake'
export const SESSION_MS = 30 * 86_400_000

/** What identifies this browser, if anything does. */
export async function browserOf(call: Call): Promise<string | undefined> {
  const value = new RegExp(`(?:^|;\\s*)${NAME}=([\\w-]+)`).exec(call.request.headers.get('cookie') ?? '')?.[1]
  return value && sha256(value)
}

export interface Known { browser: string; id: string; name: string; email: string }

/** Who signed in here with a password in the last 30 days, and did not sign out. */
export async function known(call: Call): Promise<Known | undefined> {
  const browser = await browserOf(call)
  if (!browser) return
  const user = await call.env.DB.prepare(
    `SELECT u.id, u.name, u.email FROM browsers b JOIN users u ON u.id = b.user_id JOIN members m ON m.user_id = b.user_id AND m.project_id = b.project_id
     WHERE b.hash = ? AND b.project_id = ? AND b.expires_at > ?`,
  )
    .bind(browser, call.project.id, Date.now())
    .first<{id: string; name: string; email: string}>()
  return user ? {browser, ...user} : undefined
}

/** For somebody who just gave their password. Takes the place of whoever was here before. */
export async function remember(call: Call, user: string) {
  const [value, old, now] = [secret(), await browserOf(call), Date.now()]
  const browser = await sha256(value)
  return {
    browser,
    cookie: `${NAME}=${value}; Path=/; Max-Age=${SESSION_MS / 1000}; Secure; HttpOnly; SameSite=Lax`,
    make: [
      call.env.DB.prepare('DELETE FROM browsers WHERE hash = ? OR expires_at < ?').bind(old ?? '', now),
      call.env.DB.prepare('INSERT INTO browsers (hash, user_id, project_id, expires_at) VALUES (?, ?, ?, ?)').bind(browser, user, call.project.id, now + SESSION_MS),
    ],
  }
}

export const FORGET = `${NAME}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`
