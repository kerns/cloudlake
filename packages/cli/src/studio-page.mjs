// What a built Studio needs before it goes online.
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {studioNotices} from './notices.mjs'
import {join} from 'node:path'

const PLAIN = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: same-origin
  X-Robots-Tag: noindex, nofollow, noarchive
  Content-Security-Policy: frame-ancestors 'none'
`

// Leave every file emitted by the Studio build intact. Hosting metadata
// belongs alongside it, including the link to the licence inventory.
export function ownPage(folder, dist, api, site = '') {
  const file = 'cloudlake-notices.txt'
  writeFileSync(join(dist, file), studioNotices(folder, dist), {flag: 'wx'})
  const own = join(folder, '_headers')
  const template = existsSync(own) ? readFileSync(own, 'utf8') : PLAIN
  const headers = template.replaceAll('{host}', new URL(api).host).replaceAll(' {site}', site && ` ${site}`)
  const link = '  Link: </cloudlake-notices.txt>; rel="license"'
  const policy = /^\/\*$/m.test(headers) ? headers.replace(/^\/\*$/m, '/*\n' + link) : headers.trimEnd() + '\n/*\n' + link + '\n'
  writeFileSync(join(dist, '_headers'), policy, {flag: 'wx'})
}
