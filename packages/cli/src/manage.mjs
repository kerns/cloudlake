// The commands for a Cloudlake that exists: list, open, status, update, domain,
// people, keys, remove.
import {randomBytes} from 'node:crypto'
import {appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {cloudflare, wrangler} from './cloudflare.mjs'
import {recordOf} from './create.mjs'
import {VERSION, compare, deploy} from './deploy.mjs'
import {answers, attach, detach, inspect, studioHost, websiteHost, zones} from './domains.mjs'
import {call, connection, enter, introduce, lakes, linkFor, pick, pings, query, titlesOf, usable, which} from './lakes.mjs'
import {inGit, localProject, running} from './places.mjs'
import {REGIONS, jurisdiction} from './regions.mjs'
import {Refused, answer, ask, bold, browse, choose, dim, done, during, green, interactive, mode, note, red, say, sure, table, waiting, yellow} from './ui.mjs'

const shown = ({title, name, project, url, workersUrl, version, region, account, studio, website}) => ({...(title && {title}), name, project, url, workersUrl, dashboard: `${url}/admin`, studio: studio?.url ?? null, website: website?.url ?? null, version: version ?? null, region: region || 'auto', account: account.name})
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export const list = {
  help: `Lists every Cloudlake in the Cloudflare accounts that your login can use.`,
  async run() {
    const all = await lakes()
    if (!all.length) return answer([], 'You have no Cloudlake yet. To create one, run: npx cloudlake create')
    const titles = await titlesOf(all)
    const accounts = new Set(all.map(({account}) => account.id)).size > 1
    answer(all.map((one, n) => shown({...one, title: titles[n]})), table(all.map((one, n) => [
      bold(titles[n]), one.name, one.url, one.region || 'auto', one.version ? (compare(one.version, VERSION) < 0 ? yellow(`${one.version}, update to ${VERSION}`) : one.version) : yellow('no version, update'), ...(accounts ? [dim(one.account.name)] : []),
    ])))
  },
}

export const open = {
  help: `Opens the dashboard and signs you in as an admin. This works for anyone with write access
to its database at Cloudflare, without a password.

  npx cloudlake open
  npx cloudlake open --studio      Open the Studio
  npx cloudlake open --as <email>  Sign in as this admin
  npx cloudlake open --link        Print a link for a browser on another device. It signs in the
                                   first person who opens it and expires in 15 minutes.

  Over SSH, this command prints the link. Without a terminal, it prints only the address.
  To choose a new password, run: npx cloudlake people reset`,
  options: {as: {type: 'string'}, studio: {type: 'boolean'}, link: {type: 'boolean'}},
  async run({values: given}) {
    const lake = await pick()
    if (given.studio) {
      if (!lake.studio) throw new Refused(`${lake.name} has no Studio at Cloudflare. To publish one, run: npx cloudlake deploy <folder>`)
      return answer({url: lake.studio.url, opened: await browse(lake.studio.url)}, lake.studio.url)
    }
    const [title] = await titlesOf([lake])
    const {opened, who, url} = given.link ? {} : await enter(lake, {as: given.as})
    if (given.link || (!opened && interactive())) {
      const {who, link} = await linkFor(lake, given)
      answer({link, as: who.email}, `This link opens ${bold(title)} as ${who.email}. It works once and expires in 15 minutes:\n\n  ${link}\n`)
    } else answer({url, opened, as: who.email}, opened ? `${green('✓')} Opened ${bold(title)} as ${who.email}\n  ${dim(`To open it on another device, run: npx cloudlake open${which(lake)} --link`)}` : `The dashboard is at ${url}`)
    await introduce(lake.account)
  },
}

export const status = {
  help: `Shows what is online, what runs on this computer, and what to do next.`,
  async run() {
    const lake = await pick()
    const began = Date.now()
    const own = await pings(lake.url)
    const ms = Date.now() - began
    const up = own || (await pings(lake.workersUrl))
    // A file that asks the server nothing, so that looking does not fill the log.
    const online = (one) => one && fetch(`${one.url}/cloudlake-notices.txt`, {method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000)}).then(({status}) => status < 500, () => false)
    const theirs = Promise.all([online(lake.website), online(lake.studio)])
    const at = localProject(undefined, {inside: true})
    const local = at && [lake.url, lake.workersUrl].includes(at.address) ? {folder: at.folder, ...(await running(at.folder))} : undefined
    const {project} = await connection()
    const base = `/v1/projects/${project}`
    const [people, all, day, ai] = up ? await Promise.all([call(`${base}/members`), call('/v1/datasets'), call(`${base}/log/summary`), call(`${base}/ai`).catch(() => undefined)]) : []
    // Comments of the Studio have one of their own, which nobody has to look after.
    const datasets = all?.filter(({name}) => !all.some((one) => name === `${one.name}-comments`))
    const count = (key) => day?.hours.reduce((all, one) => all + one[key], 0) ?? 0
    const [requests, failed] = [count('count'), count('failed')]
    const [siteUp, studioUp] = await theirs
    const said = (works) => (works ? green('online') : red('does not respond'))
    const next = [
      !up && `It does not respond. To upload it again, run: npx cloudlake update${which(lake)}`,
      compare(lake.version, VERSION) < 0 && `To update it, run: npx cloudlake update${which(lake)}`,
      local && !local.pid && `To work on it on this computer, run: npx cloudlake dev`,
      failed > 0 && `To see the failed requests, run: npx cloudlake log --failed${which(lake)}`,
      !lake.studio && `It has no Studio at Cloudflare. To publish the one on your computer, run: npx cloudlake deploy <folder>${which(lake)}`,
      people?.length === 1 && `Only one person can sign in. To add someone, run: npx cloudlake people add${which(lake)}`,
    ].filter(Boolean)
    answer({...shown(lake), answers: up, address: own ? 'ready' : 'on its way', ms, people: people?.length, datasets: datasets?.map(({name, aclMode}) => ({name, aclMode})), lastDay: {requests, failed}, local: local ? {folder: local.folder, running: Boolean(local.pid), website: local.website ?? null, studio: local.studio ?? null} : null, ai: ai?.provider ? {provider: ai.provider, model: ai.model} : null, next}, `${table([
      [dim('Server'), `${lake.url}  ${own ? green(`online, ${ms} ms`) : up ? yellow('waiting for its certificate') : red('does not respond')}`],
      ...(lake.url === lake.workersUrl ? [] : [[dim('Also at'), lake.workersUrl]]),
      ...(lake.website ? [[dim('Website'), `${lake.website.url}  ${said(siteUp)}`]] : []),
      [dim('Studio'), lake.studio ? `${lake.studio.url}  ${said(studioUp)}` : 'none at Cloudflare'],
      ...(!local ? [] : local.pid ? [local.website, local.studio].filter(Boolean).map((url, n) => [dim(n ? '' : 'Locally'), `${url}  ${green('running')}`]) : [[dim('Locally'), 'not running']]),
      [dim('Version'), lake.version ?? 'unknown'],
      [dim('Region'), lake.region ? REGIONS.find(({code}) => code === lake.region)?.title ?? lake.region : 'Automatic'],
      [dim('Account'), lake.account.name],
      ...(up ? [
        [dim('Datasets'), datasets.map(({name, aclMode}) => `${name} (${aclMode})`).join(', ')],
        [dim('People'), String(people.length)],
        [dim('Last 24 h'), `${some(requests, 'request')}, ${failed ? red(`${failed} failed`) : 'none failed'}`],
        [dim('AI'), ai?.provider ? `${ai.model}, ${ai.days.find((one) => one.day === new Date().toISOString().slice(0, 10))?.requests ?? 0} of ${ai.limit} requests today` : `not set up${ai ? `. To set it up, run: npx cloudlake ai${which(lake)}` : ''}`],
      ] : []),
    ])}${next.length ? `\n\n${bold('Next')}\n${next.map((one) => `  ${one}`).join('\n')}` : ''}`)
  },
}

export const update = {
  help: `Updates a Cloudlake to version ${VERSION}, the version of this package. Your content, people,
secrets and addresses stay the same. It does not update your Studio.

  npx cloudlake@latest update
  npx cloudlake@latest update --all   Update every Cloudlake
  npx cloudlake update --check        Show what would be updated`,
  options: {all: {type: 'boolean'}, check: {type: 'boolean'}},
  async run({values: given}) {
    const chosen = given.all ? await lakes() : [await pick()]
    const results = []
    for (const lake of chosen) {
      const [from, way] = [lake.version ?? 'an earlier version', compare(lake.version, VERSION)]
      if (way > 0) {
        const text = `${lake.name} has ${lake.version}, which is newer than this package (${VERSION}). Run npx cloudlake@latest instead`
        if (!given.all) throw new Refused(text)
        note(text)
        results.push({name: lake.name, from: lake.version, to: lake.version, updated: false})
        continue
      }
      if (given.check) say(way < 0 ? `${bold(lake.name)}  ${from} to ${VERSION}` : `${bold(lake.name)}  already has ${VERSION}`)
      else {
        await during(`Updating ${lake.name}`, async (step) => {
          await deploy(lake, {step: (what) => step(`Updating ${lake.name}: ${what.toLowerCase()}`)})
          if (!(await answers(`${lake.workersUrl}/v1/ping`, 2))) throw new Refused(`${lake.workersUrl} does not respond after the update. Run this command again. If that does not help, the errors are in the Cloudflare dashboard, under ${lake.name}, Observability. Do not go back to the previous version there: it cannot read what this one changed.`)
          return `${bold(lake.name)}  ${way < 0 ? `updated from ${from} to ${VERSION}` : `uploaded ${VERSION} again`}`
        })
      }
      results.push({name: lake.name, from: lake.version ?? null, to: VERSION, updated: !given.check})
    }
    if (!given.check) for (const account of new Map(chosen.map((one) => [one.account.id, one.account])).values()) await introduce(account)
    if (!given.check) say(dim('Some requests can still reach the previous version for about a minute.'))
    if (mode.json) answer(results)
  },
}

export const domain = {
  help: `Connects your own domain. The domain has to be in the same Cloudflare account. Cloudflare
creates the DNS record and the certificate. The workers.dev address keeps working.

  npx cloudlake domain cms.example.com          Add this address
  npx cloudlake domain                          List the addresses
  npx cloudlake domain remove cms.example.com   Remove this address

  The Studio and the demo website at Cloudflare get an address too. With acme-cms.example.com,
  they get acme-studio.example.com and acme.example.com. With cms.example.com, they get
  cms-studio.example.com and cms-website.example.com.
  This command never replaces an address that is already in use.`,
  async run({positionals: [first, second]}) {
    const lake = await pick()
    const hostname = first === 'add' ? second : first
    if (hostname === 'remove') {
      if (!lake.domains.includes(second)) throw new Refused(`${lake.name} has no address "${second ?? ''}". Its addresses are: ${lake.domains.join(', ') || 'only workers.dev'}`, {code: 2})
      if (!(await sure(`Remove ${second} from ${lake.name}? Websites that use this address stop getting content.`, {start: false}))) throw new Refused('Nothing was changed.')
      await detach(lake.account, lake.name, second)
      if (lake.studio) await detach(lake.account, lake.studio.name, studioHost(second))
      if (lake.website) await detach(lake.account, lake.website.name, websiteHost(second))
      await introduce(lake.account)
      return answer({removed: second, url: lake.workersUrl}, `${green('✓')} Removed ${second}. ${lake.name} is at ${lake.domains.length > 1 ? `https://${lake.domains.find((one) => one !== second)}` : lake.workersUrl}`)
    }
    if (!hostname) return answer({url: lake.url, workersUrl: lake.workersUrl, domains: lake.domains}, [lake.url, ...lake.domains.slice(1).map((one) => `https://${one}`), ...(lake.url === lake.workersUrl ? [] : [lake.workersUrl])].join('\n'))
    const all = await zones(lake.account)
    const [url, studio, website] = [`https://${hostname}`, lake.studio && studioHost(hostname), lake.website && websiteHost(hostname)]
    // All of them are looked at before the first one is made.
    const wanted = [[lake.name, hostname], ...(studio ? [[lake.studio.name, studio]] : []), ...(website ? [[lake.website.name, website]] : [])]
    const found = await waiting('Checking that nobody uses the address', () => Promise.all(wanted.map(([worker, host]) => inspect(lake.account, worker, host, all))))
    const taken = found.find((one) => one.taken)
    if (taken) throw new Refused(`${taken.taken}\nCloudlake never replaces an address.`)
    const shared = found.find((one) => one.shared)
    if (shared && !(await sure(`${shared.shared} is a wildcard: every address there leads to another server. Nothing responds at ${wanted.map(([, host]) => host).join(', ')}. Use ${wanted.length > 1 ? 'them' : 'it'} for ${lake.name}?`))) throw new Refused('Nothing was changed.')
    await during(`Connecting ${hostname}`, async (step) => {
      for (const [worker, host] of wanted) await attach(lake.account, worker, host, all)
      step('Waiting for the certificate')
      return (await answers(`${url}/v1/ping`)) ? `${url} is ready` : `${url} is waiting for its certificate, which can take several minutes. ${lake.workersUrl} keeps working.`
    })
    await introduce(lake.account)
    if (website) {
      await allow(`https://${website}`, false)
      note(`The website is also at https://${website}. Its Preview in the Studio still uses ${lake.website.url}`)
    }
    if (studio) {
      await allow(`https://${studio}`)
      note(`The Studio is also at https://${studio}, but it still uses ${lake.url}. To change that, publish it again: npx cloudlake deploy <folder>${which(lake)}`)
    }
    say(`\nCode that uses the old address keeps working. To change the code, run: npx cloudlake connect${which(lake)}`)
    if (mode.json) answer({url, workersUrl: lake.workersUrl, studio: studio ? `https://${studio}` : null, website: website ? `https://${website}` : null})
  },
}

/** Lets a website or Studio read the API from a browser, and with credentials also sign people in here. */
export async function allow(origin, allowCredentials = true) {
  const {project} = await connection()
  const path = `/v1/projects/${project}/cors`
  if ((await call(path)).some((one) => one.origin === origin && (one.allowCredentials || !allowCredentials))) return false
  await call(path, 'POST', {origin, allowCredentials})
  return true
}

const ROLES = {admin: 'administrator', administrator: 'administrator', editor: 'editor', viewer: 'viewer'}
const roleOf = (role) => ROLES[role] ?? (() => { throw new Refused('The role is admin, editor or viewer.', {code: 2}) })()
const plain = (role) => (role === 'administrator' ? 'admin' : role)

export const people = {
  help: `Manages who can sign in to the Studio and the dashboard.

  npx cloudlake people                                List everyone
  npx cloudlake people add anna@example.com --role editor --name "Anna Holm"
  npx cloudlake people role anna@example.com admin    Change someone's role
  npx cloudlake people reset anna@example.com         Create a link for a new password
  npx cloudlake people reset                          Choose a new password for yourself
  npx cloudlake people remove anna@example.com

  The roles are admin, editor and viewer. A role applies to all datasets.
  "add" and "reset" print a link to send to that person. It works once and expires in 3 days.`,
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
      const email = who ?? (await ask('Email address', {flag: 'the email address: people add <email>'}))
      const name = given.name ?? (await ask('Name', {flag: '--name', start: email.split('@')[0]}))
      const role = roleOf(given.role ?? (await choose('Which role?', [['editor', 'Editor', 'edits and publishes content'], ['admin', 'Admin', 'also manages people, API tokens and datasets'], ['viewer', 'Viewer', 'reads content']], {flag: '--role'})))
      const {invitation} = await call(base, 'POST', {name, email, role})
      return answer({email, role: plain(role), link: link(invitation)}, `${green('✓')} ${name} is ${plain(role) === 'viewer' ? 'a' : 'an'} ${plain(role)}. Send them this link. It works once and expires in 3 days:\n\n  ${link(invitation)}\n`)
    }
    if (!['role', 'reset', 'remove'].includes(action) || (!who && action !== 'reset')) throw new Refused(this.help, {code: 2})
    const all = await call(base)
    const me = action === 'reset' && its ? (await call('/v1/users/me')).id : undefined
    const one = all.find(({email, id}) => (who ? email.toLowerCase() === who.toLowerCase() || id === who : id === me))
    if (!one) throw new Refused(`${who ? `Nobody has the address ${who}` : 'Add an email address: people reset <email>'}. The addresses are: ${all.map(({email}) => email).join(', ')}`)
    if (action === 'role') {
      const role = roleOf(more)
      await call(`${base}/${one.id}`, 'PATCH', {role})
      return answer({email: one.email, role: plain(role)}, `${green('✓')} ${one.name} is now ${plain(role) === 'viewer' ? 'a' : 'an'} ${plain(role)}`)
    }
    if (!(await sure(action === 'remove' ? `Remove ${one.name}? This signs them out everywhere. Their content stays.` : `Reset the password of ${one.name}? The current password stops working and they are signed out everywhere.`))) throw new Refused('Nothing was changed.')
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
        return answer({email: one.email, opened, ...(link && {link})}, opened ? `${green('✓')} Opened your browser. Choose a new password for ${one.email} there` : `Open this link to choose a new password for ${one.email}. It works once and expires in 15 minutes:\n\n  ${link}\n`)
      }
      const code = randomBytes(32).toString('base64url')
      const {createHash} = await import('node:crypto')
      await query(its, 'INSERT INTO login_codes (hash, user_id, project_id, expires_at) VALUES (?, ?, ?, ?)', [createHash('sha256').update(code).digest('hex'), one.id, project, Date.now() + 3 * 86_400_000])
      return answer({email: one.email, link: link(code)}, `Send ${one.name} this link. It works once and expires in 3 days:\n\n  ${link(code)}\n`)
    }
    const {invitation} = await call(`${base}/${one.id}/password`, 'PUT', {})
    return answer({email: one.email, link: link(invitation)}, `Send ${one.name} this link. It works once and expires in 3 days:\n\n  ${link(invitation)}\n`)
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
  help: `Manages API tokens for websites and other programs.

  npx cloudlake keys                                                  List all tokens
  npx cloudlake keys create "Website" --role viewer --to .env.local   Create a token
  npx cloudlake keys revoke "Website"                                 Delete a token

  --role <role>   viewer, editor or admin. The default is viewer.
  --to <file>     Write the token to this file instead of printing it.
  --as <name>     The name of the setting in that file. The default is CLOUDLAKE_TOKEN.`,
  options: {role: {type: 'string', default: 'viewer'}, to: {type: 'string'}, as: {type: 'string', default: 'CLOUDLAKE_TOKEN'}},
  async run({values: given, positionals: [action = 'list', label]}) {
    const {project} = await connection()
    const base = `/v1/projects/${project}/tokens`
    const all = await call(base)
    if (action === 'list') return answer(all.map(({id, label, roles, createdAt}) => ({id, label, role: plain(roles[0].name), createdAt})), all.length ? table(all.map((one) => [bold(one.label), plain(one.roles[0].name), dim(one.createdAt.slice(0, 10))])) : 'There are no API tokens yet.')
    if (!label || !['create', 'revoke'].includes(action)) throw new Refused(this.help, {code: 2})
    if (action === 'create') {
      const {key} = await call(base, 'POST', {label, roleName: roleOf(given.role)})
      if (!given.to) return answer({label, token: key}, `${green('✓')} Created the token "${label}". Copy it now, because it is not shown again:\n\n  ${key}\n`)
      setting(given.to, given.as, key)
      if (inGit(given.to)) note(`Git does not ignore ${given.to}, and the token is a secret. Add the file to .gitignore before you commit.`)
      return answer({label, file: given.to, setting: given.as}, `${green('✓')} Wrote ${given.as} to ${given.to}`)
    }
    const one = all.find((it) => it.id === label || it.label === label)
    if (!one) throw new Refused(`There is no token "${label}". The tokens are: ${all.map((it) => it.label).join(', ') || 'none'}`)
    if (!(await sure(`Revoke "${one.label}"? Programs that use it lose access right away.`))) throw new Refused('Nothing was changed.')
    await call(`${base}/${one.id}`, 'DELETE')
    answer({label: one.label, revoked: true}, `${green('✓')} Revoked "${one.label}"`)
  },
}

export const remove = {
  help: `Deletes a Cloudlake with all its documents, history, people, images, files, and its Studio
and demo website at Cloudflare. You cannot undo this. To keep a copy, run "npx cloudlake export" first.

  npx cloudlake remove -c <id>                 Asks you to type the project ID
  npx cloudlake remove -c <id> --confirm <id>  Does not ask`,
  options: {confirm: {type: 'string'}},
  async run({values: given}) {
    if (!process.env.CLOUDLAKE && !interactive()) throw new Refused('Add -c <id> to say which Cloudlake to delete.', {code: 2, missing: '-c'})
    const lake = await pick()
    const {name, account, bucket, database, region} = lake
    const users = await query(lake, 'SELECT count(*) AS n FROM users').then(([{n}]) => n, () => undefined)
    say(`\nThis permanently deletes from ${account.name}:\n  ${table([
      ['Server', `${name}  ${lake.url}`], ...(lake.studio ? [['Studio', lake.studio.name]] : []), ...(lake.website ? [['Website', lake.website.name]] : []), ['Database', `people, tokens, settings${users ? `, ${some(users, 'person', 'people')}` : ''}`], ['Files', bucket],
    ]).replaceAll('\n', '\n  ')}\n`)
    const typed = given.confirm ?? (await ask(`Type ${name} to confirm`, {flag: '--confirm <id>'}))
    if (typed !== name) throw new Refused('Nothing was deleted.')
    const gone = /not (?:exist|found)|couldn't find|10007|10006/i
    const drop = (what, args) => during(`Deleting ${what}`, async () => {
      const {ok, output} = await wrangler(args, {account: account.id, allowFailure: true})
      if (!ok && !gone.test(output)) throw new Refused(`${what} could not be deleted:\n${output}\nRun this command again.`)
      return `Deleted ${what}`
    })
    const inside = jurisdiction(region) ? ['--jurisdiction', region] : []
    // The server goes last: without it, nothing would find the rest.
    if (lake.studio) await drop('the Studio', ['delete', '--name', lake.studio.name, '--force'])
    if (lake.website) await drop('the website', ['delete', '--name', lake.website.name, '--force'])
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
    answer({name, removed: true}, `Deleted ${bold(name)}`)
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
        else if (++tries > 60) throw new Refused(`${bucket} could not be emptied. Run this command again.`)
        else await new Promise((resolve) => setTimeout(resolve, 2000))
      }
      return `Deleted ${some(count, 'image or file', 'images and files')}`
    })
  } finally {
    await wrangler(['delete', '--name', name, '--force'], {account: account.id, allowFailure: true})
    rmSync(dir, {recursive: true, force: true})
  }
}
