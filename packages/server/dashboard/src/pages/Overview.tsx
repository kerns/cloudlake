import {type KeyboardEvent, type ReactNode, useEffect, useState} from 'react'
import {ArrowUpRightIcon, GlobeSimpleIcon, type Icon, IdentificationCardIcon, PencilSimpleLineIcon, PlugsConnectedIcon, ShieldCheckIcon, TerminalWindowIcon, UserPlusIcon} from '@phosphor-icons/react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Skeleton} from '@/components/ui/skeleton'
import {type Desk, openStudio, useDesk, website} from '../desk'
import {CopyButton, Frame, LinkButton, Mark, Page, Section, Sign, Status, Trouble, copy} from '../parts'
import {PROJECT, REGION, type Summary, VERSION, api, bare, base, lasted, moment, useFresh} from '../server'
import {DatasetsGlance} from './Datasets'
import {addPerson} from './People'
import {failingOf, failure} from './Webhooks'
import {addOrigin} from './Origins'
import {agentPrompt} from '../../../connect/prompt.mjs'

/** As the command line calls them, see packages/cli/src/regions.mjs. */
const REGIONS: Record<string, string> = {
  wnam: 'US West', enam: 'US East', weur: 'Western Europe', eeur: 'Eastern Europe', apac: 'Asia-Pacific', oc: 'Oceania',
  eu: 'Stored only in the EU', us: 'Stored only in the United States',
}
const LOOK_MS = 30_000

/** The one setting there is. It opens from the menu, on every page. */
export const changeName = ({name, setName, open}: Desk) => open({
  title: 'Project settings',
  fields: [{id: 'name', label: 'Name', start: name, hint: `You see the name here and on the sign-in page. The project ID is ${PROJECT}, and it cannot change.`}], action: 'Save name',
  send: async ({name: next = ''}) => {
    if (!next) return {field: 'name', text: 'Name is required.'}
    const {displayName} = await api<{displayName: string}>(base, 'PATCH', {displayName: next})
    setName(displayName)
    toast.success('Name saved')
  },
})

export function Overview() {
  const desk = useDesk()
  const {name, people, sites, hooks, datasets} = desk
  useFresh(people, sites, hooks, datasets)
  const lists = [people, sites, hooks, datasets]
  const [round, setRound] = useState(0)
  const trouble = lists.find((one) => one.trouble)?.trouble
  const failing = failingOf(hooks.rows)
  const admins = (people.rows ?? []).filter((one) => one.role === 'administrator').length
  const studio = openStudio(sites.rows)
  const next: Step[] = [
    ...(people.rows?.length === 1 ? [{id: 'people', icon: UserPlusIcon, title: 'Add an editor', text: 'Editors sign in to the Studio with their email and a password.', action: <Button size="sm" variant="outline" onClick={() => addPerson(desk)}>Add person</Button>}] : []),
    ...(people.rows && admins === 1 ? [{id: 'admin', icon: ShieldCheckIcon, title: 'Add a second admin', text: 'Another admin can let you back in if you lose your password.', action: <LinkButton size="sm" variant="outline" href="#/people">Go to People</LinkButton>}] : []),
    ...(sites.rows && !website(sites.rows) ? [{id: 'site', icon: GlobeSimpleIcon, title: 'Allow your website', text: 'You only need this if your website queries from the browser.', action: <Button size="sm" variant="outline" onClick={() => addOrigin(desk)}>Add origin</Button>}] : []),
  ]
  const dataset = datasets.rows?.find((one) => one.name === 'production')?.name ?? datasets.rows?.[0]?.name ?? 'production'
  const closed = datasets.rows?.find((one) => one.name === dataset)?.aclMode === 'private'

  return (
    <Page title={name} sign={<Mark className="size-14 max-sm:hidden" />}
      text={[REGIONS[REGION], VERSION && `Version ${VERSION}`].filter(Boolean).join(' · ') || undefined}
      action={studio && <LinkButton href={studio.origin} target="_blank" rel="noopener">Open Studio<ArrowUpRightIcon /></LinkButton>}>
      {trouble && <Trouble text={trouble} again={() => { setRound(round + 1); for (const one of lists) void one.reload() }} />}
      {failing.length > 0 && (
        <Frame><ul aria-label="Needs attention">
          {failing.map(({id, name: hook, last}) => (
            <li key={id} className="flex min-h-(--row) items-center gap-4 border-t px-(--pad) py-(--lines) text-xs first:border-t-0">
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 wrap-anywhere"><Status tone="bad"><span className="font-medium">{hook}</span></Status><span className="text-muted-foreground max-lg:basis-full max-lg:pl-[15px]">{failure(last![0]!)}, {moment(last![0]!.createdAt)}</span></span>
              <LinkButton size="sm" variant="outline" href={`#/webhooks/${id}`} aria-label={`Deliveries of ${hook}`}>View deliveries</LinkButton>
            </li>
          ))}
        </ul></Frame>
      )}
      <DatasetsGlance />
      <Traffic key={`traffic ${round}`} quiet={Boolean(trouble)} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-(--gap) gap-y-(--between) xl:grid-cols-2">
        <Connect dataset={dataset} />
        <Addresses studio={studio?.origin} prompt={agentPrompt({url: location.origin, project: PROJECT, dataset, private: closed})} />
      </div>
      {next.length > 0 && <Next steps={next} />}
    </Page>
  )
}

interface Step { id: string; icon: Icon; title: string; text: string; action: ReactNode }
const Next = ({steps}: {steps: Step[]}) => (
  <Section title="Next steps">
    <Frame><ul className="text-xs">{steps.map(({id, icon, title, text, action}) => (
      <li key={id} className="flex min-h-(--row) items-center gap-3 border-t px-(--pad) py-(--lines) first:border-t-0">
        <Sign of={icon} /><span className="grid min-w-0 flex-1 gap-x-6 lg:grid-cols-[11rem_minmax(0,1fr)]"><span className="font-medium">{title}</span><span className="text-pretty text-muted-foreground">{text}</span></span>{action}
      </li>
    ))}</ul></Frame>
  </Section>
)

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

const HEIGHT = 44
const clock = (time: string, plus = 0) => new Date(Date.parse(time) + plus * 3600_000).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})
const percent = (part: number, all: number) => (all ? (part / all).toLocaleString(undefined, {style: 'percent', maximumFractionDigits: 1}) : 'None')

/** Requests by the hour, in one quiet line: the figures first, the bars beside them. */
function Traffic({quiet}: {quiet: boolean}) {
  const {found, trouble, reload} = useLook<Summary>(`${base}/log/summary`)
  const [at, setAt] = useState<number>()
  if (!found) return quiet ? null : (
    <Section title="Requests" side="Last 24 hours">{trouble ? <Trouble text={trouble} again={reload} />
      : <Frame className="relative p-(--pad)"><span role="status" className="sr-only">Loading</span><Skeleton className="h-11 w-full" /></Frame>}</Section>
  )
  const {hours, median, p95} = found
  const sum = (key: 'count' | 'failed' | 'cached') => hours.reduce((all, hour) => all + hour[key], 0)
  const all = {count: sum('count'), failed: sum('failed'), cached: sum('cached')}
  const most = Math.max(1, ...hours.map((hour) => hour.count))
  const one = at === undefined ? undefined : hours[at]
  const {count, failed, cached} = one ?? all
  const width = 100 / hours.length
  const told = (hour: Summary['hours'][number]) => `${clock(hour.time)} to ${clock(hour.time, 1)}: ${hour.count.toLocaleString()} requests, ${hour.failed.toLocaleString()} failed`
  const step = (event: KeyboardEvent) => {
    const last = hours.length - 1, from = at ?? last
    const to = {ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, Home: 0, End: last}[event.key]
    if (to === undefined) return
    event.preventDefault()
    setAt(Math.min(last, Math.max(0, to)))
  }
  // Of one hour there are no times.
  const facts: [string, ReactNode][] = [
    ['Total', count.toLocaleString()], ['From cache', percent(cached, count)], ['Failed', failed ? percent(failed, count) : 'None'],
    ['Median', one || median === null ? '–' : lasted(median)], ['p95', one || p95 === null ? '–' : lasted(p95)],
  ]
  return (
    <Section title="Requests" trouble={trouble} side={one ? `${clock(one.time)} to ${clock(one.time, 1)}` : 'Last 24 hours'}>
      <Frame className="flex flex-col gap-(--pad) p-(--pad) text-xs lg:flex-row lg:items-center lg:justify-between lg:gap-(--block)">
        <dl className="grid grid-cols-3 gap-x-(--gap) gap-y-(--near) sm:grid-cols-5 lg:flex lg:gap-x-(--block)">
          {facts.map(([label, value]) => <div key={label} className="min-w-14"><dt className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">{label}{label === 'Failed' && failed > 0 && <span aria-hidden className="size-1.5 bg-(--lost)" />}</dt><dd className="text-sm font-semibold whitespace-nowrap tabular-nums">{value}</dd></div>)}
        </dl>
        <svg role="slider" tabIndex={0} aria-label="Requests by the hour" aria-valuemin={1} aria-valuemax={hours.length} aria-valuenow={(at ?? hours.length - 1) + 1} aria-valuetext={told(hours[at ?? hours.length - 1]!)}
          width="100%" height={HEIGHT} className="block touch-pan-y overflow-visible rounded-sm outline-offset-4 outline-ring focus-visible:outline-2 lg:max-w-md" onKeyDown={step} onFocus={() => setAt((old) => old ?? hours.length - 1)} onBlur={() => setAt(undefined)}
          onPointerLeave={({pointerType}) => pointerType === 'mouse' && setAt(undefined)}>
          {hours.map((hour, n) => {
            // An hour without requests has a flat line. Failed ones have a mark of their own under the bar, paler while they are few.
            const tall = hour.count ? Math.max(3, (hour.count / most) * (HEIGHT - 8)) : 1
            return (
              <g key={hour.time} onPointerEnter={() => setAt(n)} onPointerDown={() => setAt(n)}>
                <rect x={`${n * width}%`} y={0} width={`${width}%`} height={HEIGHT} fill="transparent" />
                <rect x={`${n * width + width * 0.14}%`} y={HEIGHT - 7 - tall} width={`${width * 0.72}%`} height={tall} className={!hour.count ? 'fill-(--edge)' : at === n ? 'fill-(--signal)' : 'fill-(--bar)'} />
                {hour.failed > 0 && <rect x={`${n * width + width * 0.14}%`} y={HEIGHT - 3} width={`${width * 0.72}%`} height={2} className={hour.failed / hour.count > 0.05 ? 'fill-(--lost)' : 'fill-(--lost)/45'} />}
              </g>
            )
          })}
        </svg>
      </Frame>
    </Section>
  )
}

function Connect({dataset}: {dataset: string}) {
  const code = `import {createClient} from '@sanity/client'

export const client = createClient({
  projectId: '${PROJECT}',
  dataset: '${dataset}',
  apiHost: '${location.origin}',
  apiVersion: '2025-02-19',
  useProjectHostname: false,
  useCdn: false,
})`
  return (
    <Section title="Connect a website">
      <Frame className="relative flex flex-1 flex-col bg-(--well)! text-xs">
        <div className="absolute top-2 right-2 rounded-(--corner) bg-(--well)"><CopyButton text={code} what="Configuration" label="Copy the client configuration" /></div>
        <pre tabIndex={0} aria-label="Client configuration" className="flex-1 overflow-x-auto p-(--pad) font-mono leading-5">{coloured(code)}</pre>
      </Frame>
    </Section>
  )
}

const Addresses = ({studio, prompt}: {studio?: string; prompt: string}) => (
  <Section title="Project">
    <Frame className="flex flex-1 flex-col text-xs"><dl className="flex flex-1 flex-col">{([['Project ID', PROJECT, IdentificationCardIcon], ['API', location.origin, PlugsConnectedIcon], ...(studio ? [['Studio', studio, PencilSimpleLineIcon]] : [])] as [string, string, Icon][]).map(([label, value, Shape]) => (
      <div key={label} className="flex min-h-(--row) flex-1 items-center gap-3 border-t pr-(--end) pl-(--pad) first:border-t-0"><Sign of={Shape} /><dt className="w-20 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 flex-1 truncate font-medium">{value === studio ? <a href={studio} target="_blank" rel="noopener" className="underline-offset-4 hover:underline">{bare(studio)}</a> : bare(value)}</dd><CopyButton text={value} what={label} label={`Copy the ${label}`} /></div>
    ))}</dl>
      <div className="flex min-h-(--row) items-center gap-3 border-t px-(--pad) py-(--near)"><Sign of={TerminalWindowIcon} /><p className="min-w-0 flex-1 text-pretty text-muted-foreground">Paste the prompt into a coding agent, and it connects your website.</p><Button variant="outline" size="sm" onClick={() => copy(prompt, 'Prompt')}>Copy prompt</Button></div>
    </Frame>
  </Section>
)

/** Texts in teal, words of the language in grey. */
const coloured = (code: string) => code.split(/('[^']*'|\b(?:import|from|export|const|false)\b)/).map((bit, n) => (n % 2 ? <span key={n} className={bit.startsWith("'") ? 'text-success' : 'text-muted-foreground'}>{bit}</span> : bit))
