import {type KeyboardEvent, type ReactNode, useEffect, useState} from 'react'
import {ArrowUpRightIcon} from '@phosphor-icons/react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Skeleton} from '@/components/ui/skeleton'
import {openStudio, useDesk, website} from '../desk'
import {CopyButton, Frame, copy, LinkButton, Page, Section, Status, Trouble} from '../parts'
import {type Line, type LogPage, PROJECT, REGION, type Summary, api, bare, base, lasted, moment, useFresh, wentWrong} from '../server'
import {Blank, DataTable, columnsOf} from '../table'
import {addPerson} from './People'
import {failingOf, failure} from './Webhooks'
import {addOrigin} from './Origins'
import {agentPrompt} from '../../../connect/prompt.mjs'

const WHERE: Record<string, string> = {eu: 'Storage is pinned to the EU by Cloudflare jurisdiction.', us: 'Storage is pinned to the US by Cloudflare jurisdiction.'}
const LOOK_MS = 30_000

export function Overview() {
  const desk = useDesk()
  const {name, setName, open, people, sites, hooks, datasets} = desk
  useFresh(people, sites, hooks, datasets)
  const lists = [people, sites, hooks, datasets]
  const [round, setRound] = useState(0)
  const trouble = lists.find((one) => one.trouble)?.trouble

  const rename = () => open({
    title: 'Rename project', text: 'Shown here and on the sign-in page. The project ID stays the same.', fields: [{id: 'name', label: 'Name', start: name}], action: 'Save name',
    send: async ({name: next = ''}) => {
      if (!next) return {field: 'name', text: 'Name is required.'}
      const {displayName} = await api<{displayName: string}>(base, 'PATCH', {displayName: next})
      setName(displayName)
      toast.success('Project renamed')
    },
  })

  const admins = (people.rows ?? []).filter((one) => one.role === 'administrator').length
  const studio = openStudio(sites.rows)
  const todo: {id: string; bad?: boolean; title: ReactNode; text: string; action: ReactNode}[] = [
    ...failingOf(hooks.rows).map(({id, name: hook, last}) => ({
      id, bad: true, title: hook, text: `${failure(last![0]!)}, ${moment(last![0]!.createdAt)}`,
      action: <LinkButton size="sm" variant="outline" href={`#/webhooks/${id}`} aria-label={`Deliveries of ${hook}`}>View deliveries</LinkButton>,
    })),
    ...(people.rows && people.rows.length === 1 ? [{id: 'people', title: 'No editors yet', text: 'They sign in to the Studio with email and password', action: <Button size="sm" variant="outline" onClick={() => addPerson(desk)}>Add person</Button>}] : []),
    ...(people.rows && admins === 1 ? [{id: 'admin', title: 'Only one admin', text: 'Forgot your password? Another admin can send you a link, or run npx cloudlake open', action: <LinkButton size="sm" variant="outline" href="#/people">Go to People</LinkButton>}] : []),
    ...(sites.rows && !website(sites.rows) ? [{id: 'site', title: 'No website origin', text: 'Only needed when your site queries from the browser', action: <Button size="sm" variant="outline" onClick={() => addOrigin(desk)}>Add origin</Button>}] : []),
  ]
  const dataset = datasets.rows?.find((one) => one.name === 'production')?.name ?? datasets.rows?.[0]?.name ?? 'production'

  return (
    <Page title="Overview" text={WHERE[REGION ?? ''] ?? ''} action={<><Button variant="outline" onClick={rename}>Rename</Button>{studio && <LinkButton href={studio.origin} target="_blank" rel="noopener">Open Studio<ArrowUpRightIcon /></LinkButton>}</>}>
      {trouble && <Trouble text={trouble} again={() => { setRound(round + 1); for (const one of lists) void one.reload() }} />}
      {todo.length > 0 && (
        <Frame><ul aria-label="Needs attention">
          {todo.map(({id, bad, title, text, action}) => (
            <li key={id} className="flex min-h-(--row) items-center gap-4 border-t px-(--pad) text-xs py-(--lines) first:border-t-0">
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 wrap-anywhere">{bad ? <Status tone="bad"><span className="font-medium">{title}</span></Status> : <span className="font-medium">{title}</span>}<span className={bad ? 'text-muted-foreground max-lg:basis-full max-lg:pl-[15px]' : 'text-muted-foreground'}>{text}</span></span>{action}
            </li>
          ))}
        </ul></Frame>
      )}
      <Traffic key={`traffic ${round}`} quiet={Boolean(trouble)} wait={!lists.every((one) => one.rows || one.trouble)} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-(--gap) gap-y-(--between) xl:grid-cols-2">
        <Changes key={`changes ${round}`} quiet={Boolean(trouble)} />
        <Connect dataset={dataset} closed={datasets.rows?.find((one) => one.name === dataset)?.aclMode === 'private'} studio={studio?.origin} />
      </div>
    </Page>
  )
}

/** Fetched again every so often, while somebody looks. */
function useLook<T>(path: string) {
  const [again, setAgain] = useState(0)
  const [found, setFound] = useState<T>()
  const [trouble, setTrouble] = useState<string>()
  useEffect(() => {
    let away = false
    const look = () => document.hidden || api<T>(path, 'GET', undefined, 20).then((next) => { if (!away) { setFound(next); setTrouble(undefined) } }, (error: Error) => { if (!away) setTrouble(error.message) })
    void look()
    const timer = setInterval(look, LOOK_MS)
    return () => { away = true; clearInterval(timer) }
  }, [path, again])
  return {found, trouble, reload: () => { setTrouble(undefined); setAgain((n) => n + 1) }}
}

const HEIGHT = 148
const clock = (time: string, plus = 0) => new Date(Date.parse(time) + plus * 3600_000).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})
const percent = (part: number, all: number) => (all ? (part / all).toLocaleString(undefined, {style: 'percent', maximumFractionDigits: 1}) : 'None')

/** As high as what comes in its place. */
const NoTraffic = () => (
  <Frame className="relative"><span role="status" className="sr-only">Loading</span><div aria-hidden className="flex flex-col gap-(--pad) p-(--pad)">
    <div className="grid grid-cols-3 gap-y-(--near) sm:grid-cols-5">{Array.from({length: 5}, (_, n) => <Skeleton key={n} className="h-12.5 w-20" />)}</div>
    <Skeleton className="h-44 w-full" />
  </div></Frame>
)

/** Requests by the hour, and what they come to. `wait`: what is above it may still push it down. */
function Traffic({quiet, wait}: {quiet: boolean; wait: boolean}) {
  const {found, trouble, reload} = useLook<Summary>(`${base}/log/summary`)
  const [at, setAt] = useState<number>()
  if (!found || wait) return quiet ? null : <Section title="Traffic">{trouble ? <Trouble text={trouble} again={reload} /> : <NoTraffic />}</Section>
  const {hours, median, p95} = found
  const sum = (key: 'count' | 'failed' | 'cached') => hours.reduce((all, hour) => all + hour[key], 0)
  const [count, bad] = [sum('count'), sum('failed')]
  const most = Math.max(1, ...hours.map((hour) => hour.count))
  const one = at === undefined ? undefined : hours[at]
  const width = 100 / hours.length
  const told = (hour: Summary['hours'][number]) => `${clock(hour.time)} to ${clock(hour.time, 1)}: ${hour.count.toLocaleString()} requests, ${hour.failed.toLocaleString()} failed`
  const step = (event: KeyboardEvent) => {
    const last = hours.length - 1, from = at ?? last
    const to = {ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, Home: 0, End: last}[event.key]
    if (to === undefined) return
    event.preventDefault()
    setAt(Math.min(last, Math.max(0, to)))
  }
  const facts: [string, ReactNode][] = [
    ['Requests', (one ?? {count}).count.toLocaleString()],
    ['Failed', one ? one.failed.toLocaleString() : <span key="bad" className={bad / count > 0.02 ? 'text-destructive' : undefined}>{percent(bad, count)}</span>],
    ['Cache hits', one ? percent(one.cached, one.count) : percent(sum('cached'), count)], ['Median', median === null ? 'None' : lasted(median)], ['p95', p95 === null ? 'None' : lasted(p95)],
  ]
  return (
    <Section title="Traffic" trouble={trouble} side={one ? `${clock(one.time)} to ${clock(one.time, 1)}` : 'Last 24 hours'}>
      <Frame className="text-xs">
        <dl className="grid grid-cols-3 gap-x-2 gap-y-(--near) p-(--pad) pb-0 sm:grid-cols-5">
          {facts.map(([label, value], n) => <div key={label} className="flex flex-col gap-0.5"><dt className="text-muted-foreground">{label}{one && n > 2 && ', 24 h'}</dt><dd className="text-xl font-semibold tracking-tight tabular-nums">{value}</dd></div>)}
        </dl>
        <div className="flex flex-col gap-2 p-(--pad)">
          <svg role="slider" tabIndex={0} aria-label="Requests by the hour" aria-valuemin={1} aria-valuemax={hours.length} aria-valuenow={(at ?? hours.length - 1) + 1} aria-valuetext={told(hours[at ?? hours.length - 1]!)}
            width="100%" height={HEIGHT} className="block touch-pan-y overflow-visible rounded-md outline-offset-4 outline-ring focus-visible:outline-2" onKeyDown={step} onFocus={() => setAt((old) => old ?? hours.length - 1)} onBlur={() => setAt(undefined)}
            onPointerLeave={({pointerType}) => pointerType === 'mouse' && setAt(undefined)}>
            <line x1="0" x2="100%" y1={HEIGHT - 0.5} y2={HEIGHT - 0.5} className="stroke-border" />
            {hours.map((hour, n) => {
              // Failed ones are the top of the bar, true to scale.
              const tall = Math.max(hour.count ? 2 : 0, (hour.count / most) * (HEIGHT - 4))
              const failed = (hour.failed / most) * (HEIGHT - 4)
              return (
                <g key={hour.time} onPointerEnter={() => setAt(n)} onPointerDown={() => setAt(n)}>
                  <rect x={`${n * width}%`} y={0} width={`${width}%`} height={HEIGHT} fill="transparent" />
                  <rect x={`${n * width + width * 0.2}%`} y={HEIGHT - 1 - tall} width={`${width * 0.6}%`} height={tall} rx={Math.min(2, tall / 2)} className={at === n ? 'fill-foreground' : 'fill-(--bar)'} />
                  {failed >= 0.75 && <rect x={`${n * width + width * 0.2}%`} y={HEIGHT - 2 - tall} width={`${width * 0.6}%`} height={failed} className="fill-destructive" />}
                </g>
              )
            })}
          </svg>
          <p aria-hidden className="grid grid-cols-3 text-muted-foreground tabular-nums"><span>{clock(hours[0]!.time)}</span><span className="text-center">{clock(hours[Math.floor(hours.length / 2)]!.time)}</span><span className="text-right">Now</span></p>
        </div>
      </Frame>
    </Section>
  )
}

/** Who changed what, from the log. */
function Changes({quiet}: {quiet: boolean}) {
  const {found, trouble, reload} = useLook<LogPage>(`${base}/log?kind=change&limit=9`)
  if (quiet && !found) return null
  return (
    <Section title="Latest mutations" trouble={found && trouble}>
      {!found ? (trouble ? <Trouble text={trouble} again={reload} /> : <Blank label="Latest mutations" columns={CHANGES} blank={9} dense bare />)
        : <Frame className="flex flex-1 flex-col">{found.lines.length === 0 ? <p className="p-(--pad) text-xs text-muted-foreground">None in the last 7 days.</p>
          : <DataTable rows={found.lines} label="Latest mutations" columns={CHANGES} id={({id}) => id} dense bare className={found.lines.length === 9 ? 'flex-1' : undefined} />}</Frame>}
    </Section>
  )
}
const column = columnsOf<Line>()
const CHANGES = column.columns([
  column.display({id: 'by', header: 'By', meta: {className: 'max-w-24 min-w-20 truncate sm:max-w-44 sm:min-w-32'}, cell: ({row}) => row.original.who?.name ?? 'Unknown'}),
  column.display({id: 'document', header: 'Document', meta: {lead: true, className: 'w-full min-w-24 font-mono font-normal'}, cell: ({row: {original}}) => {
    const {documents = [], changed = 0, dataset} = original
    return (
    <span className="block truncate text-muted-foreground"><span className={wentWrong(original) ? 'text-destructive' : 'text-foreground'}>{documents[0]}</span>{changed > 1 && ` +${changed - 1}`}<span className="max-sm:hidden"> {dataset}</span></span>
    )
  }}),
  column.display({id: 'time', header: 'Time', meta: {figures: true, className: 'text-muted-foreground whitespace-nowrap'}, cell: ({row}) => moment(row.original.time)}),
])

function Connect({dataset, closed, studio}: {dataset: string; closed: boolean; studio?: string}) {
  const code = `import {createClient} from '@sanity/client'

export const client = createClient({
  projectId: '${PROJECT}',
  dataset: '${dataset}',
  apiHost: '${location.origin}',
  apiVersion: '2025-02-19',
  useProjectHostname: false,
  useCdn: false,
})`
  const facts = [['Project ID', PROJECT], ['API', location.origin], ...(studio ? [['Studio', studio]] : [])] as [string, string][]
  return (
    <Section title="Connect" side={<span className="mr-(--end) flex items-center gap-1"><Button variant="ghost" size="sm" onClick={() => copy(agentPrompt({url: location.origin, project: PROJECT, dataset, private: closed}), 'Prompt')}>Copy agent prompt</Button><CopyButton text={code} what="Configuration" label="Copy the client configuration" /></span>}>
      <Frame className="flex flex-1 flex-col text-xs">
        <pre tabIndex={0} aria-label="Client configuration" className="flex-1 overflow-x-auto p-(--pad) font-mono leading-5">{coloured(code)}</pre>
        <dl>{facts.map(([label, value]) => (
          <div key={label} className="flex min-h-(--dense) items-center gap-(--near) border-t pr-(--end) pl-(--pad)"><dt className="w-20 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 flex-1 truncate font-mono">{bare(value)}</dd><CopyButton text={value} what={label} label={`Copy the ${label}`} /></div>
        ))}</dl>
      </Frame>
    </Section>
  )
}
/** Texts in green, words of the language in grey. */
const coloured = (code: string) => code.split(/('[^']*'|\b(?:import|from|export|const|false)\b)/).map((bit, n) => (n % 2 ? <span key={n} className={bit.startsWith("'") ? 'text-success' : 'text-muted-foreground'}>{bit}</span> : bit))
