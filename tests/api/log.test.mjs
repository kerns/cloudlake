// The log: what was asked and sent, without anything that opens a door.
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {V, act, adminToken, administrator, api, call, deployed, freshDataset, listen, mutate, project, query, root, signIn, studio, until} from '../support/api.mjs'

let ds
let token
beforeAll(async () => {
  token = await adminToken()
  ds = await freshDataset()
})
afterAll(() => ds?.drop())

const log = async (search = '', as = token) => call(`/v1/projects/${project}/log${search}`, {token: as})
/** Waits until `text` is in the log; the lines that have it. */
const lines = (text, search = '', ready = (found) => found.length > 0) =>
  until(async () => {
    const {json} = await log(`?text=${encodeURIComponent(text)}${search}`)
    return ready(json.lines) && json.lines
  }, 20_000)
const mark = () => crypto.randomUUID().slice(0, 13)

describe('a request in the log', () => {
  it('says what was asked, by which website, and how it went', async () => {
    const tag = `news.${mark()}`
    const text = '*[_type == "post" && slug.current == $slug][0]'
    const {status} = await call(`/${V}/data/query/${ds.name}?query=${encodeURIComponent(text)}&$slug=${encodeURIComponent('"lake"')}&tag=${tag}&perspective=published`, {headers: {origin: studio}})
    expect(status).toBe(200)
    const [line, ...more] = await lines(tag)
    expect(more).toEqual([])
    expect(line).toMatchObject({kind: 'read', method: 'GET', status: 200, dataset: ds.name, query: text, params: {slug: 'lake'}, perspective: 'published', from: studio, tag, program: 'node', path: `/${V}/data/query/${ds.name}`})
    expect(line.ms).toBeGreaterThanOrEqual(0)
    expect(Math.abs(Date.now() - Date.parse(line.time))).toBeLessThan(120_000)
    expect(line).not.toHaveProperty('who')
    expect(line).not.toHaveProperty('blocked')
  })

  it('has the query of a POST, and who is signed in', async () => {
    const word = mark()
    await call(`/${V}/data/query/${ds.name}?$more=1`, {method: 'POST', token, body: {query: `*[title == $word]`, params: {word}}})
    const [line] = await lines(word)
    expect(line).toMatchObject({method: 'POST', query: '*[title == $word]', params: {word, more: 1}, who: {type: 'user', name: (await call('/v1/users/me', {token})).json.name}})
  })

  it('names the documents that changed', async () => {
    const id = `doc-${mark()}`
    await mutate(ds.name, token, [{create: {_id: `drafts.${id}`, _type: 'page', title: 'Not for the log'}}])
    await act(ds.name, token, {actionType: 'sanity.action.document.publish', draftId: `drafts.${id}`, publishedId: id})
    const found = await lines(id, '&kind=change', (all) => all.length === 2)
    expect(found.map(({documents, changed}) => [documents.toSorted(), changed])).toEqual([[[id, `drafts.${id}`].toSorted(), 2], [[`drafts.${id}`], 1]])
    expect(JSON.stringify(found)).not.toContain('Not for the log')
    // It is for the log only.
    const answer = await mutate(ds.name, token, [{patch: {id, set: {title: 'x'}}}])
    expect(answer.headers.get('x-changed')).toBeNull()
  })

  it('says why it was refused', async () => {
    const word = mark()
    const answer = await query(ds.name, `*[title == "${word}"`)
    expect(answer.status).toBe(400)
    // The answer itself is whole.
    expect(answer.json.error.description).toBeTruthy()
    const [line] = await lines(word, '&failed=true')
    expect(line).toMatchObject({kind: 'read', status: 400, error: answer.json.error.description})
  })

  it('does not count it as a failure that nobody is signed in yet', async () => {
    const tag = `studio.${mark()}`
    expect((await call(`/${V}/users/me?tag=${tag}`, {headers: {authorization: 'Bearer cls_unknown'}})).status).toBe(401)
    expect(await lines(tag)).toMatchObject([{status: 401}])
    expect((await log(`?text=${tag}&failed=true`)).json.lines).toEqual([])
  })

  it('shows a website that is not on the list', async () => {
    const origin = `https://test-${mark()}.example.com`
    await call(`/${V}/data/query/${ds.name}?query=1`, {headers: {origin}})
    await call(`/${V}/data/mutate/${ds.name}`, {method: 'OPTIONS', headers: {origin, 'access-control-request-method': 'POST'}})
    const all = await lines('', `&failed=true&from=${encodeURIComponent(origin)}`, (some) => some.length === 2)
    expect(all.map(({method, blocked}) => [method, blocked]).toSorted()).toEqual([['GET', true], ['OPTIONS', true]])
    const only = await lines('', '&blocked=true')
    expect(only.filter(({from}) => from === origin)).toHaveLength(2)
    expect(only.every(({blocked}) => blocked)).toBe(true)
    // A question that was answered with yes is not worth a line.
    const tag = mark()
    await call(`/${V}/data/query/${ds.name}?tag=${tag}`, {method: 'OPTIONS', headers: {origin: studio, 'access-control-request-method': 'GET'}})
    await call(`/${V}/data/query/${ds.name}?tag=${tag}&query=1`, {headers: {origin: studio}})
    expect(await lines(tag)).toHaveLength(1)
  })

  it('has pictures, and live updates that begin', async () => {
    const name = mark()
    await call(`/images/${project}/${ds.name}/${name}-1x1.png?w=100`)
    expect((await lines(name))[0]).toMatchObject({kind: 'file', status: 404, path: `/images/${project}/${ds.name}/${name}-1x1.png?w=100`})
    const word = mark()
    const stream = listen(ds.name, `*[title == "${word}"]`, {token})
    await stream.opened
    expect((await lines(word))[0]).toMatchObject({kind: 'live', status: 200})
    stream.close()
  })
})

it('a visitor who does not wait for the answer is in the log too', async () => {
  const tag = mark()
  const letters = 'abcdefghij'.repeat(90)
  const slow = (n) => `/${V}/data/query/${ds.name}?tag=${tag}&query=${encodeURIComponent(`count(string::split("${letters}", "")[count(string::split("${letters}", "")[@ == ^]) > ${n}])`)}`
  const begun = Date.now()
  expect((await call(slow(0), {token})).status).toBe(200)
  await call(slow(1), {token})
  const whole = (Date.now() - begun) / 2
  let left = 0
  for (let n = 2; n < 8; n++) await call(slow(n), {token, signal: AbortSignal.timeout(Math.round(whole * 0.7))}).catch(() => left++)
  expect(left).toBeGreaterThan(0)
  await lines(tag, '', (all) => all.length === 8)
})

describe('what the log leaves out', () => {
  it('keys, passwords, sign-in codes and network addresses', async () => {
    const tag = mark()
    const made = (await call(`/v1/projects/${project}/tokens`, {method: 'POST', token, body: {label: `Test ${tag}`, roleName: 'viewer'}})).json
    // Cloudflare writes the real address there, and refuses anybody else who does.
    const headers = deployed ? {} : {'cf-connecting-ip': '203.0.113.9'}
    try {
      const search = `&$previewSecret=${encodeURIComponent('"open sesame"')}&$other=${encodeURIComponent(JSON.stringify(made.key))}&tag=${tag}&token=${made.key}`
      expect((await call(`/${V}/data/query/${ds.name}?query=${encodeURIComponent(`*[a == "${made.key}"]`)}${search}`, {token: made.key, headers})).status).toBe(200)
      const [line] = await lines(tag)
      expect(line).toMatchObject({params: {previewSecret: '(hidden)', other: 'clt_…'}, query: '*[a == "clt_…"]', who: {type: 'token', name: `Test ${tag}`}})
      const text = JSON.stringify(line)
      for (const secret of [made.key, 'open sesame', '203.0.113.9']) expect(text).not.toContain(secret)
      // No address of any kind, in this line or another.
      const all = JSON.stringify((await log('?limit=1000')).json.lines.filter(({webhook}) => !webhook))
      expect(all).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b|\b([0-9a-f]{1,4}:){4,}/i)
    } finally {
      await call(`/v1/projects/${project}/tokens/${made.id}`, {method: 'DELETE', token})
    }
  })

  it('keys and secrets in odd places', async () => {
    const key = `clt_${'x9_-'.repeat(11)}`
    const word = mark()
    await call(`/images/${project}/${ds.name}/${word}-1x1.png?w=5&authorization=Bearer%20${key}&token=plain-secret`)
    expect((await lines(word))[0].path).toBe(`/images/${project}/${ds.name}/${word}-1x1.png?w=5`)
    const tag = mark()
    const params = {line: `a\n${key}`, joined: `x_${key}`, deep: {list: [{token: 'plain-secret'}]}, [`name ${key}`]: 1}
    await call(`/${V}/data/query/${ds.name}?tag=${tag}`, {method: 'POST', body: {query: `"${key}"`, params}})
    const [line] = await lines(tag)
    expect(line.params).toMatchObject({line: 'a\nclt_…', joined: 'x_clt_…', deep: {list: [{token: '(hidden)'}]}})
    expect(JSON.stringify(line)).not.toMatch(/x9_-|plain-secret/)
  })

  it('content, also when a change is refused', async () => {
    for (const mutations of [
      [{patch: {id: `a-${mark()}`, set: 'CONTENT one'}}], [{patch: {id: 'a', diffMatchPatch: {title: '@@ CONTENT two'}}}],
      [{create: {_id: 'b', _type: 'page', to: {_type: 'reference', _ref: 'CONTENT-three'}}}], 'CONTENT four',
    ]) expect((await mutate(ds.name, token, mutations)).status).toBeGreaterThanOrEqual(400)
    const found = (await lines(ds.name, '&kind=change&failed=true', (all) => all.filter(({method}) => method === 'POST').length >= 4)).filter(({method}) => method === 'POST')
    for (const {error} of found) expect(error).toBeTruthy()
    expect(JSON.stringify(found)).not.toContain('CONTENT')
  })

  it('nothing that takes long to look through', async () => {
    const took = async (ref) => {
      const begun = Date.now()
      expect((await mutate(ds.name, token, [{create: {_type: 'page', to: {_type: 'reference', _ref: ref}}}])).status).toBeGreaterThanOrEqual(400)
      return Date.now() - begun
    }
    await took('x')
    // Quotes that never close; this took 3 seconds and more.
    expect(await took(`${'\\"'.repeat(60_000)}\\`)).toBeLessThan(2_000)
  })

  it('what could steer a terminal, however much there is of it', async () => {
    const tag = mark()
    const {status} = await call(`/${V}/data/query/${ds.name}?tag=${tag}`, {method: 'POST', body: {query: `"\u001b]0;owned\u0007\u009b2J\u202e${'\u0001'.repeat(1_000_000)}"`, params: {a: 'b'.repeat(200_000)}}})
    expect(status).toBeLessThan(500)
    const [line] = await lines(tag)
    expect(line.query).toMatch(/^"\ufffd]0;owned\ufffd\ufffd2J\ufffd+…$/)
    expect(line.query.length).toBeLessThan(4_100)
    expect(line.params).toBe('(too long)')
  })

  it('the address somebody typed to sign in', async () => {
    const email = `nobody-${mark()}@example.com`
    const begun = new Date().toISOString()
    await expect(signIn({email, password: 'wrong wrong wrong'})).rejects.toMatchObject({status: 401})
    await signIn(await administrator())
    // Other tests sign in too, and lines arrive a moment after the answer.
    const mine = (all) => all.filter(({time}) => time >= begun)
    const found = mine(await lines('/auth/login', '&kind=signin&limit=20', (all) => mine(all).some(({who}) => who) && mine(all).some(({error}) => error)))
    expect(found.find(({error}) => error)).toMatchObject({status: 401, error: 'The email or password is wrong'})
    expect(JSON.stringify(found)).not.toContain(email)
    expect((await log(`?text=${email}`)).json.lines).toEqual([])
    expect((await log('?text=sid%3D')).json.lines).toEqual([])
  })

  it('itself', async () => {
    // This test alone has read it dozens of times.
    const reads = (await log('?text=/log&kind=other&limit=1000')).json.lines.filter(({path}) => path.endsWith('/log'))
    expect(reads.filter(({status}) => status < 400)).toEqual([])
    // Somebody who may not is there, and nobody can keep out by looking like the dashboard.
    const tag = mark()
    expect((await call(`/v1/projects/${project}/log?tag=${tag}`, {headers: {'sec-fetch-site': 'same-origin'}})).status).toBe(401)
    expect((await lines(tag))[0]).toMatchObject({status: 401, path: `/v1/projects/${project}/log`})
    const made = (await call(`/v1/projects/${project}/tokens`, {method: 'POST', token, body: {label: `Test ${tag}`, roleName: 'administrator'}})).json
    const members = (search, as) => call(`/v1/projects/${project}/members?tag=${search}`, {token: as, headers: {'sec-fetch-site': 'same-origin'}})
    // The dashboard also counts documents.
    const count = (search, as) => call(`/${V}/data/query/${ds.name}?query=count(*)&tag=${search}`, {token: as, headers: {'sec-fetch-site': 'same-origin'}})
    for (const ask of [members, count]) {
      await ask(`${tag}-user`, token)
      await ask(`${tag}-key`, made.key)
    }
    await call(`/v1/projects/${project}/tokens/${made.id}`, {method: 'DELETE', token})
    const keys = await lines(`${tag}-key`, '', (all) => all.length === 2)
    expect(keys.map(({kind, who}) => `${kind} ${who.type}`).sort()).toEqual(['other token', 'read token'])
    expect((await log(`?text=${tag}-user`)).json.lines).toEqual([])
  })
})

describe('the last 24 hours', () => {
  const summary = async (as = token) => call(`/v1/projects/${project}/log/summary`, {token: as})
  const sums = ({hours}) => ['count', 'failed', 'cached'].map((key) => hours.reduce((sum, hour) => sum + hour[key], 0))

  it('has every hour, counts what is asked and what is refused, and how long it took', async () => {
    const {json: before} = await summary()
    expect(before.hours).toHaveLength(24)
    const starts = before.hours.map(({time}) => Date.parse(time))
    expect(starts.every((time, n) => time % 3_600_000 === 0 && (n === 0 || time - starts[n - 1] === 3_600_000))).toBe(true)
    expect(Date.now() - starts.at(-1)).toBeLessThan(3_600_000 + 5_000)
    const word = mark()
    for (let n = 0; n < 3; n++) await query(ds.name, `"${word} ${n}"`)
    await query(ds.name, `*[title == "${word}"`)
    await lines(word, '', (found) => found.length === 4)
    const {json: after} = await summary()
    const [count, failed, cached] = sums(after).map((sum, n) => sum - sums(before)[n])
    // Other tests may ask at the same time.
    expect(count).toBeGreaterThanOrEqual(4)
    expect(failed).toBeGreaterThanOrEqual(1)
    expect(cached).toBeGreaterThanOrEqual(0)
    expect(after.median).toBeGreaterThan(0)
    expect(after.p95).toBeGreaterThanOrEqual(after.median)
  })

  it('is for administrators, and looking at it is not in the log', async () => {
    expect((await call(`/v1/projects/${project}/log/summary`)).status).toBe(401)
    await summary()
    await new Promise((done) => setTimeout(done, 4_000))
    const {json} = await log('?text=/log/summary')
    expect(json.lines.filter(({status}) => status < 400)).toEqual([])
  })
})

it('what robots try is not in it, a wrong address of a website is', async () => {
  const [robot, own] = [mark(), mark()]
  expect((await call(`/wp-login.php/${robot}`)).status).toBe(404)
  expect((await call(`/${V}/nothing/${own}`)).status).toBe(404)
  await lines(own)
  expect((await log(`?text=${robot}`)).json.lines).toEqual([])
})

describe('reading the log', () => {
  it('goes back in pages, and on from the newest', async () => {
    const word = mark()
    for (let n = 1; n <= 5; n++) await query(ds.name, `"${word} ${n}"`)
    await lines(word, '', (all) => all.length === 5)
    const page = async (search) => (await log(`?text=${word}${search}`)).json
    const number = ({lines: some}) => some.map(({query: text}) => Number(text.at(-2)))
    const first = await page('&limit=2')
    expect(first.lines).toHaveLength(2)
    const second = await page(`&limit=2&before=${first.older}`)
    const third = await page(`&limit=2&before=${second.older}`)
    expect([first, second, third].flatMap(number).toSorted()).toEqual([1, 2, 3, 4, 5])
    expect((await page(`&after=${first.newer}`)).lines).toEqual([])
    await query(ds.name, `"${word} 6"`)
    const next = await until(async () => {
      const found = await page(`&after=${first.newer}`)
      return found.lines.length && found
    }, 20_000)
    expect(number(next)).toEqual([6])
    expect((await page(`&after=${next.newer}`)).lines).toEqual([])
    // What does not match is not looked at again.
    const place = ({newer}) => newer.split('-').map(Number)
    const [batch] = place(await page(`&slow=600000&after=${first.newer}`))
    expect(batch).toBeGreaterThanOrEqual(place(next)[0])
    expect(place(await page('&slow=600000'))[0]).toBeGreaterThanOrEqual(batch)
  })

  it('is for administrators', async () => {
    expect((await call(`/v1/projects/${project}/log`)).status).toBe(401)
    const made = (await call(`/v1/projects/${project}/tokens`, {method: 'POST', token, body: {label: `Test ${mark()}`, roleName: 'editor'}})).json
    expect((await log('', made.key)).status).toBe(403)
    await call(`/v1/projects/${project}/tokens/${made.id}`, {method: 'DELETE', token})
  })

  it('refuses what it does not understand', async () => {
    for (const search of ['?kind=nonsense', '?before=x', '?after=1', '?limit=0', '?slow=fast', '?before=1-1&after=1-1']) expect((await log(search)).status, search).toBe(400)
  })
})

it('the terminal shows it, follows it, and speaks JSON', async () => {
  const run = (...args) => {
    const child = spawn(process.execPath, ['packages/cli/bin/cloudlake.mjs', 'log', ...args], {cwd: root, env: {...process.env, CLOUDLAKE_URL: api, CLOUDLAKE_PROJECT: project, CLOUDLAKE_TOKEN: token}})
    const one = {out: '', error: '', child, ended: new Promise((done) => child.on('close', done))}
    child.stdout.on('data', (part) => (one.out += part))
    child.stderr.on('data', (part) => (one.error += part))
    return one
  }
  const word = mark()
  await query(ds.name, `"${word} one"`)
  await lines(word)
  const once = run('--text', word, '--json')
  expect([await once.ended, once.error]).toEqual([0, ''])
  expect(once.out.trim().split('\n').map((line) => JSON.parse(line).query)).toEqual([`"${word} one"`])
  const following = run('--text', word, '--follow')
  try {
    await until(() => following.out.includes('one'), 20_000)
    await query(ds.name, `"${word} two"`)
    await until(() => following.out.includes('two'), 20_000)
    expect(following.out.match(/one/g)).toHaveLength(1)
  } finally {
    following.child.kill()
  }
  const wrong = run('--kind', 'nonsense', '--json')
  expect(await wrong.ended).toBe(1)
  expect(JSON.parse(wrong.out).error).toContain('`kind`')
})

it.skipIf(deployed)('a webhook that was sent, or not, is in the log', async () => {
  const receiver = createServer((request, response) => response.writeHead(request.url.startsWith('/good') ? 200 : 404).end('a private answer'))
  await new Promise((ready) => receiver.listen(0, '127.0.0.1', ready))
  const url = `http://127.0.0.1:${receiver.address().port}`
  const hooks = `/${V}/hooks/projects/${project}`
  const name = `Test ${mark()}`
  const ids = []
  try {
    for (const path of ['good', 'bad']) {
      const {json} = await call(hooks, {method: 'POST', token, body: {type: 'document', name: `${name} ${path}`, url: `${url}/${path}?key=open-sesame`, dataset: ds.name, rule: {on: ['create']}}})
      ids.push(json.id)
    }
    const id = `hook-${mark()}`
    await mutate(ds.name, token, [{create: {_id: id, _type: 'page'}}])
    const found = await lines(name, '&kind=webhook', (all) => all.length === 2)
    const of = (path) => found.find(({webhook}) => webhook.name === `${name} ${path}`)

    expect(of('bad')).toMatchObject({status: 404, error: 'The other side did not accept it', webhook: {id: ids[1], host: url.replace('http://', '')}, documents: [id]})
    expect(of('good')).toMatchObject({status: 200, webhook: {id: ids[0]}})
    expect(of('good')).not.toHaveProperty('error')
    expect(JSON.stringify(found)).not.toMatch(/sesame|private answer/)
  } finally {
    for (const one of ids) await call(`${hooks}/${one}`, {method: 'DELETE', token})
    receiver.close()
  }
})
