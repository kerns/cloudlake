// cloudlake log: what this server was asked and what it sent, for the last week.
import {call, connection} from './lakes.mjs'
import {Refused, dim, mode, pause} from './ui.mjs'

export const options = {
  follow: {type: 'boolean', short: 'f', default: false}, failed: {type: 'boolean', default: false}, full: {type: 'boolean', default: false},
  kind: {type: 'string'}, slow: {type: 'string'}, from: {type: 'string'}, text: {type: 'string'}, limit: {type: 'string', default: '50'},
}
export const help = `Shows the requests to this server and the webhooks it sent in the last week.

  npx cloudlake log                                 Show the newest 50 lines
  npx cloudlake tail                                Keep showing new lines until you press Ctrl+C
  npx cloudlake log --failed                        Show only failed requests
  npx cloudlake log --kind webhook                  Show only webhooks
  npx cloudlake log --json --limit all > log.ndjson Save the log to a file

  -f, --follow        The same as "tail". It works with all of these.
  --kind <list>       One or more of read, change, file, live, signin, webhook, other.
  --slow <ms>         Only requests that took at least this long.
  --from <address>    Only requests from this origin, such as https://www.example.com.
  --text <words>      Search queries, parameters, document IDs, names and errors.
  --limit <number>    The number of lines, or "all". The default is 50.
  --full              Show the whole query and its parameters.
  --json              Print one JSON object per line.`
const PAGE = 1000
const LOOK_MS = 2000

export async function run({values: given}) {
  const most = given.limit === 'all' ? Infinity : Number(given.limit)
  if (!(most >= 1)) throw new Refused('--limit must be a number or "all"', {code: 2})
  const {project} = await connection()
  const page = (search) => {
    const wanted = {kind: given.kind, slow: given.slow, from: given.from, text: given.text, ...(given.failed && {failed: 'true'}), ...search}
    return call(`/v1/projects/${project}/log?${new URLSearchParams(Object.entries(wanted).filter(([, value]) => value !== undefined))}`)
  }
  const show = (lines) => {
    // Oldest first, as in any terminal.
    for (const line of lines.toReversed()) console.log(mode.json ? escaped(JSON.stringify(line)) : pretty(line, given.full))
  }

  const people = process.stdout.isTTY && !mode.json
  const found = []
  let [newest, before] = []
  do {
    const next = await page({limit: Math.min(most - found.length, PAGE), before})
    newest ??= next.newer
    found.push(...next.lines)
    before = next.older
  } while (before && found.length < most)
  show(found)
  if (!given.follow) {
    if (found.length === 0 && !mode.json) console.log('There are no matching lines in the last week.')
    if (people) console.log(dim('\nTo watch it live, run: npx cloudlake tail'))
    return
  }
  if (people) console.log(dim('New lines appear here. Press Ctrl+C to stop.'))
  for (;;) {
    await pause(LOOK_MS)
    const next = await page({limit: PAGE, after: newest})
    newest = next.newer
    show(next.lines)
  }
}

// Anybody can put text into the log, and some characters steer a terminal. The
// server takes them out; this does not rely on it.
const STEERING = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g
const escaped = (json) => json.replace(STEERING, (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, '0')}`)
const plain = (value) => (typeof value === 'string' ? value.replace(STEERING, '\ufffd') : value)
const oneLine = (value) => (typeof value === 'string' ? plain(value).replace(/\s+/g, ' ') : value)

const NAMES = {read: 'read', change: 'change', file: 'file', live: 'live', signin: 'sign-in', webhook: 'webhook', other: 'other'}

function pretty(line, full) {
  const {time, kind, status, ms, cached, blocked, params, changed, webhook} = line
  const [method, path, dataset, error, who, from, program, tag] = [line.method, line.path, line.dataset, line.error, line.who?.name, line.from, line.program, line.tag].map(oneLine)
  const query = plain(line.query)
  const documents = line.documents?.map(oneLine)
  const at = new Date(time)
  const day = at.toDateString() === new Date().toDateString() ? '' : `${at.toLocaleDateString('sv')} `
  const what = webhook ? `${oneLine(webhook.name)} (${oneLine(webhook.host)}), about ${documents?.join(', ')}`
    : documents ? `${documents.join(', ')}${changed > documents.length ? ` and ${changed - documents.length} more` : ''} in ${dataset}`
      : query ? (full ? `in ${dataset}` : query.replace(/\s+/g, ' ').slice(0, 100)) : `${method} ${path}`
  const asked = [who, from?.replace(/^https?:\/\//, ''), program, tag && `tag ${tag}`].filter(Boolean).join(', ')
  return [
    `${day}${at.toLocaleTimeString('sv')}  ${String(blocked ? 'blocked' : status ?? 'no answer').padEnd(9)} ${`${ms} ms`.padStart(8)}${cached ? ' cached' : '       '}  ${NAMES[kind].padEnd(8)} ${what}${asked ? `  [${asked}]` : ''}`,
    error && `    ${error}`,
    blocked && '    This origin is not an allowed CORS origin, so the browser discarded the response.',
    full && query && query.replace(/^/gm, '    '),
    full && params && `    ${plain(typeof params === 'string' ? params : JSON.stringify(params))}`,
  ].filter(Boolean).join('\n')
}
