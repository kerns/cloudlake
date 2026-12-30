// Runs the public GROQ test suite against the engine inside a Durable Object.
//
//   node tests/engine/groq-suite.mjs <suite.ndjson> [--movies file] [--url http://127.0.0.1:8790] [--reference] [--out file]
//
// Every case is sent as an HTTP request to a worker that evaluates it against
// SQLite. `--reference` turns the SQL narrowing off, so the two runs together
// show whether narrowing ever changes an answer.
import {createReadStream, readFileSync, writeFileSync} from 'node:fs'
import {createInterface} from 'node:readline'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name, fallback) => (flag(name) ? args[args.indexOf(`--${name}`) + 1] : fallback)
const base = option('url', 'http://127.0.0.1:8790')
const reference = flag('reference')

const entries = readFileSync(args[0], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const datasets = new Map(entries.filter((e) => e._type === 'dataset').map((d) => [d._id, d]))
const tests = entries.filter((e) => e._type === 'test')

const post = (path, dataset, body) =>
  fetch(`${base}${path}${path.includes('?') ? '&' : '?'}do=${dataset}`, {method: 'POST', body})

const byId = (a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0)

async function load(dataset) {
  if (dataset.documents) {
    // `filter` keeps documents without a string _id out of the ordering only.
    const docs = [...dataset.documents].sort(byId)
    const r = await post('/raw-load', dataset._id, docs.map((d) => JSON.stringify(d)).join('\n'))
    if (!r.ok) throw new Error(`load ${dataset._id}: ${await r.text()}`)
    return
  }
  const file = option('movies')
  if (!file) return 'the movies dataset was not supplied (--movies)'
  const have = await (await post('/sql', dataset._id, 'SELECT count(*) n FROM documents')).json().catch(() => null)
  if (have?.[0]?.n > 1000) return
  let batch = [], size = 0, first = true
  const flush = async () => {
    const r = await post(`/raw-load${first ? '' : '?append=1'}`, dataset._id, batch.join('\n'))
    if (!r.ok) throw new Error(`load movies: ${await r.text()}`)
    batch = []; size = 0; first = false
  }
  for await (const line of createInterface({input: createReadStream(file)})) {
    batch.push(line); size += line.length
    if (size > 8_000_000) await flush()
  }
  if (batch.length) await flush()
}

function same(a, b) {
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return Object.is(a, b) || a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [x, y] = [Object.keys(a), Object.keys(b)]
  return x.length === y.length && x.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
}

// The suite records `_score` as a rank (`_pos`), because scores are up to the
// implementation: groq-test-suite/generate.cjs:121.
function rankScores(value) {
  const scores = new Set()
  const walk = (v, f) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, f))
    else if (v && typeof v === 'object') { f(v); Object.values(v).forEach((x) => walk(x, f)) }
  }
  walk(value, (o) => typeof o._score === 'number' && scores.add(o._score))
  if (!scores.size) return value
  const sorted = [...scores].sort((a, b) => b - a)
  walk(value, (o) => {
    if (typeof o._score === 'number') { o._pos = sorted.indexOf(o._score) + 1; delete o._score }
  })
  return value
}

const results = []
async function run(test) {
  const started = performance.now()
  const response = await post('/query', test.dataset._ref, JSON.stringify({
    // `0.1` is the suite's name for the original dialect, served as API v1.
    api: test.version === '0.1' ? 'v1' : 'vX',
    identity: 'someuser', project: 'lab', dataset: 'suite', now: Date.now(),
    query: test.query, params: test.params ?? {}, perspective: 'raw', reference,
  }))
  const text = await response.text()
  const ms = performance.now() - started
  let ok, detail
  if (!test.valid) {
    ok = response.status === 400
    if (!ok) detail = `expected a rejection, got ${response.status}`
  } else if (!response.ok) {
    ok = false; detail = `${response.status} ${text.slice(0, 300)}`
  } else {
    const actual = rankScores(JSON.parse(text).result)
    ok = same(test.result, actual)
    if (!ok) detail = `expected ${JSON.stringify(test.result).slice(0, 300)}\n    actual   ${JSON.stringify(actual).slice(0, 300)}`
  }
  results.push({id: test._id, name: `${test.filename} / ${test.name}`, query: test.query, ok, detail, ms})
}

const groups = Map.groupBy(tests, (t) => t.dataset._ref)
const skipped = []
const only = option('only')
const queue = [...groups].filter(([id]) => !only || id.startsWith(only))
async function worker() {
  for (let g; (g = queue.shift()); ) {
    const why = await load(datasets.get(g[0]))
    if (why) { skipped.push(...g[1].map((t) => ({id: t._id, why}))); continue }
    for (const test of g[1]) await run(test)
  }
}
await Promise.all(Array.from({length: 4}, worker))

const failed = results.filter((r) => !r.ok)
const summary = {
  mode: reference ? 'reference (no SQL narrowing)' : 'SQL narrowing',
  total: only ? results.length + skipped.length : tests.length, passed: results.length - failed.length, failed: failed.length, skipped: skipped.length,
}
console.log(summary)
for (const f of failed.slice(0, 40)) console.log(`- ${f.name}\n    ${f.query.replace(/\s+/g, ' ').slice(0, 200)}\n    ${f.detail}`)
if (skipped.length) console.log(`skipped: ${skipped.length} (${skipped[0].why})`)
console.log('slowest', results.sort((a, b) => b.ms - a.ms)  .slice(0, Number(option('slowest', 5))).map((r) => `${r.ms.toFixed(0)} ms ${r.query.replace(/\s+/g, ' ').slice(0, 80)}`))
const out = option('out')
if (out) writeFileSync(out, JSON.stringify({...summary, failures: failed.map(({ms, ...f}) => f), skippedCases: skipped}, null, 1))
process.exit(failed.length || skipped.length ? 1 : 0)
