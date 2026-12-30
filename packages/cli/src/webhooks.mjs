// cloudlake webhooks: messages this server sends to a website when content changes.
import {randomBytes} from 'node:crypto'
import {call as ask, connection} from './lakes.mjs'
import {Refused, answer as say} from './ui.mjs'

export const options = {
  name: {type: 'string'}, dataset: {type: 'string', default: 'production'}, on: {type: 'string', default: 'create,update,delete'},
  filter: {type: 'string'}, projection: {type: 'string'}, drafts: {type: 'boolean', default: false}, off: {type: 'boolean', default: false},
}
export const help = `Messages to a website when content changes.

  npx cloudlake webhooks                                    lists them
  npx cloudlake webhooks add https://example.com/api/revalidate
  npx cloudlake webhooks on <name>                          starts sending
  npx cloudlake webhooks off <name>                         stops, and forgets what waits
  npx cloudlake webhooks log <name>                         what was sent, and the answers
  npx cloudlake webhooks remove <name>

With add:
  --name <name>          the website's host name when left out
  --dataset <name>       production; "*" is all of them
  --on <list>            create,update,delete
  --filter <groq>        such as '_type == "post"'
  --projection <groq>    what to send, such as '{_id, _type}'; the whole document when left out
  --drafts               for drafts too
  --off                  makes it switched off

  The secret that signs messages is made here and shown once; HOOK_SECRET takes one you have.`

const ACTIONS = ['list', 'add', 'on', 'off', 'log', 'remove']

export async function run({values: given, positionals}) {
  const [action = 'list', what, ...rest] = positionals
  if (!ACTIONS.includes(action) || rest.length || (action !== 'list' && !what)) throw new Refused(help, {code: 2})
  const {project} = await connection()
  const call = (path = '', method, body) => ask(`/v2025-02-19/hooks/projects/${project}${path}`, method, body)

  if (action === 'add') {
    const secret = process.env.HOOK_SECRET || randomBytes(32).toString('base64url')
    const made = await call('', 'POST', {
      type: 'document', name: given.name ?? hostOf(what), url: what, dataset: given.dataset, apiVersion: 'v2025-02-19', secret,
      rule: {on: given.on.split(',').map((one) => one.trim()), ...(given.filter && {filter: given.filter}), ...(given.projection && {projection: given.projection})},
      includeDrafts: given.drafts, isDisabledByUser: given.off,
    })
    // The answer of the server does not have it, and it is shown nowhere else.
    say({...made, secret}, `Made "${made.name}", ${made.isDisabled ? 'switched off' : 'and it is on'}.${process.env.HOOK_SECRET ? '' : `\n\nIts secret, shown only now. Your website needs it to check messages:\n\n  ${secret}\n`}`)
    return
  }
  const all = await call()
  if (action === 'list') {
    say(all, all.map((one) => `${one.isDisabled ? 'off' : 'on '}  ${one.name}\n     ${one.rule.on.join(', ')} in ${one.dataset === '*' ? 'every dataset' : one.dataset}${one.rule.filter ? `, where ${one.rule.filter}` : ''}\n     ${one.httpMethod} ${one.url}${one.hasSecret ? '' : '\n     not signed: it has no secret'}`).join('\n') || 'There are no webhooks yet. Make one: npx cloudlake webhooks add <address>')
    return
  }
  const one = all.find(({id, name}) => id === what || name.toLowerCase() === what.toLowerCase())
  if (!one) throw new Refused(`There is no webhook "${what}".${all.length ? ` There is: ${all.map(({name}) => name).join(', ')}` : ''}`)
  if (action === 'log') {
    const messages = await call(`/${one.id}/messages`)
    const attempts = await call(`/${one.id}/attempts?limit=100`)
    const log = messages.map((message) => ({...message, attempts: attempts.filter(({messageId}) => messageId === message.id)}))
    say(log, log.map((message) => [
      `${message.createdAt.slice(0, 19).replace('T', ' ')}  ${message.status.padEnd(16)} ${message.documentId}`,
      ...message.attempts.map(({resultCode, failureReason, duration, resultBody}) => `    ${resultCode ?? failureReason} in ${duration} ms${failureReason && resultBody ? `: ${resultBody.split('\n')[0].slice(0, 100)}` : ''}`),
    ].join('\n')).join('\n') || 'Nothing was sent in the last week.')
  } else if (action === 'remove') say(await call(`/${one.id}`, 'DELETE'), `Removed "${one.name}".`)
  else say(await call(`/${one.id}`, 'PATCH', {isDisabledByUser: action === 'off'}), `"${one.name}" is ${action}.`)
}

function hostOf(address) {
  try {
    return new URL(address).hostname
  } catch {
    throw new Refused(`"${address}" is not a whole address, such as https://example.com/api/revalidate`)
  }
}
