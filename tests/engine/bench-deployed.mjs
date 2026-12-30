// The same questions as bench.mjs, over the internet to a deployed server:
//
//   API_URL=https://… TOKEN=<editor token> node tests/engine/bench-deployed.mjs [dataset] [--out file]
//
// It fills an empty dataset with 10,000 documents. Signed-in answers are never
// cached. The time of an empty request to the same object is taken off.
import {writeFileSync} from 'node:fs'
import {documents} from '../support/generate.mjs'
import {cases} from './cases.mjs'

const {API_URL, TOKEN} = process.env
const dataset = process.argv[2]?.startsWith('--') === false ? process.argv[2] : 'production'
const headers = {authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json'}
const ask = async (path, body) => {
  const response = await fetch(`${API_URL}/v2025-02-19${path}`, {method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body)})
  const text = await response.text()
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text.slice(0, 300)}`)
  return text
}
const query = (query, params = {}) => ask(`/data/query/${dataset}?perspective=published`, {query, params})
const have = JSON.parse(await query('count(*)')).result
let load
if (have < 10_000) {
  if (have > 50) throw new Error(`${dataset} is not empty`)
  const started = performance.now()
  let batch = []
  const flush = () => batch.length && ask(`/data/mutate/${dataset}?visibility=async`, {mutations: batch.splice(0)})
  for (const doc of documents(10_000)) {
    batch.push({createOrReplace: doc})
    if (batch.length === 100) await flush()
  }
  await flush()
  load = (performance.now() - started) / 1000
}
const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const time = async (run, runs) => {
  const times = []
  for (let n = 0; n < runs; n++) {
    const started = performance.now()
    await run()
    times.push(performance.now() - started)
  }
  return times
}
const empty = () => query('1')
await time(empty, 5)
const overhead = median(await time(empty, 25))
const rows = []
for (const [name, text, params] of cases) {
  const times = await time(() => query(text, params), 11)
  rows.push({name, ms: Math.max(0, +(median(times) - overhead).toFixed(1)), withNetworkMs: +median(times).toFixed(1), slowestMs: +Math.max(...times).toFixed(1)})
}
console.table(rows)
const out = {documents: 10_000, loadSeconds: load && +load.toFixed(1), emptyRequestMs: +overhead.toFixed(1), rows}
console.log({...out, rows: undefined})
if (process.argv.includes('--out')) writeFileSync(process.argv[process.argv.indexOf('--out') + 1], `${JSON.stringify(out, null, 1)}\n`)
