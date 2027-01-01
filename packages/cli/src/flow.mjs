// What `cloudlake create` asks. Two questions, and a third for who has a domain at Cloudflare; then everything that follows from
// the answers, to agree with or to change. Nothing here knows how a question looks.
import {HOST, resembles, serverHost, studioHost, websiteHost, zoneOf} from './domains.mjs'
import {folderProblem, freeName} from './project.mjs'
import {REGIONS} from './regions.mjs'
import {ask, choose, cut, dim, green, note, show, sure} from './ui.mjs'

const EXAMPLE = 'Acme Website'
const EMAIL = /^[^\s@]+@[^\s@]+$/
// What Unicode does not take apart into a letter and its mark.
const LETTERS = {ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ð: 'd', þ: 'th', ł: 'l', đ: 'd', ı: 'i'}
const slug = (text) => text.toLowerCase().replace(/['’]/g, '').replace(/[øæœßðþłđı]/g, (one) => LETTERS[one]).normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 40).replace(/-+$/, '')
/** A project ID from a name that people read. `wrong` says what is not possible with one; then it gets a number. */
export function idFrom(title, wrong = () => undefined) {
  if (!title.trim()) return ''
  const made = slug(title)
  // The ending keeps it apart from the website's own Worker, which often has the name of the project.
  const start = made.includes('cloudlake') ? made : made ? `${made.slice(0, 30).replace(/-+$/, '')}-cloudlake` : 'cloudlake'
  for (let n = 1; n < 100; n++) {
    const id = n === 1 ? start : `${start.slice(0, 39)}-${n}`
    if (!wrong(id)) return id
  }
  return start
}

const STARTS = {
  demo: ['A demo website and a Studio', 'best for a first look'],
  studio: ['Only a Studio', 'to write and edit content'],
  none: ['Only the backend', 'for a website or Studio you already have'],
}

/**
 * `own`: what was given as options or answered before.
 * `workers`: the workers.dev name of the account. `domains`: its zones. `used`: addresses of other Cloudlakes.
 * `here`: what the current folder is. `wrong(id)`: what is not possible with a project ID.
 * `free(hosts, id)`: what is at these addresses already, as `inspect` says it.
 */
export async function flow({own = {}, workers, domains = [], used = [], person = '', email = '', here = {}, wrong, free = async () => []}, it = {ask, choose, show, note, sure}) {
  const given = {...own}
  const active = domains.filter(({status}) => status === 'active')
  // Somebody in the folder of their website wants to connect that.
  const starts = Object.entries(STARTS).map(([value, [label, hint]]) => [value, label, value === 'none' && here.uses ? 'for the project in this folder' : hint])
  if (here.uses) starts.unshift(starts.pop())
  const values = () => {
    const title = given.title ?? ''
    const start = given.start ?? starts[0][0]
    return {
      title, start, id: given.id ?? idFrom(title, wrong), host: given.host ?? '', region: given.region ?? '', email: given.email ?? email, person: given.person ?? person,
      folder: start === 'none' ? undefined : given.folder ?? freeName(start === 'studio' && here.packages ? 'studio' : slug(title) || 'my-project'),
    }
  }
  // With the demo, all three get an address of their own.
  const places = ({start, id, host}) => {
    const at = (own, ending = '') => `https://${host ? own(host) : `${id}${ending}.${workers}`}`
    return start === 'demo' ? [['Website', at(websiteHost, '-website')], ['Studio', at(studioHost, '-studio')], ['Dashboard', `${at((one) => one)}/admin`]] : [['Address', at((one) => one)]]
  }
  const like = resembles(workers?.replace(/\.workers\.dev$/, ''), domains)
  let seen
  /** Whether nothing is at these addresses. Somebody has to agree when that is not quite certain. */
  const vacant = async ({start, host, id}) => {
    const hosts = [host, ...(start === 'none' ? [] : [studioHost(host)]), ...(start === 'demo' ? [websiteHost(host)] : [])]
    if (seen === hosts.join()) return true
    const found = await free(hosts, id)
    const taken = found.find((one) => one.taken)
    if (taken) return void it.note(`${taken.taken}\nCloudlake never replaces an address.`)
    const shared = found.find((one) => one.shared)
    if (shared) {
      it.note(`${shared.shared} is a wildcard that leads to another server. That server has nothing at:\n${hosts.toReversed().map((one) => `  ${one}`).join('\n')}`)
      if (!(await it.sure(`Use ${hosts.length > 1 ? 'them' : 'it'} for this project?`, {no: 'No, another address'}))) return
    }
    seen = hosts.join()
    return true
  }
  const checks = {
    title: (text) => (!text ? `Enter a name, such as ${EXAMPLE}` : text.length > 100 ? 'Use at most 100 characters' : undefined),
    id: wrong,
    email: (text) => (EMAIL.test(text) ? undefined : 'Enter an email address'),
    folder: folderProblem,
    host(text) {
      if (!text) return
      if (!HOST.test(text)) return 'Enter an address such as cms.example.com'
      if (used.includes(text)) return 'Another Cloudlake uses this address'
      try {
        zoneOf(text, domains)
      } catch (error) {
        return error.message.split('\n')[0]
      }
    },
  }

  const questions = {
    title: async () => (given.title = await it.ask('What is your project called?', {flag: '--name', start: given.title, hint: EXAMPLE, check: checks.title})),
    start: async () => (given.start = await it.choose('What do you want to start with?', starts, {start: values().start})),
    async id() {
      given.id = (await it.ask('Project ID, for your code. You cannot change it later', {flag: '--id', start: values().id, check: (text) => checks.id(text)})).toLowerCase()
    },
    folder: async () => (given.folder = (await it.ask('Folder', {start: values().folder, check: checks.folder})).replace(/^\.\/(?=.)/, '')),
    async host() {
      const names = active.map(({name}) => name)
      const now = names.find((name) => given.host?.endsWith(`.${name}`)) ?? ''
      if (like && given.host === undefined) it.note(`Chrome can mistake ${workers} for a fake ${like} and warn people who visit it. An address under your own domain avoids that.`)
      const own = await it.choose('Which address should it have?', [
        [false, 'A free one from Cloudflare', workers],
        [true, 'One under your own domain', names.length ? `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` or ${names.length - 2} more` : ''}` : 'no domain in this account is active', !names.length],
      ], {start: Boolean(now || (given.host === undefined && like && names.length))})
      if (!own) return void (given.host = '')
      const zone = domains.length === 1 ? names[0] : await it.choose('Which domain?', domains.map(({name, status}) => [name, name, status === 'active' ? undefined : 'not active at Cloudflare yet', status !== 'active']), {start: now || names.find((name) => name === like) || names[0]})
      const demo = values().start === 'demo'
      const usual = demo ? `${slug(values().title) || 'demo'}.${zone}` : used.includes(`cms.${zone}`) ? `${slug(values().title) || 'content'}-cms.${zone}` : `cms.${zone}`
      // Somebody may paste it from a browser.
      const plain = (text) => text.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
      const host = (text) => (demo && HOST.test(plain(text)) ? serverHost(plain(text)) : plain(text))
      const before = now === zone ? (demo ? websiteHost(given.host) : given.host) : undefined
      for (let start = before ?? usual; ; ) {
        start = plain(await it.ask(demo ? 'Address of the website. The Studio and the dashboard go next to it' : 'Address of the backend', {
          start, check: (text) => (plain(text) === zone ? `${zone} itself stays with your main website. Use a name in front of it` : plain(text).endsWith(`.${zone}`) ? checks.host(host(text)) : `Enter an address under ${zone}, such as ${usual}`),
        }))
        if (await vacant({...values(), host: host(start)})) return void (given.host = host(start))
      }
    },
    region: async () => (given.region = await it.choose('Where should Cloudflare store the content? You cannot change it later', REGIONS.map(({code, title}) => [code, title, code ? undefined : 'recommended']), {start: values().region})),
    async email() {
      given.email = await it.ask('Your email address, for signing in', {flag: '--email', start: values().email, check: checks.email})
      given.person = await it.ask('Your name, as other editors see it', {start: values().person || given.email.split('@')[0]})
    },
  }

  if (checks.title(values().title)) await questions.title()
  if (given.start === undefined) await questions.start()
  for (;;) {
    // What cannot be as it is, for example an ID that is taken, is asked before anything else.
    for (const field of ['id', 'email', 'host', 'folder']) if (values()[field] !== undefined && checks[field](values()[field])) await questions[field]()
    if (given.host === undefined && active.length) await questions.host()
    // With another start there can be more addresses than were looked at.
    while (values().host && !(await vacant(values()))) await questions.host()
    const now = values()
    const region = REGIONS.find(({code}) => code === now.region)?.title ?? now.region
    it.show(now.title, [
      ...(now.folder ? [['Folder', /^[./]/.test(now.folder) ? now.folder : `./${now.folder}`]] : []),
      ...places(now),
      ['Admin', now.email],
      ['Region', region, dim('permanent')],
      ['Project ID', now.id, dim('permanent')],
    ])
    if (await it.choose('Create it?', [[true, 'Yes, create it'], [false, 'Change something first']], {start: true})) return now
    // What it is now, on every line: a hint is only seen on the line somebody is at.
    const line = (key, label, value) => [key, `${label.padEnd(12)}${dim(cut(value, 50))}`]
    const field = await it.choose('What do you want to change?', [
      line('title', 'Name', now.title), line('start', 'Start with', STARTS[now.start][0]), ...(now.folder ? [line('folder', 'Folder', now.folder)] : []),
      line('host', 'Address', now.host || 'workers.dev'), line('email', 'Admin', now.email), line('region', 'Region', region), line('id', 'Project ID', now.id), ['', 'Nothing'],
    ])
    await questions[field]?.()
  }
}

/**
 * What to do with it, one thing after another. All of them stay, so that
 * somebody can do one again; a tick says which are done. `does` returns false
 * when it did not work.
 */
export async function whatNow(things, it = {choose}) {
  const all = things.filter(Boolean)
  const did = new Set()
  for (;;) {
    const next = all.find(({key}) => !did.has(key))?.key ?? ''
    const key = await it.choose(did.size ? 'What next?' : 'What now?', [...all.map(({key, label, hint}) => [key, did.has(key) ? `${label} ${green('✓')}` : label, hint]), ['', 'Nothing, I am done']], {start: next})
    if (!key) return
    if ((await all.find((one) => one.key === key).does()) !== false) did.add(key)
  }
}
