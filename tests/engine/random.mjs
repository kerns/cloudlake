// Narrowing with SQL must never change an answer. This asks thousands of
// made-up questions about awkward made-up documents twice: once with
// narrowing, once with the engine reading everything.
//
//   node tests/engine/random.mjs [--url http://127.0.0.1:8790] [--count 20000] [--seed 1]
const option = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback)
const base = option('url', 'http://127.0.0.1:8790')
const count = Number(option('count', 20_000))
let state = Number(option('seed', 1)) * 7919 + 1
const random = () => (state = (state * 48271) % 2147483647) / 2147483647
const below = (n) => Math.floor(random() * n)
const pick = (list) => list[below(list.length)]
const chance = (p) => random() < p

// Few different values, so that questions hit; and the ones that go wrong.
const TEXTS = ['', 'a', 'A', 'b', 'ab', 'a b', 'æble', 'é', 'é', '10', '9', 'true', 'null', '😀', '￮', 'x', 'a\u0000b', '%', 'a_b', '"q"', "it's", '\\', 'Lake lakes', 'the lake']
const NUMBERS = [0, -0, 1, -1, 2, 10, 0.1, 0.3, 0.1 + 0.2, 1e21, 1e-7, 9007199254740991, 9007199254740993, -1.5, 1e300]
const DATES = ['2026-01-01T00:00:00Z', '2026-01-01T00:00:00.5Z', '2025-12-31T23:59:59Z', '2026-06-01', 'not a date']
const TYPES = ['post', 'author', 'Post', 'note']
const BASES = Array.from({length: 60}, (_, n) => (n % 7 === 0 ? `area.x${n}` : n % 11 === 0 ? `area.sub.y-${n}` : `d${n}`))
const KEYS = ['title', 'n', 'flag', 'odd key', 'nested.deep', 'slug.current', 'at']
const scalar = () => pick([() => pick(TEXTS), () => pick(TEXTS), () => pick(NUMBERS), () => pick(NUMBERS), () => chance(0.5), () => null, () => pick(DATES)])()

function document(id) {
  const doc = {_id: id, _type: pick(TYPES), _rev: `r${below(5)}`, _createdAt: pick(DATES.slice(0, 3)), _updatedAt: pick(DATES.slice(0, 3))}
  for (const key of ['title', 'n', 'flag', 'odd key', 'at']) if (chance(0.75)) doc[key] = chance(0.1) ? [scalar(), scalar()] : scalar()
  if (chance(0.7)) doc.nested = chance(0.2) ? scalar() : {deep: scalar()}
  if (chance(0.7)) doc.slug = chance(0.1) ? 'plain' : {current: pick(TEXTS)}
  if (chance(0.6)) doc.author = {_ref: pick(BASES), ...(chance(0.8) && {_type: 'reference'})}
  if (chance(0.5)) doc.list = Array.from({length: below(4)}, () => (chance(0.4) ? {_ref: pick(BASES), _key: 'k'} : scalar()))
  return doc
}

const attribute = () => pick(['title', 'n', 'flag', '@["odd key"]', 'nested.deep', 'slug.current', 'at', '_id', '_type', '_rev', '_createdAt', '_updatedAt', 'author._ref', 'nested', 'list', 'missing'])
const literal = () => JSON.stringify(pick([scalar, scalar, scalar, () => pick(TYPES), () => pick(BASES), () => `drafts.${pick(BASES)}`])())
function filter(depth = 0) {
  if (depth < 3 && chance(0.45)) {
    const parts = [filter(depth + 1), filter(depth + 1)]
    return pick([`(${parts.join(' && ')})`, `(${parts.join(' && ')})`, `(${parts.join(' || ')})`, `!(${parts[0]})`])
  }
  return pick([
    () => `_type == ${JSON.stringify(pick(TYPES))}`,
    () => `${attribute()} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${literal()}`,
    () => `${attribute()} ${pick(['==', '!=', '<', '<=', '>', '>='])} ${literal()}`,
    () => `${literal()} ${pick(['==', '<', '>='])} ${attribute()}`,
    () => `${attribute()} == ${attribute()}`,
    () => `defined(${attribute()})`,
    () => `${attribute()} in [${literal()}, ${literal()}, ${literal()}]`,
    () => `${literal()} in list`,
    () => `references(${JSON.stringify(pick(BASES))}${chance(0.3) ? `, ${JSON.stringify(pick(BASES))}` : ''})`,
    () => `_id in path("${pick(['*', '**', 'drafts.*', 'drafts.**', 'area.*', 'area.**', 'area.*.*', 'versions.**', 'd1', '*.sub.*'])}")`,
    () => `_id match "${pick(['d*', 'area*'])}"`,
    () => `title match "${pick(['lake', 'la*', 'a*', '*'])}"`,
    () => `${attribute()}`,
    () => `author->_type == ${JSON.stringify(pick(TYPES))}`,
    () => `count(list) > ${below(3)}`,
    () => `dateTime(at) > dateTime(${JSON.stringify(pick(DATES))})`,
    () => `string::startsWith(title, ${JSON.stringify(pick(['a', 'the']))})`,
    () => `${attribute()} > $value`,
  ])()
}
const order = () => `order(${Array.from({length: 1 + below(3)}, () => `${pick([attribute, attribute, () => `lower(${attribute()})`, () => 'author->title'])()}${pick(['', ' asc', ' desc'])}`).join(', ')})`
function slice() {
  const from = below(20)
  return pick([`[${from}...${from + below(15)}]`, `[${from}..${from + below(5)}]`, `[${below(5)}]`, '[-5...-1]', `[0...${1 + below(100)}]`])
}
const projection = () => pick(['{_id}', '{_id, title, n}', '{_id, "a": author->{_id, title}}', '{_id, "back": count(*[references(^._id)])}', '{_id, "same": *[_type == ^._type && n == ^.n] | order(_id)[0...3]._id}', '{...}', '._id', '.title'])
function question() {
  const from = chance(0.9) ? `*[${filter()}]` : '*'
  const tail = pick(['', '', ` | ${order()}`, ` | ${order()}${slice()}`, slice(), `[${filter()}] | ${order()}${slice()}`, ` | ${order()} | ${order()}${slice()}`])
  const query = `${from}${tail}${projection()}`
  return pick([query, query, query, query, `count(${from})`, `{"a": count(${from}), "b": ${query}}`, `*[_id == ${JSON.stringify(pick(BASES))}][0]{"x": ${query}}`])
}

const post = (path, body) => fetch(`${base}${path}?do=random`, {method: 'POST', body})
const documents = BASES.flatMap((id) => [
  ...(chance(0.8) ? [document(id)] : []),
  ...(chance(0.4) ? [document(`drafts.${id}`)] : []),
  ...(chance(0.2) ? [document(`versions.rel1.${id}`)] : []),
]).sort((a, b) => (a._id < b._id ? -1 : 1))
const loaded = await post('/raw-load', documents.map((doc) => JSON.stringify(doc)).join('\n'))
if (!loaded.ok) throw new Error(await loaded.text())

// Proof that this can fail: spoil the column SQL narrows by, not the document.
if (process.argv.includes('--sabotage')) await post('/sql', "UPDATE documents SET type = 'gone' WHERE rid % 9 = 0")

const different = []
let [answered, rejected, filled] = [0, 0, 0]
const reasons = {}
async function one() {
  const query = question()
  const request = {
    api: pick(['v1', 'v2025-02-19', 'vX']), identity: 'someone', project: 'p', dataset: 'd', now: 1798000000000, query,
    params: {value: scalar()}, perspective: pick(['raw', 'raw', 'published', 'drafts', 'rel1,drafts']), publicOnly: chance(0.2),
  }
  const [fast, full] = await Promise.all([false, true].map(async (reference) => {
    const answer = await post('/query', JSON.stringify({...request, reference}))
    const text = await answer.text()
    if (answer.status !== 200) return `${answer.status} ${text}`
    // How long it took is not part of the answer.
    return JSON.stringify(JSON.parse(text).result)
  }))
  answered++
  if (/^\d{3} /.test(full)) {
    rejected++
    const why = (/"description":"([^"]*)/.exec(full)?.[1] ?? full).replace(/`[^`]*`|\d+/g, '…').slice(0, 90)
    reasons[why] = (reasons[why] ?? 0) + 1
  }
  else if (!['[]', 'null', '0'].includes(full)) filled++
  if (fast !== full) different.push({request, fast: fast.slice(0, 300), full: full.slice(0, 300)})
}
while (answered < count && different.length < 20) await Promise.all(Array.from({length: 16}, one))
console.log({documents: documents.length, answered, filled, rejected, reasons, different: different.length})
for (const {request, fast, full} of different.slice(0, 10)) console.log(`- ${JSON.stringify(request)}\n    narrowed ${fast}\n    full     ${full}`)
process.exit(different.length || filled < count / 4 || rejected > count / 20 ? 1 : 0)
