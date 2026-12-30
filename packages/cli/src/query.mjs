// cloudlake query: a GROQ query from the terminal, for people and their agents.
import {text} from 'node:stream/consumers'
import {call, connection} from './lakes.mjs'
import {Refused, mode, note} from './ui.mjs'

export const options = {dataset: {type: 'string', short: 'd', default: 'production'}, param: {type: 'string', short: 'p', multiple: true, default: []}, perspective: {type: 'string', default: 'published'}, explain: {type: 'boolean', default: false}}
export const help = `Runs a GROQ query and prints the result as JSON. It only reads.

  npx cloudlake query '*[_type == "post"][0...5]{title}'
  npx cloudlake query '*[slug.current == $slug][0]' --param slug=hello
  npx cloudlake query - < query.groq       from a file
  npx cloudlake query '…' --explain        how it runs: indexes, what is read, what is filtered late

  -d, --dataset <name>     production, unless you say another
  -p, --param <name=value> a parameter; can be given more than once. JSON where it is JSON:
                           count=5 is a number, count='"5"' is text
  --perspective <name>     published, drafts (as if all were published) or raw (everything as saved)

  --json adds the time it took: {"ms": …, "result": …}, or {"explain": …}
  In quotes, as above: the shell would change *, $ and [ ] otherwise.`

/** `name=value`, where the value is JSON or else text. */
export function paramsOf(given) {
  return Object.fromEntries(given.map((one) => {
    const [, name, value] = /^\$?([A-Za-z_]\w*)=([^]*)$/.exec(one) ?? []
    if (!name) throw new Refused(`--param is name=value, not "${one}"`, {code: 2})
    try {
      return [name, JSON.parse(value)]
    } catch {
      return [name, value]
    }
  }))
}

export async function run({values: given, positionals: [asked, ...rest]}) {
  if (rest.length) throw new Refused('Put the whole query in single quotes.', {code: 2})
  const params = paramsOf(given.param)
  const query = asked === '-' ? await text(process.stdin) : asked
  if (!query?.trim()) throw new Refused('Which query? For example: npx cloudlake query \'*[_type == "post"][0...5]\'', {code: 2})
  await connection()
  const search = new URLSearchParams({perspective: given.perspective, returnQuery: 'false', tag: 'cloudlake.query', ...(given.explain && {explain: 'only'})})
  const start = performance.now()
  const {result, explain} = await call(`/v2025-02-19/data/query/${encodeURIComponent(given.dataset)}?${search}`, 'POST', {query, params})
  const ms = Math.round(performance.now() - start)
  if (given.explain) {
    if (!explain) throw new Refused('This Cloudlake does not make query plans yet. Update it: npx cloudlake update')
    return console.log(mode.json ? JSON.stringify({explain}) : explain)
  }
  console.log(JSON.stringify(mode.json ? {ms, result} : result, null, 2))
  if (process.stdout.isTTY && !mode.json) note(`${Array.isArray(result) ? `${result.length} results in ` : ''}${ms} ms`)
}
