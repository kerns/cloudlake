// The commands for a Cloudlake that exists: list, open, status, update, domain,
// people, keys, remove.
import {randomBytes} from 'node:crypto'
import {appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {cloudflare, wrangler} from './cloudflare.mjs'
import {recordOf} from './create.mjs'
import {VERSION, compare, deploy} from './deploy.mjs'
import {answers, attach, detach, studioHost, zones} from './domains.mjs'
import {call, connection, enter, introduce, lakes, linkFor, pick, pings, query, titlesOf, usable} from './lakes.mjs'
import {REGIONS, jurisdiction} from './regions.mjs'
import {Refused, answer, ask, bold, browse, choose, dim, done, during, green, interactive, mode, note, red, say, sure, table, yellow} from './ui.mjs'

const shown = ({title, name, project, url, workersUrl, version, region, account, studio}) => ({...(title && {title}), name, project, url, workersUrl, dashboard: `${url}/admin`, studio: studio?.url ?? null, version: version ?? null, region: region || 'auto', account: account.name})
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export const list = {
  help: `Shows every Cloudlake in the Cloudflare accounts of this login.`,
  async run() {
    const all = await lakes()
    if (!all.length) return answer([], 'No Cloudlake yet. Make one: npx cloudlake create')
    const titles = await titlesOf(all)
    const accounts = new Set(all.map(({account}) => account.id)).size > 1
    answer(all.map((one, n) => shown({...one, title: titles[n]})), table(all.map((one, n) => [
      bold(titles[n]), one.name, one.url, one.region || 'auto', one.version ? (compare(one.version, VERSION) < 0 ? yellow(`${one.version}, update to ${VERSION}`) : one.version) : yellow('no version, update'), ...(accounts ? [dim(one.account.name)] : []),
    ])))
  },
}

export const open = {
  help: `Opens the dashboard, signed in as an admin. For everybody who may write to its
database at Cloudflare, so it also helps an admin who forgot the password.

  npx cloudlake open
  npx cloudlake open --studio      the Studio instead
  npx cloudlake open --as <email>  as this admin
  npx cloudlake open --link        prints a link instead, for a browser on another device.
                                   It signs in whoever opens it first, within 15 minutes.

  Over SSH it prints that link by itself. Without a terminal it only prints the address.`,
  options: {as: {type: 'string'}, studio: {type: 'boolean'}, link: {type: 'boolean'}},
  async run({values: given}) {
    const lake = await pick()
    if (given.studio) {
      if (!lake.studio) throw new Refused(`${lake.name} has no Studio at Cloudflare. Publish one: npx cloudlake studio <folder> --deploy`)
      return answer({url: lake.studio.url, opened: await browse(lake.studio.url)}, lake.studio.url)
    }
    const [title] = await titlesOf([lake])
    const {opened, who, url} = given.link ? {} : await enter(lake, {as: given.as})
    if (given.link || (!opened && interactive())) {
      const {who, link} = await linkFor(lake, given)
      answer({link, as: who.email}, `Opens ${bold(title)} as ${who.email}. Works once, within 15 minutes:\n\n  ${link}\n`)
    } else answer({url, opened, as: who.email}, opened ? `${green('✓')} Opened ${bold(title)} as ${who.email}\n  ${dim(`On another device: npx cloudlake open -c ${lake.name} --link`)}` : `No browser here. The dashboard is at ${url}`)
    await introduce(lake.account)
  },
}

export const status = {
  help: `Says how a Cloudlake is doing, and what to do next.`,
  async run() {
    const lake = await pick()
    const began = Date.now()
    const own = await pings(lake.url)
    const ms = Date.now() - began
    const up = own || (await pings(lake.workersUrl))
    const {project} = await connection()
    const base = `/v1/projects/${project}`
    const [people, all, day, ai] = up ? await Promise.all([call(`${base}/members`), call('/v1/datasets'), call(`${base}/log/summary`), call(`${base}/ai`).catch(() => undefined)]) : []
    // Comments of the Studio have one of their own, which nobody has to look after.
    const datasets = all?.filter(({name}) => !all.some((one) => name === `${one.name}-comments`))
    const count = (key) => day?.hours.reduce((all, one) => all + one[key], 0) ?? 0
    const [requests, failed] = [count('count'), count('failed')]
    const next = [
      !up && `It does not answer. Upload it again: npx cloudlake update -c ${lake.name}`,
      compare(lake.version, VERSION) < 0 && `An update is ready: npx cloudlake update -c ${lake.name}`,
      failed > 0 && `See what went wrong: npx cloudlake log -c ${lake.name} --failed`,
      !lake.studio && `No Studio at Cloudflare. If you have none elsewhere: npx cloudlake studio --new -c ${lake.name}`,
      people?.length === 1 && `Only you can sign in: npx cloudlake people add -c ${lake.name}`,
    ].filter(Boolean)
    answer({...shown(lake), answers: up, address: own ? 'ready' : 'on its way', ms, people: people?.length, datasets: datasets?.map(({name, aclMode}) => ({name, aclMode})), lastDay: {requests, failed}, ai: ai?.provider ? {provider: ai.provider, model: ai.model} : null, next}, `${table([
      [dim('Address'), `${lake.url}  ${own ? green(`answers in ${ms} ms`) : up ? yellow('on its way: the certificate can take a while') : red('does not answer')}`],
      ...(lake.url === lake.workersUrl ? [] : [[dim('Also at'), lake.workersUrl]]),
      [dim('Studio'), lake.studio?.url ?? 'none at Cloudflare'],
      [dim('Version'), lake.version ?? 'before versions were counted'],
      [dim('Content'), lake.region ? REGIONS.find(({code}) => code === lake.region)?.title ?? lake.region : 'where Cloudflare put it'],
      [dim('Account'), lake.account.name],
      ...(up ? [
        [dim('Datasets'), datasets.map(({name, aclMode}) => `${name} (${aclMode})`).join(', ')],
        [dim('People'), String(people.length)],
        [dim('Last day'), `${some(requests, 'request')}, ${failed ? red(`${failed} failed`) : 'none failed'}`],
        [dim('AI'), ai?.provider ? `${ai.model}, ${ai.days.find((one) => one.day === new Date().toISOString().slice(0, 10))?.requests ?? 0} of ${ai.limit} requests today` : `not set up${ai ? `: npx cloudlake ai -c ${lake.name}` : ''}`],
      ] : []),
    ])}${next.length ? `\n\n${bold('Next')}\n${next.map((one) => `  ${one}`).join('\n')}` : ''}`)
  },
}

export const update = {
  help: `Brings a Cloudlake to version ${VERSION}, the one of this package. Content, people, secrets
and addresses stay. Your Studio is not touched.

  npx cloudlake@latest update
  npx cloudlake@latest update --all
  npx cloudlake update --check       only says what would be updated`,
  options: {all: {type: 'boolean'}, check: {type: 'boolean'}},
  async run({values: given}) {
    const chosen = given.all ? await lakes() : [await pick()]
    const results = []
    for (const lake of chosen) {
      const [from, way] = [lake.version ?? 'an earlier version', compare(lake.version, VERSION)]
      if (way > 0) {
        const text = `${lake.name} has ${lake.version}, which is newer than this package (${VERSION}). Use npx cloudlake@latest`
        if (!given.all) throw new Refused(text)
        note(text)
        results.push({name: lake.name, from: lake.version, to: lake.version, updated: false})
        continue
      }
      if (given.check) say(way < 0 ? `${bold(lake.name)}  ${from} → ${VERSION}` : `${bold(lake.name)}  has ${VERSION} already`)
      else {
        const before = new Date().toISOString()
        await during(`Updating ${lake.name}`, async (step) => {
          await deploy(lake, {step: (what) => step(`Updating ${lake.name}: ${what.toLowerCase()}`)})
          if (!(await answers(`${lake.workersUrl}/v1/ping`, 2))) throw new Refused(`${lake.workersUrl} does not answer after the update. In the Cloudflare dashboard, ${lake.name} has the version from before under Deployments; people and settings can go back to ${before} with "npx wrangler d1 time-travel".`)
          return `${bold(lake.name)}  ${way < 0 ? `${from} → ${VERSION}` : `${VERSION}, uploaded again`}`
        })
      }
      results.push({name: lake.name, from: lake.version ?? null, to: VERSION, updated: !given.check})
    }
    if (!given.check) for (const account of new Map(chosen.map((one) => [one.account.id, one.account])).values()) await introduce(account)
    if (!given.check) say(dim('For about a minute, some requests can still get the version from before.'))
    if (mode.json) answer(results)
  },
}

export const domain = {
  help: `Gives a Cloudlake an address under a domain in the same Cloudflare account.
Cloudflare makes the DNS record and the certificate. The workers.dev address goes on working.

  npx cloudlake domain cms.example.com
  npx cloudlake domain                    shows the addresses it has
  npx cloudlake domain remove cms.example.com

  The Studio at Cloudflare moves along, to cms-studio.example.com.
  A name that is in use is never replaced.`,
  async run({positionals: [first, second]}) {
    const lake = await pick()
    const hostname = first === 'add' ? second : first
    if (hostname === 'remove') {
      if (!lake.domains.includes(second)) throw new Refused(`${lake.name} has no address "${second ?? ''}". It has: ${lake.domains.join(', ') || 'only workers.dev'}`, {code: 2})
      if (!(await sure(`Take ${second} away from ${lake.name}? Websites that use this address stop getting content.`, {start: false}))) throw new Refused('Nothing was changed.')
      await detach(lake.account, lake.name, second)
      if (lake.studio) await detach(lake.account, lake.studio.name, studioHost(second))
      await introduce(lake.account)
      return answer({removed: second, url: lake.workersUrl}, `${green('✓')} ${second} is gone. ${lake.name} is at ${lake.domains.length > 1 ? `https://${lake.domains.find((one) => one !== second)}` : lake.workersUrl}`)
    }
    if (!hostname) return answer({url: lake.url, workersUrl: lake.workersUrl, domains: lake.domains}, [lake.url, ...lake.domains.slice(1).map((one) => `https://${one}`), ...(lake.url === lake.workersUrl ? [] : [lake.workersUrl])].join('\n'))
    const all = await zones(lake.account)
    const [url, studio] = [`https://${hostname}`, lake.studio && studioHost(hostname)]
    await during(`Address ${hostname}`, async (step) => {
      await attach(lake.account, lake.name, hostname, all)
      if (studio) await attach(lake.account, lake.studio.name, studio, all)
      step('Waiting for the certificate')
      return (await answers(`${url}/v1/ping`)) ? `${url} answers` : `${url} is on its way: the certificate can take a while. ${lake.workersUrl} goes on working.`
    })
    await introduce(lake.account)
    if (studio) {
      await allow(`https://${studio}`)
      note(`The Studio is also at https://${studio}, but still talks to ${lake.url}. Put it online again to change that: npx cloudlake studio -c ${lake.name} <folder> --deploy`)
    }
    say(`\nCode that uses the old address goes on working. To change it: npx cloudlake connect -c ${lake.name}`)
    if (mode.json) answer({url, workersUrl: lake.workersUrl, studio: studio ? `https://${studio}` : null})
  },
}

/** Lets a website or Studio in a browser sign people in here. */
export async function allow(origin) {
  const {project} = await connection()
  const path = `/v1/projects/${project}/cors`
  if ((await call(path)).some((one) => one.origin === origin && one.allowCredentials)) return false
  await call(path, 'POST', {origin, allowCredentials: true})
  return true
}

const ROLES = {admin: 'administrator', administrator: 'administrator', editor: 'editor', viewer: 'viewer'}
const roleOf = (role) => ROLES[role] ?? (() => { throw new Refused('The role is admin, editor or viewer.', {code: 2}) })()
const plain = (role) => (role === 'administrator' ? 'admin' : role)

export const people = {
  help: `Who may sign in to the Studio and the dashboard.

  npx cloudlake people                                       lists them
  npx cloudlake people add anna@example.com --role editor --name "Anna Holm"
  npx cloudlake people role anna@example.com admin
  npx cloudlake people reset anna@example.com                a link to choose a new password
  npx cloudlake people reset                                 a new password for yourself
  npx cloudlake people remove anna@example.com

  Roles: admin, editor, viewer. "add" and "reset" print a link to send to that person.
  It works once, within 3 days.`,
  options: {role: {type: 'string'}, name: {type: 'string'}},
  async run({values: given, positionals: [action = 'list', who, more]}) {
    const {project, url: address, lake: its} = await connection()
    const base = `/v1/projects/${project}/members`
    const url = its ? await usable(its) : address
    const link = (code) => `${url}/admin#sid=${code}`
    if (action === 'list') {
      const all = await call(base)
      return answer(all, table(all.map((one) => [bold(one.name), one.email, plain(one.role)])))
    }
    if (action === 'add') {
      const email = who ?? (await ask('Their email address', {flag: 'the email address: people add <email>'}))
      const name = given.name ?? (await ask('Their name', {flag: '--name', start: email.split('@')[0]}))
      const role = roleOf(given.role ?? (await choose('What may they do?', [['editor', 'Editor', 'writes content'], ['admin', 'Admin', 'also manages people, tokens and datasets'], ['viewer', 'Viewer', 'only reads']], {flag: '--role'})))
      const {invitation} = await call(base, 'POST', {name, email, role})
      return answer({email, role: plain(role), link: link(invitation)}, `${green('✓')} ${name} is ${plain(role) === 'viewer' ? 'a' : 'an'} ${plain(role)}. Send them this link. It works once, within 3 days:\n\n  ${link(invitation)}\n`)
    }
    if (!['role', 'reset', 'remove'].includes(action) || (!who && action !== 'reset')) throw new Refused(this.help, {code: 2})
    const all = await call(base)
    const me = action === 'reset' && its ? (await call('/v1/users/me')).id : undefined
    const one = all.find(({email, id}) => (who ? email.toLowerCase() === who.toLowerCase() || id === who : id === me))
    if (!one) throw new Refused(`${who ? `Nobody here has the address ${who}` : 'Say whose: people reset <email>'}. There is: ${all.map(({email}) => email).join(', ')}`)
    if (action === 'role') {
      const role = roleOf(more)
      await call(`${base}/${one.id}`, 'PATCH', {role})
      return answer({email: one.email, role: plain(role)}, `${green('✓')} ${one.name}: ${plain(role)}`)
    }
    if (!(await sure(action === 'remove' ? `Remove ${one.name}? All their sessions end now. What they wrote stays.` : `Reset the password of ${one.name}? It stops working now, and their sessions end.`))) throw new Refused('Nothing was changed.')
    if (action === 'remove') {
      await call(`${base}/${one.id}`, 'DELETE')
      return answer({email: one.email, removed: true}, `${green('✓')} Removed ${one.name}`)
    }
    // People have no link for themselves in the API, and this command may be acting as them.
    if (its && me === one.id) {
      const none = () => query(its, "UPDATE users SET password = '' WHERE id = ?", [one.id])
      await none()
      // This ends their sessions and open connections.
      await call(`${base}/${one.id}/password`, 'PUT', {password: randomBytes(24).toString('hex')})
      await none()
      if (!who) {
        const {opened} = await enter(its, {as: one.email})
        const link = opened ? undefined : (await linkFor(its, {as: one.email})).link
        return answer({email: one.email, opened, ...(link && {link})}, opened ? `${green('✓')} Choose a new password for ${one.email} in the browser` : `Choose a new password for ${one.email} here. The link works once, within 15 minutes:\n\n  ${link}\n`)
      }
      const code = randomBytes(32).toString('base64url')
      const {createHash} = await import('node:crypto')
      await query(its, 'INSERT INTO login_codes (hash, user_id, project_id, expires_at) VALUES (?, ?, ?, ?)', [createHash('sha256').update(code).digest('hex'), one.id, project, Date.now() + 3 * 86_400_000])
      return answer({email: one.email, link: link(code)}, `Send ${one.name} this link. It works once, within 3 days:\n\n  ${link(code)}\n`)
    }
    const {invitation} = await call(`${base}/${one.id}/password`, 'PUT', {})
    return answer({email: one.email, link: link(invitation)}, `Send ${one.name} this link. It works once, within 3 days:\n\n  ${link(invitation)}\n`)
  },
}

/** Puts a setting in a file for settings that Git ignores. The value is not shown. */
export function setting(file, name, value) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const line = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=.*$`, 'm')
  if (line.test(text)) writeFileSync(file, text.replace(line, () => `${name}=${value}`))
  else appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}${name}=${value}\n`, {mode: 0o600})
}

export const keys = {
  help: `API tokens, for programs.

  npx cloudlake keys                                               lists them
  npx cloudlake keys create "Website" --role viewer --to .env.local
  npx cloudlake keys revoke "Website"

  --role viewer|editor|admin   viewer when left out
  --to <file>                  writes CLOUDLAKE_TOKEN there instead of showing it
  --as <name>                  another name for the setting in that file`,
  options: {role: {type: 'string', default: 'viewer'}, to: {type: 'string'}, as: {type: 'string', default: 'CLOUDLAKE_TOKEN'}},
  async run({values: given, positionals: [action = 'list', label]}) {
    const {project} = await connection()
    const base = `/v1/projects/${project}/tokens`
    const all = await call(base)
    if (action === 'list') return answer(all.map(({id, label, roles, createdAt}) => ({id, label, role: plain(roles[0].name), createdAt})), all.length ? table(all.map((one) => [bold(one.label), plain(one.roles[0].name), dim(one.createdAt.slice(0, 10))])) : 'No API tokens yet.')
    if (!label || !['create', 'revoke'].includes(action)) throw new Refused(this.help, {code: 2})
    if (action === 'create') {
      const {key} = await call(base, 'POST', {label, roleName: roleOf(given.role)})
      if (!given.to) return answer({label, token: key}, `${green('✓')} Shown only now:\n\n  ${key}\n`)
      setting(given.to, given.as, key)
      return answer({label, file: given.to, setting: given.as}, `${green('✓')} ${given.as} is in ${given.to}`)
    }
    const one = all.find((it) => it.id === label || it.label === label)
    if (!one) throw new Refused(`There is no token "${label}". There is: ${all.map((it) => it.label).join(', ') || 'none'}`)
    if (!(await sure(`Revoke "${one.label}"? What uses it stops working now.`))) throw new Refused('Nothing was changed.')
    await call(`${base}/${one.id}`, 'DELETE')
    answer({label: one.label, revoked: true}, `${green('✓')} Revoked "${one.label}"`)
  },
}

export const remove = {
  help: `Deletes a Cloudlake for good: every document with its history, all people, images and
files, and its Studio at Cloudflare. There is no way back. Export first: npx cloudlake export

  npx cloudlake remove -c <name>                    asks for the name to be typed
  npx cloudlake remove -c <name> --confirm <name>   for programs`,
  options: {confirm: {type: 'string'}},
  async run({values: given}) {
    if (!process.env.CLOUDLAKE && !interactive()) throw new Refused('Say which: -c <name>', {code: 2, missing: '-c'})
    const lake = await pick()
    const {name, account, bucket, database, region} = lake
    const users = await query(lake, 'SELECT count(*) AS n FROM users').then(([{n}]) => n, () => undefined)
    say(`\nThis deletes for good, in ${account.name}:\n  ${table([
      ['Server', `${name}  ${lake.url}`], ...(lake.studio ? [['Studio', lake.studio.name]] : []), ['Database', `people, tokens, settings${users ? `, ${some(users, 'person', 'people')}` : ''}`], ['Files', bucket],
    ]).replaceAll('\n', '\n  ')}\n`)
    const typed = given.confirm ?? (await ask(`Type ${name} to go ahead`, {flag: '--confirm <name>'}))
    if (typed !== name) throw new Refused('Nothing was deleted.')
    const gone = /not (?:exist|found)|couldn't find|10007|10006/i
    const drop = (what, args) => during(`Deleting ${what}`, async () => {
      const {ok, output} = await wrangler(args, {account: account.id, allowFailure: true})
      if (!ok && !gone.test(output)) throw new Refused(`${what} could not be deleted:\n${output}\nRun this again.`)
      return `Deleted ${what}`
    })
    const inside = jurisdiction(region) ? ['--jurisdiction', region] : []
    // The server goes last: without it, nothing would find the rest.
    if (lake.studio) await drop('the Studio', ['delete', '--name', lake.studio.name, '--force'])
    if ((await wrangler(['r2', 'bucket', 'info', bucket, ...inside], {account: account.id, allowFailure: true})).ok) await empty(lake)
    await drop('the file storage', ['r2', 'bucket', 'delete', bucket, ...inside])
    // By its ID: Wrangler goes by the name, and takes that from a settings file when it finds one.
    await during('Deleting the database', async () => {
      await cloudflare(`/accounts/${account.id}/d1/database/${database}`, {method: 'DELETE'}).catch((error) => {
        if (error.more?.status !== 404) throw error
      })
      return 'Deleted the database'
    })
    await drop('the server', ['delete', '--name', name, '--force'])
    recordOf(account, name).finished()
    await introduce(account)
    answer({name, removed: true}, `${bold(name)} is gone.`)
  },
}

/**
 * Cloudflare deletes empty buckets only, and Wrangler cannot list what is in
 * one. A Worker can, so a small one does it, and is deleted again.
 */
async function empty({name: lake, account, bucket, region, workersUrl}) {
  const name = `${lake}-cleanup-${randomBytes(4).toString('hex')}`
  const key = randomBytes(24).toString('hex')
  const dir = mkdtempSync(join(tmpdir(), 'cloudlake-remove-'))
  try {
    await during('Deleting images and files', async () => {
      writeFileSync(join(dir, 'index.js'), `export default {async fetch(request, env) {
  if (new URL(request.url).pathname !== '/' + env.KEY) return new Response('', {status: 404})
  let count = 0
  for (let n = 0; n < 100; n++) {
    const {objects} = await env.BUCKET.list({limit: 1000})
    if (!objects.length) return Response.json({count, done: true})
    await env.BUCKET.delete(objects.map(({key}) => key))
    count += objects.length
  }
  return Response.json({count, done: false})
}}`)
      writeFileSync(join(dir, 'wrangler.json'), JSON.stringify({
        name, main: 'index.js', compatibility_date: '2026-12-01', workers_dev: true, vars: {KEY: key}, r2_buckets: [{binding: 'BUCKET', bucket_name: bucket, jurisdiction: jurisdiction(region)}],
      }))
      await wrangler(['deploy', '-c', join(dir, 'wrangler.json')], {account: account.id, cwd: dir})
      const url = workersUrl.replace(`//${lake}.`, `//${name}.`)
      let count = 0
      for (let tries = 0, finished = false; !finished; ) {
        const said = await fetch(`${url}/${key}`).then((r) => (r.ok ? r.json() : undefined), () => undefined)
        if (said) (finished = said.done), (count += said.count)
        else if (++tries > 60) throw new Refused(`${bucket} could not be emptied. Run this again.`)
        else await new Promise((resolve) => setTimeout(resolve, 2000))
      }
      return `Deleted ${some(count, 'image or file', 'images and files')}`
    })
  } finally {
    await wrangler(['delete', '--name', name, '--force'], {account: account.id, allowFailure: true})
    rmSync(dir, {recursive: true, force: true})
  }
}
