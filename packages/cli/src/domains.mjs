// A Cloudlake at an address of one's own. Wrangler replaces what is already at
// an address when nobody is there to ask, so this goes to the API directly:
// it looks first, and never lets Cloudflare replace anything.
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
  if (!zone) throw new Refused(`The domain of ${hostname} is not in this Cloudflare account. ${all.length ? `There is: ${all.map(({name}) => name).join(', ')}.` : ''}\nAdd it at https://dash.cloudflare.com, "Connect a domain". Your registrar then needs Cloudflare's nameservers.`)
  if (hostname === zone.name) throw new Refused(`Use a name in front of ${zone.name}, such as cms.${zone.name}. The domain itself is for your website.`, {code: 2})
  if (zone.status !== 'active') throw new Refused(`${zone.name} is in your Cloudflare account, but not active yet: Cloudflare has not seen the new nameservers.${zone.to ? `\nAt your registrar they have to be ${zone.to.join(' and ')}. After that it can take up to a day.` : ''}`, {pending: true})
  return zone
}

/** Gives a Worker an address. Cloudflare makes the DNS record and the certificate. Nothing that is there is replaced. */
export async function attach(account, worker, hostname, all) {
  const zone = zoneOf(hostname, all ?? (await zones(account)))
  const known = await cloudflare(`/accounts/${account.id}/workers/domains`)
  const there = known.find((one) => one.hostname === hostname)
  if (there?.service === worker) return
  if (there) throw new Refused(`${hostname} already belongs to the Worker ${there.service}. It stays as it is; choose another name.`)
  // This list replaces the Worker's own one, so what it has already comes along.
  const origins = [...known.filter(({service}) => service === worker).map((one) => ({hostname: one.hostname, zone_id: one.zone_id})), {hostname, zone_id: zone.id}]
  const at = `/accounts/${account.id}/workers/scripts/${worker}/domains`
  const taken = () => new Refused(`${hostname} already has a DNS record at Cloudflare. It stays as it is; choose another name, or remove the record first.`)
  const {conflicting = []} = await cloudflare(`${at}/changeset?replace_state=true`, {method: 'POST', body: origins})
  if (conflicting.length) throw taken()
  await cloudflare(`${at}/records`, {method: 'PUT', body: {override_scope: true, override_existing_origin: false, override_existing_dns_record: false, origins}}).catch((error) => {
    throw /already|exist|conflict/i.test(error.message) ? taken() : error
  })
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

/** Where the Studio goes: next to the server, one level deep as certificates are. */
export const studioHost = (hostname) => hostname.replace('.', '-studio.')
