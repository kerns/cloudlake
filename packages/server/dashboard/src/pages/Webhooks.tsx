import {useState} from 'react'
import {WebhooksLogoIcon} from '@phosphor-icons/react'
import {List, Pause, Pencil, Play, RefreshCw} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {type Desk, loadDatasets, useDesk} from '../desk'
import {type Form} from '../dialogs'
import {Lead, More, None, Page, Status, attempt, dialogOpen, focusHeading} from '../parts'
import {Trash} from '../icons'
import {type Hook, type Message, type Operation, PROJECT, api, bare, hooksBase, moment, newSecret, part, useFresh} from '../server'
import {Listed, columnsOf} from '../table'

const WHEN: [Operation, string, string][] = [
  ['create', 'Create', 'When a document is published for the first time'],
  ['update', 'Update', 'Each time it is published again'],
  ['delete', 'Delete', 'When it is deleted or unpublished'],
]
const METHODS = ['POST', 'PUT', 'PATCH', 'DELETE', 'GET']
export const STATUS: Record<Message['status'], string> = {
  queued: 'Queued', sending: 'Sending', transientFailure: 'Failed, retrying', success: 'Delivered', failure: 'Failed', canceled: 'Canceled',
}
/** Those that are on, and whose newest delivery failed. */
export const failingOf = (hooks: Hook[] = []) => hooks.filter((one) => !one.isDisabled && one.last?.[0] && failed(one.last[0]))
export const failed = ({status}: Message) => status === 'failure' || status === 'transientFailure'

/** The same words wherever one failed. */
export const failure = ({status, resultCode, failureCount}: Message) => `${STATUS[status]}: ${resultCode ?? (failureCount ? 'no response' : 'not sent')}`

/** What a webhook listens for, in words. */
export function Rule({hook: {rule, dataset, includeDrafts, includeAllVersions}, short}: {hook: Hook; short?: boolean}) {
  const when = WHEN.filter(([id]) => rule.on.includes(id)).map(([, title]) => title.toLowerCase())
  const also = [includeDrafts && 'drafts', includeAllVersions && 'versions'].filter(Boolean)
  return (
    <>On {when.join(', ')} in {dataset === '*' ? 'all datasets' : dataset}{also.length > 0 && `, including ${also.join(' and ')}`}{rule.filter && (short ? ', filtered' : <>, where <code className="font-mono text-foreground">{rule.filter}</code></>)}</>
  )
}

/** Each on its own line, as `Name: value`; the reason when one is not. */
function readHeaders(text: string): Record<string, string> | string {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean)
  const bad = lines.find((line) => !/^[A-Za-z0-9-]+\s*:/.test(line))
  if (bad) return `Expected Name: value, got ${bad}`
  return Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]))
}

/** The field a complaint of the server's is about. */
function fieldOf(message: string, filter = '') {
  if (/webhook named/.test(message)) return 'name'
  if (/filter or projection/.test(message)) return filter ? 'filter' : 'projection'
  if (/header/.test(message)) return 'headers'
  if (/`url`|Hostname/.test(message)) return 'url'
}

const giveSecret = (name: string, value: string) => ({
  title: `Signing secret for ${name}`, label: 'Signing secret', value,
  text: 'Copy it now, because you cannot see it again. Use it to verify the sanity-webhook-signature header, for example with @sanity/webhook.',
})

/** Makes a webhook, or changes `old`. */
function form({hooks}: Desk, names: string[], old?: Hook): Form {
  const first = old?.dataset ?? (names.includes('production') ? 'production' : names[0] ?? '*')
  return {
    title: old ? `Edit ${old.name}` : 'Create webhook',
    fields: [
      {id: 'url', label: 'URL', type: 'url', code: true, start: old?.url, placeholder: 'https://www.example.com/api/revalidate'},
      {id: 'on', label: 'Trigger on', kind: 'checks', start: old?.rule.on.join(',') ?? 'create,update,delete', options: WHEN},
      {id: 'filter', label: 'Filter', kind: 'area', code: true, more: true, start: old?.rule.filter, hint: 'A GROQ filter, such as _type == "post". Leave it empty to match every document.'},
      {id: 'name', label: 'Name', more: true, start: old?.name, hint: 'If you leave it empty, we use the hostname.'},
      {id: 'dataset', label: 'Dataset', kind: 'select', more: true, start: first, options: [...new Set([...names, first])].filter((name) => name !== '*').map((name): [string, string] => [name, name]).concat([['*', 'All datasets']])},
      {id: 'projection', label: 'Projection', kind: 'area', code: true, more: true, start: old?.rule.projection, hint: 'A GROQ projection, such as {_id, _type}. Leave it empty to send the whole document.'},
      {id: 'drafts', label: 'Trigger on drafts', kind: 'check', more: true, start: old?.includeDrafts ? 'yes' : '', hint: 'The webhook then runs on every edit, not only when somebody publishes.'},
      {id: 'versions', label: 'Trigger on versions', kind: 'check', more: true, start: old?.includeAllVersions ? 'yes' : '', hint: 'The webhook then also runs on edits to documents in a content release.'},
      {id: 'method', label: 'HTTP method', kind: 'select', more: true, start: old?.httpMethod ?? 'POST', options: METHODS.map((name) => [name, name])},
      {id: 'headers', label: 'HTTP headers', kind: 'area', code: true, more: true, hint: 'Write one per line, such as X-Site: shop.', start: Object.entries(old?.headers ?? {}).map(([name, value]) => `${name}: ${value}`).join('\n')},
      {
        id: 'secret', label: 'Secret', code: true, more: true,
        hint: old ? (old.hasSecret ? 'Leave it empty to keep the current secret.' : 'There is no secret, so requests are not signed.') : 'Leave it empty and we generate one.',
      },
    ],
    more: Boolean(old && (old.rule.filter || old.rule.projection || old.includeDrafts || old.includeAllVersions || old.httpMethod !== 'POST' || Object.keys(old.headers).length)),
    action: old ? 'Save webhook' : 'Create webhook',
    send: async ({url = '', on = '', filter, name, dataset, projection, drafts, versions, method, headers: lines = '', secret}) => {
      const address = URL.parse(url)
      if (!address || !/^https?:$/.test(address.protocol)) return {field: 'url', text: 'Enter a full URL that starts with https://.'}
      if (!on) return {field: 'on', text: 'Select at least one trigger.'}
      const headers = readHeaders(lines)
      if (typeof headers === 'string') return {field: 'headers', text: headers}
      const made = old || secret ? undefined : newSecret()
      const sent = {
        type: 'document', name: name || address.hostname, dataset, url, httpMethod: method, headers,
        rule: {on: on.split(','), ...(filter && {filter}), ...(projection && {projection})},
        includeDrafts: drafts === 'yes', includeAllVersions: versions === 'yes',
        ...((secret || made) && {secret: secret || made}),
        ...(!old && {apiVersion: 'v2025-02-19'}),
      }
      try {
        await (old ? api(`${hooksBase}/${part(old.id)}`, 'PATCH', sent) : api(hooksBase, 'POST', sent))
      } catch (error) {
        const {message} = error as Error
        const field = fieldOf(message, filter)
        if (field) return {field, text: message}
        throw error
      }
      void hooks.reload()
      if (made) return giveSecret(sent.name, made)
      toast.success(old ? `${sent.name} saved` : `${sent.name} created`)
    },
  }
}

/** What can be done with a webhook, in the list and on its own page. */
export function useHookActions() {
  const desk = useDesk()
  const {hooks, datasets, ask, open, hand} = desk
  const at = (hook: Hook) => `${hooksBase}/${part(hook.id)}`
  /** Waiting for the datasets to choose from. */
  const [opening, setOpening] = useState(false)
  const show = async (old?: Hook) => {
    const page = location.hash
    if (!datasets.rows) setOpening(true)
    try {
      const rows = datasets.rows ?? (await loadDatasets())
      // Somebody may have gone elsewhere meanwhile, or be busy with another dialog.
      if (location.hash === page && !dialogOpen()) open(form(desk, rows.map(({name}) => name), old))
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setOpening(false)
    }
  }
  const change = (hook: Hook) => void show(hook)
  return {
    opening,
    add: () => void show(),
    change,
    actions: (hook: Hook) => [
      {title: 'Edit…', icon: Pencil, run: () => change(hook)},
      hook.isDisabled
        ? {title: 'Enable', icon: Play, run: () => void attempt(async () => { await api(at(hook), 'PATCH', {isDisabledByUser: false}); hooks.set(hook, {isDisabled: false}); await hooks.reload() }, `${hook.name} enabled`)}
        : {
          title: 'Disable…', icon: Pause, run: () => ask({
            title: `Disable ${hook.name}?`, text: 'This cancels the deliveries that are waiting. Changes made while the webhook is disabled are not sent later.', action: 'Disable webhook',
            run: async () => { await api(at(hook), 'PATCH', {isDisabledByUser: true}); hooks.set(hook, {isDisabled: true}); await hooks.reload(); toast.success(`${hook.name} disabled`) },
          }),
        },
      {
        title: 'Rotate secret…', icon: RefreshCw, run: () => ask({
          title: `Rotate the secret of ${hook.name}?`, text: 'We sign with a new secret from now on. Verification fails until the receiver has it.', action: 'Rotate secret',
          run: async () => {
            const secret = newSecret()
            await api(at(hook), 'PATCH', {secret})
            void hooks.reload()
            hand(giveSecret(hook.name, secret))
          },
        }),
      },
      {
        title: 'Delete…', icon: Trash, gone: true, run: () => ask({
          title: `Delete ${hook.name}?`, text: 'This also deletes its delivery history. You cannot undo it.', action: 'Delete webhook', gone: true,
          run: async () => {
            await api(at(hook), 'DELETE')
            void hooks.reload()
            toast.success(`${hook.name} deleted`)
            if (location.hash === '#/webhooks') focusHeading()
            else if (location.hash === `#/webhooks/${hook.id}`) location.hash = '#/webhooks'
          },
        }),
      },
    ],
  }
}

const column = columnsOf<Hook>()
const COLUMNS = column.columns([
  column.accessor('name', {header: 'Name', meta: {lead: true, second: '', third: 'sm:hidden'}, cell: ({row: {original: hook}}) => (
    <Lead of={WebhooksLogoIcon} tone={failingOf([hook]).length ? 'bad' : undefined}><a href={`#/webhooks/${hook.id}`} className="wrap-break-word underline-offset-4 hover:underline">{hook.name}</a>{' '}<span className="mt-0.5 block truncate font-normal text-muted-foreground">{bare(hook.url)}</span>{' '}<span className="font-normal sm:hidden"><Last hook={hook} /></span></Lead>
  )}),
  column.display({id: 'trigger', header: 'Trigger', meta: {bar: 'w-48', className: 'max-xl:hidden text-muted-foreground whitespace-nowrap'}, cell: ({row}) => <Rule hook={row.original} short />}),
  column.display({id: 'recent', header: 'Recent deliveries', meta: {bar: 'w-[7.375rem]', className: 'max-lg:hidden whitespace-nowrap'}, cell: ({row}) => <Ticks hook={row.original} />}),
  column.accessor(({last}) => last?.[0]?.createdAt, {id: 'last', header: 'Last delivery', sortUndefined: 'last', sortDescFirst: true, meta: {bar: 'w-36', className: 'max-sm:hidden whitespace-nowrap'}, cell: ({row}) => <Last hook={row.original} />}),
  column.display({id: 'more', meta: {end: true}, cell: ({row}) => <Actions of={row.original} />}),
])
const Actions = ({of: hook}: {of: Hook}) => <More of={hook.name} actions={[{title: 'Deliveries', icon: List, run: () => { location.hash = `#/webhooks/${hook.id}` }}, ...useHookActions().actions(hook)]} />

export function Webhooks() {
  const {hooks, datasets} = useDesk()
  useFresh(hooks, datasets)
  const {add, opening} = useHookActions()
  return (
    <Page title="Webhooks" text="A webhook sends a request to your URL when a document changes. If the request fails with a network error, 429 or 5xx, we try it up to 3 times, 30 seconds apart."
      action={<Button aria-disabled={opening || undefined} onClick={add}>{opening ? 'Loading…' : 'Create webhook'}</Button>} command={['Create', `npx cloudlake webhooks add https://www.example.com/api/revalidate -c ${PROJECT}`]}>
      <Listed list={hooks} label="Webhooks" columns={COLUMNS} id={({id}) => id} none={<None icon={WebhooksLogoIcon} title="No webhooks" text="Create one to clear a cache or start a build when somebody publishes." />} />
    </Page>
  )
}

/** Its newest deliveries, the latest on the right. */
const TICKS = 24
function Ticks({hook: {last}}: {hook: Hook}) {
  if (!last) return null
  const bad = last.filter(failed).length
  return (
    <svg role="img" aria-label={`${last.length} deliveries, ${bad} failed`} width={TICKS * 5 - 2} height={20} className="block">
      {Array.from({length: TICKS}, (_, n) => {
        const one = last[TICKS - 1 - n]
        return <rect key={n} x={n * 5} y={one ? 2 : 9} width={3} height={one ? 16 : 2} className={!one ? 'fill-border' : failed(one) ? 'fill-destructive' : one.status === 'success' ? 'fill-(--bar)' : 'fill-muted-foreground'}>{one && <title>{`${moment(one.createdAt)}: ${STATUS[one.status]}${one.resultCode ? `, ${one.resultCode}` : ''}`}</title>}</rect>
      })}
    </svg>
  )
}

function Last({hook: {isDisabled, last}}: {hook: Hook}) {
  const [one] = last ?? []
  if (isDisabled) return <Status tone="idle">Disabled</Status>
  if (last === undefined) return <Status tone="idle">Not available</Status>
  if (!one) return <Status tone="idle">No deliveries yet</Status>
  if (failed(one)) return <Status tone="bad">{failure(one)}, {moment(one.createdAt)}</Status>
  return one.status === 'success' ? <Status tone="good">{moment(one.createdAt)}</Status> : <Status tone="busy">{STATUS[one.status]}</Status>
}
