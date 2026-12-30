// 10,000 realistic documents of about 5 KB in one Durable Object: how long
// each kind of read takes and what the engine holds in memory for it.
//
//   node tests/engine/bench.mjs [--url http://127.0.0.1:8790] [--docs 10000] [--out file]
//
// Time is measured from outside (a Worker's clock stands still while it
// computes) and an empty request's time is taken off.
import {writeFileSync} from 'node:fs'
import {documents} from '../support/generate.mjs'
import {cases} from './cases.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const base = option('url', 'http://127.0.0.1:8790')
const count = Number(option('docs', 10_000))
const post = async (path, body) => {
  const response = await fetch(`${base}${path}?do=bench-${count}`, {method: 'POST', body})
  const text = await response.text()
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text.slice(0, 400)}`)
  return text
}
const caller = {api: 'v2025-02-19', identity: 'bench', project: 'lab', dataset: 'bench', now: Date.now()}

let stored = 0
const existing = await post('/sql', 'SELECT count(*) n FROM documents').then((t) => JSON.parse(t)[0].n).catch(() => 0)
let write
if (existing !== count) {
  await post('/reset', '')
  await post('/migrate', '')
  const started = performance.now()
  let batch = []
  const flush = async () => {
    if (!batch.length) return
    await post('/commit', JSON.stringify({
      ...caller, author: 'bench', transactionId: `load-${stored}`, body: JSON.stringify({mutations: batch}), skipReferences: true,
    }))
    batch = []
  }
  for (const doc of documents(count)) {
    batch.push({createOrReplace: doc}); stored++
    if (batch.length === 100) await flush()
  }
  await flush()
  write = performance.now() - started
}
const [{n, bytes}] = JSON.parse(await post('/sql', 'SELECT count(*) n, avg(length(body)) bytes FROM documents'))

const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const time = async (path, body, runs) => {
  const times = []
  for (let i = 0; i < runs; i++) {
    const started = performance.now()
    await post(path, body)
    times.push(performance.now() - started)
  }
  return times
}
await time('/noop', '', 5)
const overhead = median(await time('/noop', '', 25))
const rows = []
for (const [name, query, params = {}] of cases) {
  const body = JSON.stringify({...caller, query, params, perspective: 'published'})
  const first = (await time('/query', body, 1))[0]
  const times = await time('/query', body, 11)
  await post('/peak', '')
  const text = await post('/query', body)
  const [live, peak] = JSON.parse(await post('/usage', ''))
  rows.push({
    name, ms: +Math.max(0, median(times) - overhead).toFixed(1), firstMs: +Math.max(0, first - overhead).toFixed(1),
    slowestMs: +(Math.max(...times) - overhead).toFixed(1), peakMB: +(peak / 2 ** 20).toFixed(1), kB: +(text.length / 1024).toFixed(1),
  })
}
const size = JSON.parse(await post('/size', '')).bytes
const report = {documents: n, averageBytes: Math.round(bytes), databaseMB: +(size / 2 ** 20).toFixed(1),
  loadSeconds: write && +(write / 1000).toFixed(1), overheadMs: +overhead.toFixed(1), rows}
console.log({...report, rows: undefined})
console.table(rows)
if (option('out')) writeFileSync(option('out'), JSON.stringify(report, null, 1))
