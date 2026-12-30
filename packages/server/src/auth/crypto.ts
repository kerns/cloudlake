import {randomBytes, scrypt as scryptCallback, timingSafeEqual} from 'node:crypto'

const encoder = new TextEncoder()

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text))
  return Buffer.from(digest).toString('hex')
}

/** An unguessable secret: 32 random bytes. */
export const secret = (prefix = '') => prefix + randomBytes(32).toString('base64url')

const ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** A short id, unique but not secret. */
export function shortId(prefix: string, length = 12): string {
  let out = prefix
  for (const byte of randomBytes(length)) out += ALPHABET[byte % ALPHABET.length]
  return out
}

// OWASP's scrypt setting for 32 MB of memory.
const COST = {N: 2 ** 15, r: 8, p: 3}

function scrypt(password: string, salt: Buffer, cost: typeof COST): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCallback(
      password.normalize('NFKC'), salt, 32, {...cost, maxmem: 64 * 2 ** 20},
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  )
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scrypt(password, salt, COST)
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, N, r, p, salt, key] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !key) return false
  const expected = Buffer.from(key, 'base64url')
  const actual = await scrypt(password, Buffer.from(salt, 'base64url'), {N: Number(N), r: Number(r), p: Number(p)})
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** A stored hash no password matches, so an unknown email costs the same time. */
export const NO_PASSWORD = `scrypt$${COST.N}$${COST.r}$${COST.p}$${'A'.repeat(22)}$${'A'.repeat(43)}`

export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)])
  return timingSafeEqual(Buffer.from(x), Buffer.from(y))
}
