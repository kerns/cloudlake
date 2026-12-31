// cloudlake webhooks: messages this server sends to a website when content changes.
import {randomBytes} from 'node:crypto'
import {call as ask, connection} from './lakes.mjs'
import {Refused, answer as say} from './ui.mjs'

export const options = {
  name: {type: 'string'}, dataset: {type: 'string', default: 'production'}, on: {type: 'string', default: 'create,update,delete'},
  filter: {type: 'string'}, projection: {type: 'string'}, drafts: {type: 'boolean', default: false}, off: {type: 'boolean', default: false},
}
export const help = `Sends a message to your website when content changes.

  npx cloudlake webhooks                      List all webhooks
  npx cloudlake webhooks add https://example.com/api/revalidate
  npx cloudlake webhooks on <name>            Turn a webhook on
  npx cloudlake webhooks off <name>           Turn it off and delete waiting messages
  npx cloudlake webhooks log <name>           Show sent messages and the responses
  npx cloudlake webhooks remove <name>        Delete a webhook

Options for add:
  --name <name>         The default is the host name of the address.
  --dataset <name>      The default is production. Use "*" for all datasets.
  --on <list>           Any of create, update and delete. The default is all three.
  --filter <groq>       Only these documents, such as '_type == "post"'.
  --projection <groq>   What to send, such as '{_id, _type}'. The default is the whole document.
  --drafts              Also send changes to drafts.
  --off                 Create the webhook turned off.

  Each webhook has a secret that signs its messages. Cloudlake creates one and shows it once.
  To use your own secret, set HOOK_SECRET.`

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
    say({...made, secret}, `Created the webhook "${made.name}"${made.isDisabled ? ', turned off' : ''}.${process.env.HOOK_SECRET ? '' : `\n\nCopy its secret now, because it is not shown again. Your website needs it to check signatures:\n\n  ${secret}\n`}`)
    return
  }
  const all = await call()
  if (action === 'list') {
    say(all, all.map((one) => `${one.isDisabled ? 'off' : 'on '}  ${one.name}\n     ${one.rule.on.join(', ')} in ${one.dataset === '*' ? 'every dataset' : one.dataset}${one.rule.filter ? `, where ${one.rule.filter}` : ''}\n     ${one.httpMethod} ${one.url}${one.hasSecret ? '' : '\n     not signed, because it has no secret'}`).join('\n') || 'There are no webhooks yet. To create one, run: npx cloudlake webhooks add <address>')
    return
  }
  const one = all.find(({id, name}) => id === what || name.toLowerCase() === what.toLowerCase())
  if (!one) throw new Refused(`There is no webhook "${what}".${all.length ? ` The webhooks are: ${all.map(({name}) => name).join(', ')}` : ''}`)
  if (action === 'log') {
    const messages = await call(`/${one.id}/messages`)
    const attempts = await call(`/${one.id}/attempts?limit=100`)
    const log = messages.map((message) => ({...message, attempts: attempts.filter(({messageId}) => messageId === message.id)}))
    say(log, log.map((message) => [
      `${message.createdAt.slice(0, 19).replace('T', ' ')}  ${message.status.padEnd(16)} ${message.documentId}`,
      ...message.attempts.map(({resultCode, failureReason, duration, resultBody}) => `    ${resultCode ?? failureReason} in ${duration} ms${failureReason && resultBody ? `: ${resultBody.split('\n')[0].slice(0, 100)}` : ''}`),
    ].join('\n')).join('\n') || 'No messages were sent in the last week.')
  } else if (action === 'remove') say(await call(`/${one.id}`, 'DELETE'), `Removed "${one.name}".`)
  else say(await call(`/${one.id}`, 'PATCH', {isDisabledByUser: action === 'off'}), `Turned ${action} "${one.name}".`)
}

function hostOf(address) {
  try {
    return new URL(address).hostname
  } catch {
    throw new Refused(`"${address}" is not a full address, such as https://example.com/api/revalidate`)
  }
}
