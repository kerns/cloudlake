// cloudlake query: a GROQ query from the terminal, for people and their agents.
import {text} from 'node:stream/consumers'
import {formatQueryParseError} from '@sanity/client'
import {call, connection} from './lakes.mjs'
import {Refused, mode, note} from './ui.mjs'

export const options = {dataset: {type: 'string', short: 'd', default: 'production'}, param: {type: 'string', short: 'p', multiple: true, default: []}, perspective: {type: 'string', default: 'published'}, explain: {type: 'boolean', default: false}}
export const help = `Runs a GROQ query and prints the result as JSON. It only reads.

  npx cloudlake query '*[_type == "post"][0...5]{title}'
  npx cloudlake query '*[slug.current == $slug][0]' --param slug=hello
  npx cloudlake query - < query.groq    Read the query from a file
  npx cloudlake query '...' --explain   Show which indexes it uses and how many documents it reads

  -d, --dataset <name>      The dataset. The default is production.
  -p, --param <name=value>  A query parameter. You can use it several times. Values are read as
                            JSON if possible. count=5 is a number and count='"5"' is text.
  --perspective <name>      published, drafts or raw. The default is published.
  --json                    Add the time it took to the result.

  Put the query in single quotes. Otherwise the shell changes *, $ and [ ].`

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
  if (!query?.trim()) throw new Refused('Add a query. For example: npx cloudlake query \'*[_type == "post"][0...5]\'', {code: 2})
  await connection()
  const search = new URLSearchParams({perspective: given.perspective, returnQuery: 'false', tag: 'cloudlake.query', ...(given.explain && {explain: 'only'})})
  const start = performance.now()
  const {result, explain} = await call(`/v2025-02-19/data/query/${encodeURIComponent(given.dataset)}?${search}`, 'POST', {query, params}).catch((error) => {
    const wrong = error.more?.details
    throw wrong?.type === 'queryParseError' ? new Refused(formatQueryParseError({...wrong, query}), {details: wrong}) : error
  })
  const ms = Math.round(performance.now() - start)
  if (given.explain) {
    if (!explain) throw new Refused('This Cloudlake is too old for --explain. To update it, run: npx cloudlake update')
    return console.log(mode.json ? JSON.stringify({explain}) : explain)
  }
  console.log(JSON.stringify(mode.json ? {ms, result} : result, null, 2))
  if (process.stdout.isTTY && !mode.json) note(`${Array.isArray(result) ? `${result.length} results in ` : ''}${ms} ms`)
}
