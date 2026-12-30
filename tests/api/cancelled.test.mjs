// Browsers cancel requests all the time: a closed tab, a click elsewhere. That
// must never disturb the requests of others that run at the same moment.
import https from 'node:https'
import {afterAll, beforeAll, expect, it} from 'vitest'
import {V, api, deployed, freshDataset, studio} from '../support/api.mjs'

let ds
beforeAll(async () => (ds = await freshDataset()))
afterAll(() => ds.drop())

// A connection for each request. On a shared one, Node's own HTTP/2 client
// drops everything after many cancellations, which says nothing of the server.
const agent = new https.Agent({keepAlive: false, rejectUnauthorized: deployed})
const ask = (cancelAfter) =>
  new Promise((resolve) => {
    const request = https.get(`${api}/${V}/data/query/${ds.name}?query=1`, {agent, headers: {authorization: `Bearer ${ds.token}`, origin: studio}}, (answer) => {
      answer.on('error', () => resolve('broken off'))
      answer.on('end', () => resolve(answer.headers['access-control-allow-origin'] === studio ? answer.statusCode : `${answer.statusCode} without CORS`))
      answer.resume()
    })
    request.on('error', (error) => resolve(String(error)))
    if (cancelAfter) setTimeout(() => request.destroy(), cancelAfter)
    else request.setTimeout(15_000, () => request.destroy(new Error('no answer for 15 s')))
  })

it('cancelled requests do not break others', {timeout: 120_000}, async () => {
  const answers = {}
  // Longer than anything is remembered, so that lookups are made again.
  for (const end = Date.now() + 24_000; Date.now() < end; ) {
    const cancelled = Array.from({length: 8}, () => ask((deployed ? 30 : 1) + Math.random() * 120))
    for (const answer of await Promise.all(Array.from({length: 8}, () => ask()))) answers[answer] = (answers[answer] ?? 0) + 1
    await Promise.all(cancelled)
  }
  console.log(answers)
  expect(Object.keys(answers)).toEqual(['200'])
  expect(answers[200]).toBeGreaterThan(100)
})
