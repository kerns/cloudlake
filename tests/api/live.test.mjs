// The Live Content API, through @sanity/client as websites use it.
import {createClient} from '@sanity/client'
import {afterAll, beforeAll, expect, it} from 'vitest'
import {V, api, call, freshDataset, mutate, project, query, sleep, until} from '../support/api.mjs'

let ds
let options
beforeAll(async () => {
  ds = await freshDataset()
  options = {projectId: project, dataset: ds.name, apiVersion: V.slice(1), useCdn: false, apiHost: api, useProjectHostname: false}
  await mutate(ds.name, ds.token, [{create: {_id: 'a', _type: 'post', title: 'One'}}])
})
afterAll(() => ds.drop())

const follow = (client, how) => {
  const events = []
  const subscription = client.live.events(how).subscribe({next: (event) => events.push(event), error: (error) => events.push({type: 'error', error})})
  return {events, messages: () => events.filter(({type}) => type === 'message'), stop: () => subscription.unsubscribe()}
}

it('tells a website which answers are out of date, and gives it the new one', async () => {
  const client = createClient(options)
  const ask = (search = '') => query(ds.name, '*[_id == "a"][0].title', {search})
  const first = (await ask()).json
  expect(first.result).toBe('One')
  expect(first.syncTags).toHaveLength(1)
  const live = follow(client)
  try {
    await until(() => live.events.some(({type}) => type === 'welcome'))
    // Drafts are nobody's business.
    await mutate(ds.name, ds.token, [{create: {_id: 'drafts.a', _type: 'post', title: 'Secret'}}])
    await sleep(500)
    expect(live.messages()).toEqual([])
    for (const title of ['Two', 'Three']) {
      const before = live.messages().length
      await mutate(ds.name, ds.token, [{patch: {id: 'a', set: {title}}}])
      const [message] = await until(() => live.messages().length > before && live.messages().slice(before))
      expect(message.tags).toEqual(first.syncTags)
      // Straight away, though answers are otherwise kept for a few seconds.
      expect((await ask(`&lastLiveEventId=${message.id}`)).json.result).toBe(title)
    }
  } finally {
    live.stop()
  }
})

it('tells a preview about drafts too', async () => {
  const client = createClient({...options, token: ds.token})
  const {syncTags} = await client.fetch('*[_id == "a"][0]', {}, {perspective: 'drafts', filterResponse: false})
  expect(syncTags).toHaveLength(2)
  const live = follow(client, {includeDrafts: true})
  try {
    await until(() => live.events.some(({type}) => type === 'welcome'))
    await mutate(ds.name, ds.token, [{patch: {id: 'drafts.a', set: {title: 'Draft'}}}])
    const [message] = await until(() => live.messages().length > 0 && live.messages())
    expect(message.tags).toEqual(syncTags)
  } finally {
    live.stop()
  }
})

it('catches up after a broken connection', async () => {
  const read = async (last) => {
    const stop = new AbortController()
    const response = await fetch(`${api}/${V}/data/live/events/${ds.name}`, {signal: stop.signal, headers: {'last-event-id': last}})
    let text = ''
    const done = (async () => {
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) text += chunk
    })().catch(() => {})
    await sleep(1_000)
    stop.abort()
    await done
    return text
  }
  const start = (await call(`/${V}/data/history/${ds.name}/transactions?excludeContent=true`, {token: ds.token})).text.trim().split('\n').length
  expect(await read(String(start))).not.toContain('event:')
  await mutate(ds.name, ds.token, [{patch: {id: 'a', set: {title: 'Missed'}}}])
  await mutate(ds.name, ds.token, [{patch: {id: 'a', set: {title: 'Missed too'}}}])
  const missed = await read(String(start))
  expect(missed.match(/event: message/g)).toHaveLength(1)
  expect(missed).toContain(`id: ${start + 2}`)
  expect(await read('99999999')).toContain('event: restart')
  expect(await read('something else')).toContain('event: restart')
})

it('needs a login for drafts; without one a private dataset tells only that something was published', async () => {
  expect((await call(`/${V}/data/live/events/${ds.name}?includeDrafts=true`)).status).toBe(401)
  const closed = await freshDataset('private')
  // Studio's Preview and the website libraries listen like this, with no token.
  const live = follow(createClient({...options, dataset: closed.name}))
  try {
    expect((await call(`/${V}/data/live/events/${closed.name}?includeDrafts=true`)).status).toBe(401)
    await until(() => live.events.some(({type}) => type === 'welcome'))
    await mutate(closed.name, closed.token, [{create: {_id: 'drafts.secret-draft', _type: 'post', title: 'Hidden words'}}])
    await mutate(closed.name, closed.token, [{create: {_id: 'secret-post', _type: 'post', title: 'Hidden words'}}])
    await until(() => live.messages().length > 0)
    await sleep(500)
    expect(live.messages()).toEqual([{type: 'message', id: expect.stringMatching(/^\d+$/), tags: [expect.stringMatching(/^s1:[0-9a-f]{16}$/)]}])
  } finally {
    live.stop()
    await closed.drop()
  }
})
