// What `cloudlake create` asks. Two questions, then everything that follows from
// the answers, to agree with or to change. Nothing here knows how a question looks.
import {HOST, zoneOf} from './domains.mjs'
import {folderProblem, freeName} from './project.mjs'
import {REGIONS} from './regions.mjs'
import {ask, choose, dim, show} from './ui.mjs'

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
 */
export async function flow({own = {}, workers, domains = [], used = [], person = '', email = '', here = {}, wrong}, it = {ask, choose, show}) {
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
  const address = ({id, host}) => `https://${host || `${id}.${workers}`}`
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
      const now = active.find(({name}) => given.host?.endsWith(`.${name}`))?.name ?? ''
      const zone = await it.choose('Which address should it have?', [
        ['', `${values().id}.${workers}`, 'works right away'],
        ...domains.map(({name, status}) => [name, `An address under ${name}`, status === 'active' ? 'you can also do this later' : 'not active at Cloudflare yet', status !== 'active']),
      ], {start: now})
      if (!zone) return void (given.host = '')
      const usual = used.includes(`cms.${zone}`) ? `${slug(values().title) || 'content'}.${zone}` : `cms.${zone}`
      // Somebody may paste it from a browser.
      const plain = (text) => text.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
      given.host = plain(await it.ask('Address', {start: now === zone ? given.host : usual, check: (text) => (plain(text).endsWith(`.${zone}`) ? checks.host(plain(text)) : `Enter an address under ${zone}, such as cms.${zone}`)}))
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
    const now = values()
    it.show(now.title, [
      ...(now.folder ? [['Folder', /^[./]/.test(now.folder) ? now.folder : `./${now.folder}`]] : []),
      ['Address', address(now)],
      ['Admin', now.email],
      ['Region', REGIONS.find(({code}) => code === now.region)?.title ?? now.region, dim('permanent')],
      ['Project ID', now.id, dim('permanent')],
    ])
    if (await it.choose('Create it?', [[true, 'Yes, create it'], [false, 'Change something first']], {start: true})) return now
    const field = await it.choose('What do you want to change?', [
      ['title', 'Name', now.title], ['start', 'Start with', STARTS[now.start][0]], ...(now.folder ? [['folder', 'Folder', now.folder]] : []),
      ['host', 'Address', 'use a domain of your own'], ['email', 'Admin', now.email], ['region', 'Region', 'where the content is stored'], ['id', 'Project ID', now.id], ['', 'Nothing'],
    ])
    await questions[field]?.()
  }
}

/** What to do with it, one thing after another. `does`: what each of them does; `dev` does not come back. */
export async function whatNow(things, it = {choose}) {
  const left = things.filter(Boolean)
  while (left.length) {
    const key = await it.choose('What now?', [...left.map(({key, label, hint}) => [key, label, hint]), ['', 'Nothing, I am done']], {start: left[0].key})
    if (!key) return
    const [thing] = left.splice(left.findIndex((one) => one.key === key), 1)
    if ((await thing.does()) === 'end') return 'end'
  }
}
