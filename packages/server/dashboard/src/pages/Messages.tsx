// What one webhook sent in the last week, and what it was answered.
import {useEffect, useState} from 'react'
import {Button} from '@/components/ui/button'
import {Skeleton} from '@/components/ui/skeleton'
import {useDesk} from '../desk'
import {Address, Code, Facts, Frame, More, None, Page, Section, Status, Trouble} from '../parts'
import {type Attempt, type Hook, type Message, PROJECT, api, bare, exactly, hooksBase, lasted, moment, part, useFresh} from '../server'
import {Blank, DataTable, columnsOf} from '../table'
import {Rule, STATUS, failed, failure, useHookActions} from './Webhooks'

const MOST = 50
const ALL = 200
const back: [string, string] = ['#/webhooks', 'Webhooks']

export function Messages({id}: {id: string}) {
  const {hooks, datasets} = useDesk()
  // The datasets for "Edit", which then opens at once.
  useFresh(hooks, datasets)
  const {actions, change, opening} = useHookActions()
  const hook = hooks.rows?.find((one) => one.id === id)
  if (hooks.trouble && !hooks.rows) return <Page back={back} title="Webhook"><Trouble text={hooks.trouble} again={hooks.reload} /></Page>
  if (!hooks.rows) return (
    <Page back={back} title="Webhook" action={<Button variant="outline" disabled>Edit</Button>}>
      <Facts of={['URL', 'Trigger'].map((name) => [name, <span key={name} className="font-mono"><Skeleton className="inline-block h-3 w-48 max-w-3/4 align-middle" />&nbsp;</span>])} />
      <Section title="Deliveries"><Blank label="Deliveries" columns={COLUMNS} /></Section>
    </Page>
  )
  if (!hook) return <Page back={back} title="Webhook not found" text="It has been deleted.">{null}</Page>
  return (
    <Page back={back} title={hook.name}
      action={<><Button variant="outline" aria-disabled={opening || undefined} onClick={() => change(hook)}>{opening ? 'Loading…' : 'Edit'}</Button><More of={hook.name} actions={actions(hook)} /></>} command={['Deliveries', `npx cloudlake webhooks log ${/^[\w.-]+$/.test(hook.name) ? hook.name : hook.id} -c ${PROJECT}`]}>
      <Facts of={[['URL', <Address key="url">{bare(hook.url)}</Address>], ['Trigger', <Rule key="rule" hook={hook} />], ['Status', hook.isDisabled && 'Disabled, nothing is sent.']]} />
      <Sent hook={hook} />
    </Page>
  )
}

function Sent({hook}: {hook: Hook}) {
  const [messages, setMessages] = useState<Message[]>()
  const [trouble, setTrouble] = useState<string>()
  const [most, setMost] = useState(MOST)
  /** How many were asked for when these came. */
  const [asked, setAsked] = useState(MOST)
  const [again, setAgain] = useState(0)
  const [open, setOpen] = useState<string>()
  // New ones appear by themselves, sooner while something is under way. Each
  // look waits for the one before it.
  useEffect(() => {
    let away = false
    let timer: ReturnType<typeof setTimeout>
    const look = async () => {
      let wait = 5000
      if (!document.hidden) {
        try {
          const found = await api<Message[]>(`${hooksBase}/${part(hook.id)}/messages?limit=${most}`, 'GET', undefined, 20)
          if (away) return
          setMessages((old) => found.map((one) => old?.find((was) => same(was, one)) ?? one))
          setAsked(most)
          setTrouble(undefined)
          if (found.some(({status}) => status === 'queued' || status === 'sending' || status === 'transientFailure')) wait = 2000
        } catch (error) {
          if (away) return
          setTrouble((error as Error).message)
        }
      }
      timer = setTimeout(look, wait)
    }
    void look()
    return () => { away = true; clearTimeout(timer) }
  }, [hook.id, most, again])

  // The button that asked for more is gone then: on to the first of them.
  useEffect(() => {
    if (asked === ALL && document.activeElement === document.body) document.getElementById(`at-${messages?.[MOST]?.id}`)?.focus()
  }, [asked])

  return (
    <Section title="Deliveries" trouble={messages && trouble}>
      {!messages ? (trouble ? <Trouble text={trouble} again={() => setAgain(again + 1)} /> : <Blank label="Deliveries" columns={COLUMNS} />) : <>
        {messages.length === 0 ? <None title="No deliveries" text={hook.isDisabled ? 'The webhook is disabled.' : 'Publish a matching document. Its delivery shows up here within seconds.'} />
          : <Frame><DataTable rows={messages} label="Deliveries" columns={COLUMNS} id={({id}) => id}
            detail={{open, onOpen: setOpen, name: named, of: (one) => <div className="flex flex-col gap-(--pad) p-(--pad) pt-(--near)"><Tries hook={hook} message={one} /><Code title="Payload">{pretty(one.payload)}</Code></div>}} /></Frame>}
        {messages.length === asked && (asked === ALL ? <p className="text-xs text-muted-foreground">Showing the latest {ALL}.</p>
          : <Button variant="outline" className="self-start" onClick={() => setMost(ALL)}>{most === asked ? 'Show more' : 'Loading…'}</Button>)}
      </>}
    </Section>
  )
}

/** Nothing new about it, so its row stays as it is. */
const same = (a: Message, b: Message) => a.id === b.id && a.status === b.status && a.failureCount === b.failureCount && a.resultCode === b.resultCode

const titles = new WeakMap<Message, string>()
/** The document's own title, when it was sent along, or its ID. */
function titleOf(message: Message): string {
  let found = titles.get(message)
  if (found === undefined) {
    try {
      const {title, name} = JSON.parse(message.payload)
      found = [title, name].find((one) => typeof one === 'string' && one.trim())
    } catch {
      // It was no JSON.
    }
    titles.set(message, (found ??= message.documentId))
  }
  return found
}
const named = (one: Message) => `${titleOf(one)}, ${moment(one.createdAt)}`

const column = columnsOf<Message>()
const COLUMNS = column.columns([
  column.accessor(titleOf, {id: 'document', header: 'Document', meta: {lead: true, second: '', third: 'lg:hidden'}, cell: ({row: {original: one}}) => {
    const title = titleOf(one) !== one.documentId
    return (
      <><span className={title ? 'block wrap-break-word' : 'block font-mono wrap-break-word'}>{titleOf(one)}</span>
        <span className="mt-0.5 block font-normal text-muted-foreground">{title && <span className="font-mono wrap-anywhere">{one.documentId}</span>}<span className="whitespace-nowrap not-first:ml-3 sm:hidden">{moment(one.createdAt)}</span></span>
        <span className="mt-0.5 block font-normal lg:hidden"><Went message={one} /></span></>
    )
  }}),
  column.accessor(({status}) => STATUS[status], {id: 'status', header: 'Status', meta: {bar: 'w-64', className: 'max-lg:hidden'}, cell: ({row}) => <Went message={row.original} />}),
  column.accessor('dataset', {header: 'Dataset', meta: {className: 'max-xl:hidden font-mono text-muted-foreground'}}),
  column.accessor('createdAt', {header: 'Sent', sortDescFirst: true, meta: {className: 'max-sm:hidden text-muted-foreground whitespace-nowrap'}, cell: ({getValue}) => moment(getValue())}),
  column.display({id: 'more', header: 'Details', meta: {end: true}}),
])
const Went = ({message}: {message: Message}) => (failed(message)
  ? <Status tone="bad"><span className="text-destructive">{failure(message)}{message.resultCode !== null && why(message.resultCode)}</span></Status>
  : <Status tone={message.status === 'success' ? 'good' : message.status === 'canceled' ? 'idle' : 'busy'}>{STATUS[message.status]}</Status>)

/** What a status usually means here. */
function why(code: number) {
  if (code === 401 || code === 403) return ', check the secret on the receiver'
  if (code === 404 || code === 410) return ', no route at this URL'
  if (code === 405) return ', the route does not accept this method'
  if (code === 429) return ', rate limited'
  if (code >= 520) return ', Cloudflare could not reach the origin'
  if (code >= 500) return ', error in the receiver'
  if (code >= 300 && code < 400) return ', redirects are not followed'
  return ''
}
const REASON: Record<string, string> = {network: 'Network error', timeout: 'Timeout, 30 s', other: 'Not sent'}

function Tries({hook, message}: {hook: Hook; message: Message}) {
  const [tries, setTries] = useState<Attempt[]>()
  const [trouble, setTrouble] = useState<string>()
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let away = false
    api<Attempt[]>(`${hooksBase}/${part(hook.id)}/messages/${part(message.id)}/attempts`).then(
      (found) => { if (!away) { setTries(found); setTrouble(undefined) } },
      (error: Error) => { if (!away) setTrouble(error.message) },
    )
    return () => { away = true }
    // Once more when the message got further.
  }, [hook.id, message.id, message.status, message.failureCount, again])
  if (trouble) return <Trouble text={trouble} again={() => setAgain(again + 1)} />
  if (!tries) return <Skeleton className="h-5 w-1/2" />
  if (tries.length === 0) return <p className="text-xs text-muted-foreground">{message.status === 'canceled' ? 'Canceled before it was sent.' : 'No attempts yet.'}</p>
  return tries.map((one) => (
    <Code key={one.id} title={`${exactly(one.createdAt, true)}: ${one.resultCode === null ? REASON[one.failureReason ?? 'other'] ?? REASON.other : `HTTP ${one.resultCode}`} in ${lasted(one.duration)}`}>
      {one.resultBody ? pretty(one.resultBody) : undefined}
    </Code>
  ))
}

function pretty(text: string) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}
