// A Cloudlake at an address of one's own. Wrangler replaces what is already at
// an address when nobody is there to ask, so this goes to the API directly:
// it looks first, and never lets Cloudflare replace anything. People have live
// websites on these domains: an address is free only when nothing is there.
import {randomBytes} from 'node:crypto'
import {promises as dns} from 'node:dns'
import {request as plainly} from 'node:http'
import {request as securely} from 'node:https'
import {cloudflare} from './cloudflare.mjs'
import {Refused, pause} from './ui.mjs'

/** The domains in this account, active or on their way. */
export async function zones(account) {
  const all = []
  for (let page = 1; ; page++) {
    const some = await cloudflare(`/zones?account.id=${account.id}&per_page=50&page=${page}`)
    all.push(...some.map(zone))
    if (some.length < 50) return all
  }
}
const zone = ({id, name, status, name_servers, original_name_servers}) => ({id, name, status, to: name_servers, from: original_name_servers})

export const HOST = /^(?=.{4,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/

/** The domain an address belongs to, ready for use. */
export function zoneOf(hostname, all) {
  if (!HOST.test(hostname)) throw new Refused(`"${hostname}" is not an address such as cms.example.com.`, {code: 2})
  const zone = all.filter(({name}) => hostname === name || hostname.endsWith(`.${name}`)).sort((a, b) => b.name.length - a.name.length)[0]
  if (!zone) throw new Refused(`The domain of ${hostname} is not in this Cloudflare account. ${all.length ? `Its domains are: ${all.map(({name}) => name).join(', ')}.` : ''}\nTo add it, open https://dash.cloudflare.com and choose "Connect a domain". Then set Cloudflare's nameservers at your registrar.`)
  if (hostname === zone.name) throw new Refused(`Use a subdomain, such as cms.${zone.name}. Keep ${zone.name} itself for your website.`, {code: 2})
  if (zone.status !== 'active') throw new Refused(`${zone.name} is not active yet. Cloudflare has not detected its nameservers at your registrar.${zone.to ? `\nSet them to ${zone.to.join(' and ')}. The change can take up to a day.` : ''}`, {pending: true})
  return zone
}

// --- Is anything there?

const TYPES = ['CNAME', 'A', 'AAAA', 'MX', 'TXT']

/**
 * The DNS records of a name. The domain's own nameservers are asked, not the
 * usual ones: those would remember "nothing there" for a while, and then not
 * know the new address. Where a network does not allow that, Cloudflare's
 * resolver is asked instead.
 */
async function records(name, {to = []}) {
  const sorted = (type, all) => all.map((one) => `${type} ${JSON.stringify(one).toLowerCase()}`).sort()
  try {
    const at = new dns.Resolver({timeout: 3000, tries: 2})
    at.setServers((await Promise.all(to.map((one) => dns.resolve4(one)))).map(([first]) => first))
    return (await Promise.all(TYPES.map((type) => at.resolve(name, type).then((all) => sorted(type, all), (error) => {
      if (['ENOTFOUND', 'ENODATA'].includes(error.code)) return []
      throw error
    })))).flat()
  } catch {
    return (await Promise.all([...TYPES, 'NS'].map(async (type) => {
      const answer = await fetch(`https://cloudflare-dns.com/dns-query?name=${name}&type=${type}`, {headers: {accept: 'application/dns-json'}, signal: AbortSignal.timeout(10_000)})
      const {Status: status, Answer: all = []} = await answer.json()
      if (![0, 3].includes(status)) throw new Error(`DNS answered ${status}`)
      return sorted(type, all.filter((one) => one.name.replace(/\.$/, '').toLowerCase() === name).map(({type, data}) => [type, data]))
    }))).flat()
  }
}

/** What a website says at a name, without asking this computer where the name is, which would then remember it. */
async function visit(scheme, name, found, {hops = 3, path = '/'} = {}) {
  const alias = found.find((one) => one.startsWith('CNAME '))
  const address = alias ? (await dns.resolve4(JSON.parse(alias.slice(6))).catch(() => []))[0] : JSON.parse(found.find((one) => one.startsWith('A '))?.slice(2) ?? 'null')
  if (!address) return 'no address'
  const answer = await new Promise((resolve) => {
    const asking = (scheme === 'https' ? securely : plainly)({
      host: name, servername: name, path, headers: {'user-agent': 'cloudlake'}, timeout: 8000, agent: false,
      lookup: (_, {all}, done) => (all ? done(null, [{address, family: 4}]) : done(null, address, 4)),
    }, (response) => {
      let text = ''
      response.setEncoding('utf8').on('data', (some) => { if (text.length < 20_000) text += some }).on('end', () => resolve({status: response.statusCode, to: response.headers.location, text})).on('error', () => resolve({error: 'broken off'}))
    })
    asking.on('timeout', () => asking.destroy(new Error('no answer'))).on('error', (error) => resolve({error: /CERT|SSL|TLS|altname/i.test(`${error.code} ${error.message}`) ? 'no certificate' : error.code ?? error.message})).end()
  })
  if (answer.error) return answer.error
  const next = answer.to && URL.canParse(answer.to, `${scheme}://${name}${path}`) && new URL(answer.to, `${scheme}://${name}${path}`)
  if (next && next.hostname === name && hops) return visit(next.protocol.slice(0, -1), name, found, {hops: hops - 1, path: next.pathname + next.search})
  // Without what is different each time, such as the number of the request.
  return `${answer.status} ${answer.text.replaceAll(name, '').replace(/[\w:-]*\d[\w:-]*/g, '').replace(/\s+/g, ' ')}`
}

const NOWHERE = /^(?:404|410) /
const BROKEN = /^(?:52\d|530) |^no certificate$/

/**
 * Whether an address can be given to a Worker without taking it from something
 * else. `taken` says what is there. `shared`: a wildcard record leads it to
 * another server, which has nothing at this name.
 */
export async function inspect(account, worker, hostname, all, look = {records, visit}) {
  const zone = zoneOf(hostname, all)
  const there = (await cloudflare(`/accounts/${account.id}/workers/domains`)).find((one) => one.hostname === hostname)
  if (there) return there.service === worker ? {ours: true} : {taken: `${hostname} already belongs to the Worker ${there.service}. If you do not need it there, remove it from that Worker and try again.`}
  // A route comes before the address of a Worker, so ours would never be asked. Not every login may look.
  const routes = (await cloudflare(`/zones/${zone.id}/workers/routes`).catch(() => undefined)) ?? []
  const route = routes.find(({pattern = ''}) => covers(pattern, hostname))
  if (route) return {taken: `The Worker route ${route.pattern} already covers ${hostname}.`}
  const other = `${randomBytes(6).toString('hex')}${hostname.slice(hostname.indexOf('.'))}`
  let found, usual
  try {
    [found, usual] = await Promise.all([hostname, other].map((one) => look.records(one, zone)))
  } catch {
    return {taken: `Could not check whether ${hostname} is in use, because the DNS of ${zone.name} did not respond.`}
  }
  if (!found.length) return {}
  if (found.join() !== usual.join()) return {taken: `${hostname} already has a DNS record. If you do not need the record, delete it and try this address again: https://dash.cloudflare.com/${account.id}/${zone.name}/dns/records`}
  // A wildcard record. Somebody may have a website at this very name without a record of its own.
  const [here, elsewhere] = await Promise.all([[hostname, found], [other, usual]].map(([name, its]) => Promise.all(['https', 'http'].map((scheme) => look.visit(scheme, name, its)))))
  const nothing = here.every((one, n) => one === elsewhere[n] && (NOWHERE.test(one) || BROKEN.test(one))) && here.some((one) => NOWHERE.test(one))
  return nothing ? {shared: `*.${zone.name}`} : {taken: `${hostname} may be in use. A wildcard DNS record sends every address under ${zone.name} to another server, which responds there.`}
}
/** Whether the pattern of a route, such as *.example.com/*, has to do with a name. */
export const covers = (pattern, hostname) => {
  const host = pattern.replace(/^https?:\/\//, '').split('/')[0]
  return new RegExp(`^${host.split('*').map((one) => one.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(hostname)
}

/** Gives a Worker an address. Cloudflare makes the DNS record and the certificate. Nothing that is there is replaced. */
export async function attach(account, worker, hostname, all, look = {records, visit}) {
  all ??= await zones(account)
  const zone = zoneOf(hostname, all)
  const {ours, taken} = await inspect(account, worker, hostname, all, look)
  if (ours) return
  if (taken) throw new Refused(`${taken}\nCloudlake never replaces an address.`)
  const known = await cloudflare(`/accounts/${account.id}/workers/domains`)
  // This list replaces the Worker's own one, so what it has already comes along.
  const origins = [...known.filter(({service}) => service === worker).map((one) => ({hostname: one.hostname, zone_id: one.zone_id})), {hostname, zone_id: zone.id}]
  const at = `/accounts/${account.id}/workers/scripts/${worker}/domains`
  const conflict = () => new Refused(`${hostname} already has a DNS record at Cloudflare. Choose another address, or delete the record first.`)
  const {conflicting = []} = await cloudflare(`${at}/changeset?replace_state=true`, {method: 'POST', body: origins})
  if (conflicting.length) throw conflict()
  await cloudflare(`${at}/records`, {method: 'PUT', body: {override_scope: true, override_existing_origin: false, override_existing_dns_record: false, origins}}).catch((error) => {
    throw /already|exist|conflict/i.test(error.message) ? conflict() : error
  })
  // Who asks too early gets the old answer, and keeps it for a while.
  for (let n = 0; n < 15; n++) {
    const found = await look.records(hostname, zone).catch(() => [])
    if (found.some((one) => /^A/.test(one)) && !found.some((one) => one.startsWith('CNAME '))) break
    await pause(2000)
  }
}

/** Takes an address away from this Worker again, with the DNS record Cloudflare made for it. */
export async function detach(account, worker, hostname) {
  const one = (await cloudflare(`/accounts/${account.id}/workers/domains`)).find((it) => it.hostname === hostname && it.service === worker)
  if (one) await cloudflare(`/accounts/${account.id}/workers/domains/${one.id}`, {method: 'DELETE'})
}

/** A new address needs a certificate first: mostly a minute, sometimes several. False when it is not there yet. */
export async function answers(url, minutes = 5) {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; ) {
    if (await fetch(url, {signal: AbortSignal.timeout(10_000), redirect: 'manual'}).then(({status}) => status < 404 || status === 409, () => false)) return true
    await pause(2500)
  }
  return false
}

// Next to each other, one level deep as certificates are: shop.example.com for
// the website, shop-cms for the server and shop-studio for the Studio. Somebody
// who chose cms.example.com for the server gets cms-studio and cms-website.
const beside = (hostname, ending) => {
  const [first, ...rest] = hostname.split('.')
  return [(first.replace(/-cms$/, '') + ending), ...rest].join('.')
}
export const studioHost = (hostname) => beside(hostname, '-studio')
export const websiteHost = (hostname) => beside(hostname, /^[^.]+-cms\./.test(hostname) ? '' : '-website')
/** The server's address for a website's, so that `websiteHost` leads back. */
export const serverHost = (website) => beside(website, '-cms')

/** Chrome warns of a "fake" site when a name looks like another one somebody visits: acme-com.workers.dev beside acme.com. */
export const resembles = (subdomain, all) => all.find(({name}) => name.replaceAll('.', '-') === subdomain)?.name
