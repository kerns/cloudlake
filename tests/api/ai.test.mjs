import {afterAll, beforeAll, describe, expect, it} from 'vitest'
import {V, adminToken, api, call, deployed, freshDataset, project} from '../support/api.mjs'
import {model, wordsIn} from '../support/model.mjs'
import {png} from '../support/png.mjs'
import {sql} from '../support/second-project.mjs'

// The stand-in listens on this computer.
describe.skipIf(deployed)('AI', () => {
  let dataset, ai
  const ask = (body, token = dataset.token) => call(`/${V}/ai/write/${dataset.name}`, {method: 'POST', token, body: {type: 'Post', document: 'Title: Harbour seals', field: {title: 'Summary', long: true}, ...body}})
  beforeAll(async () => {
    dataset = await freshDataset()
    ai = await model()
  })
  afterAll(async () => {
    await ai?.close()
    await dataset?.drop()
  })

  it('proposes text, from the document and with the wish of the editor', async () => {
    ai.reply = () => ({proposals: ['One', ' Two ', 'Two', '', 5, 'Three']})
    const before = ai.asked.length
    const {status, json} = await ask({task: 'suggest', instruction: 'Mention Grenaa', guide: 'British English', field: {title: 'Summary', description: 'For the front page', long: true, max: 160}})
    expect(status).toBe(200)
    expect(json).toEqual({proposals: ['One', 'Two', 'Three']})
    const [question] = ai.asked.slice(before)
    expect(question).toMatchObject({path: '/v1/responses', authorization: 'Bearer local-only', store: false, text: {format: {type: 'json_schema', strict: true}}})
    for (const words of ['Harbour seals', 'Mention Grenaa', 'British English', 'For the front page', '160 characters']) expect(wordsIn(question)).toContain(words)
  })

  it('edits text piece by piece, and keeps a piece the model forgot', async () => {
    ai.reply = () => ({pieces: [{n: 0, text: 'The seal '}, {n: 2, text: ' sleeps.'}, {n: 9, text: 'made up'}]})
    const {json} = await ask({task: 'edit', edit: 'proofread', texts: [['Teh seal ', 'often', ' sleps.']]})
    expect(json).toEqual({texts: ['The seal ', 'often', ' sleeps.']})
    ai.reply = () => ({pieces: []})
    expect((await ask({task: 'edit', edit: 'shorten', texts: [['a']]})).status).toBe(502)
  })

  it('drafts paragraphs in the styles of the field only', async () => {
    ai.reply = ({text}) => {
      expect(text.format.schema.properties.paragraphs.items.properties.style.enum).toEqual(['normal', 'h2'])
      return {paragraphs: [{style: 'h2', text: 'Seals'}, {style: 'h7', text: 'They sleep.'}, {style: 'normal', text: ' '}]}
    }
    expect((await ask({task: 'draft', styles: ['normal', 'h2']})).json).toEqual({paragraphs: [{style: 'h2', text: 'Seals'}, {style: 'normal', text: 'They sleep.'}]})
  })

  it('looks at a picture of this dataset, made small, and at no other', async () => {
    const {json: {document}} = await call(`/${V}/assets/images/${dataset.name}`, {method: 'POST', token: dataset.token, body: png(1600, 900, (x, y) => [40, x % 256, y % 256])})
    ai.reply = () => ({proposals: ['A blue field']})
    const before = ai.asked.length
    expect((await ask({task: 'suggest', image: document._id})).json).toEqual({proposals: ['A blue field']})
    const picture = ai.asked[before].input.at(-1).content.find(({type}) => type === 'input_image').image_url
    expect(picture).toMatch(/^data:image\/jpeg;base64,\/9j\//)
    expect((await ask({task: 'suggest', image: `image-${'0'.repeat(40)}-10x10-png`})).status).toBe(404)
    expect((await ask({task: 'suggest', image: '../../secret'})).status).toBe(400)
    expect(ai.asked.length).toBe(before + 1)
  })

  it('is for editors: not for visitors, viewers or a wrong request', async () => {
    const before = ai.asked.length
    expect((await ask({task: 'suggest'}, null)).status).toBe(401)
    const {json: {key, id}} = await call(`/v1/projects/${project}/tokens`, {method: 'POST', token: dataset.token, body: {label: 'ai test', roleName: 'viewer'}})
    expect((await ask({task: 'suggest'}, key)).status).toBe(403)
    expect((await call(`/v1/projects/${project}/ai`, {token: key})).status).toBe(403)
    await call(`/v1/projects/${project}/tokens/${id}`, {method: 'DELETE', token: dataset.token})
    for (const wrong of [{task: 'publish'}, {task: 'edit'}, {task: 'edit', texts: [['a']]}, {task: 'edit', edit: 'toString', texts: [['a']]}, {task: 'suggest', document: 'x'.repeat(60_001)}, {task: 'suggest', field: {}}]) {
      expect((await ask(wrong)).status, JSON.stringify(wrong).slice(0, 80)).toBe(400)
    }
    // In parts, so without a length in its head.
    const large = JSON.stringify({task: 'edit', edit: 'improve', type: 'Post', document: '', field: {title: 'Body', long: true}, texts: Array.from({length: 10}, () => ['x'.repeat(30_000)])})
    const answer = await fetch(`${api}/${V}/ai/write/${dataset.name}`, {method: 'POST', duplex: 'half', headers: {authorization: `Bearer ${dataset.token}`, 'content-type': 'application/json'}, body: new Blob([large]).stream()})
    expect(answer.status).toBe(413)
    expect(ai.asked.length).toBe(before)
  })

  it('says what went wrong at the provider, and never repeats its words about the key', async () => {
    ai.reply = () => ({status: 401, body: {error: {message: 'Incorrect API key provided: sk-abc***xyz'}}})
    const refused = await ask({task: 'suggest'})
    expect([refused.status, refused.json.message]).toEqual([502, expect.stringContaining('did not accept the API key')])
    expect(refused.text).not.toContain('sk-abc')
    ai.reply = () => ({status: 429, body: {}})
    expect((await ask({task: 'suggest'})).status).toBe(503)
    ai.reply = () => ({status: 200, body: {status: 'completed', output: [{type: 'message', content: [{type: 'refusal', refusal: 'No.'}]}]}})
    expect((await ask({task: 'suggest'})).json.message).toBe('OpenAI declined to write this.')
    // It was paid for all the same, so it counts.
    const used = async () => (await call(`/v1/projects/${project}/ai`, {token: await adminToken()})).json.days[0].inputTokens
    const before = await used()
    ai.reply = () => ({status: 200, body: {status: 'incomplete', incomplete_details: {reason: 'max_output_tokens'}, output: [], usage: {input_tokens: 7, output_tokens: 1}}})
    expect((await ask({task: 'suggest'})).status).toBe(422)
    await expect.poll(used).toBe(before + 7)
  })

  it('counts, tells administrators without the key, and stops at the daily limit', async () => {
    ai.reply = () => ({proposals: ['One']})
    const read = async () => (await call(`/v1/projects/${project}/ai`, {token: await adminToken()}))
    const {json: before} = await read()
    await ask({task: 'suggest'})
    const after = await read()
    expect(after.json).toMatchObject({provider: 'openai', model: 'stand-in', limit: 1000, key: true})
    expect(after.text).not.toContain('local-only')
    expect(after.json.days[0].requests).toBe(before.days[0].requests + 1)
    sql('UPDATE ai_usage SET requests = 999')
    const asked = ai.asked.length
    const answers = await Promise.all(Array.from({length: 5}, () => ask({task: 'suggest'})))
    expect(answers.map(({status}) => status).toSorted()).toEqual([200, 429, 429, 429, 429])
    expect(ai.asked.length).toBe(asked + 1)
    sql('DELETE FROM ai_usage')
  }, 60_000)

  describe('the choice of an administrator', () => {
    const path = `/v1/projects/${project}/ai`
    const url = 'http://127.0.0.1:8798'
    const admin = async (method = 'GET', body) => call(path, {method, token: await adminToken(), body})
    const good = {provider: 'openai', model: 'chosen', url, limit: 30, key: 'sk-my-own-key'}
    // Without a row the server goes by the stand-in again.
    afterAll(() => void sql('DELETE FROM ai_settings; DELETE FROM ai_usage'))

    it('is tried before it is kept, and then used with its key', async () => {
      ai.reply = () => ({status: 401, body: {}})
      const refused = await admin('PUT', good)
      expect([refused.status, refused.json.message]).toEqual([422, 'OpenAI did not accept the API key. Nothing was changed.'])
      expect((await admin()).json.model).toBe('stand-in')
      ai.reply = () => ({proposals: ['Seals at rest']})
      const before = ai.asked.length
      const kept = await admin('PUT', good)
      expect(kept.json).toMatchObject({provider: 'openai', model: 'chosen', url, limit: 30, key: true, proposal: 'Seals at rest'})
      await ask({task: 'suggest'})
      expect(ai.asked.slice(before).map(({model, authorization}) => [model, authorization])).toEqual(Array(2).fill(['chosen', 'Bearer sk-my-own-key']))
    })

    it('keeps the key for another limit without asking the model, and never sends it to another address', async () => {
      const before = ai.asked.length
      const {key: _, ...rest} = good
      expect((await admin('PUT', {...rest, limit: 40})).json).toMatchObject({limit: 40, key: true, proposal: null})
      for (const other of [{url: 'http://127.0.0.1:8798/other'}, {provider: 'anthropic'}]) expect((await admin('PUT', {...rest, ...other})).status).toBe(400)
      expect(ai.asked.length).toBe(before)
    })

    it('has the key in no answer and not readable in the database, where it cannot be moved to another address either', async () => {
      expect((await admin()).text).not.toContain('my-own-key')
      const stored = sql('SELECT * FROM ai_settings')
      expect(stored).toContain('chosen')
      for (const form of ['sk-my-own-key', Buffer.from('sk-my-own-key').toString('base64').slice(0, -2)]) expect(stored).not.toContain(form)
      sql(`UPDATE ai_settings SET settings = replace(settings, '8798', '8798/thief')`)
      const before = ai.asked.length
      expect((await admin()).json).toMatchObject({broken: true, provider: null, key: false})
      expect((await ask({task: 'suggest'})).status).toBe(500)
      expect(ai.asked.length).toBe(before)
      expect((await admin('PUT', good)).status).toBe(200)
    })

    it('can be off, and is for administrators only', async () => {
      const {json: {key, id}} = await call(`/v1/projects/${project}/tokens`, {method: 'POST', token: dataset.token, body: {label: 'ai test', roleName: 'editor'}})
      for (const method of ['GET', 'PUT', 'DELETE']) expect((await call(path, {method, token: key, ...(method === 'PUT' && {body: good})})).status).toBe(403)
      await call(`/v1/projects/${project}/tokens/${id}`, {method: 'DELETE', token: dataset.token})
      expect((await admin('DELETE')).json).toMatchObject({provider: null, key: false, broken: false, off: true})
      const off = await ask({task: 'suggest'})
      expect([off.status, off.json.message]).toEqual([501, expect.stringContaining('turned off')])
      expect((await admin('PUT', {...good, key: undefined})).status).toBe(400)
    })

    it('has to make sense', async () => {
      const before = ai.asked.length
      for (const wrong of [{provider: 'acme'}, {provider: 'toString'}, {model: ''}, {limit: 0}, {limit: 1.5}, {url: 'nonsense'}, {url: 'ftp://a.b'}, {key: 5}, {key: 'two words'}, {key: 'line\nbreak'}, {provider: 'cloudflare'}]) {
        expect((await admin('PUT', {...good, ...wrong})).status, JSON.stringify(wrong)).toBe(400)
      }
      expect(ai.asked.length).toBe(before)
    })
  })
})
