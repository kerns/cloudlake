// What this server was asked and what it sent, as it happens.
import {type ReactNode, useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {BroadcastIcon, DotsThreeCircleIcon, type Icon, ImageSquareIcon, MagnifyingGlassIcon, PencilSimpleIcon, PulseIcon, SignInIcon, WebhooksLogoIcon} from '@phosphor-icons/react'
import {cn} from 'cn'
import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {studios, useDesk} from '../desk'
import {Address, Code, Facts, Frame, LinkButton, None, Page, Pick, Trouble, useWindow} from '../parts'
import {type Kind, type Line, type LogPage, PROJECT, type Site, api, bare, base, exactly, here, lasted, moment, part, useFresh, wentWrong} from '../server'
import {Blank, DataTable, columnsOf} from '../table'
import {addOrigin} from './Origins'

/** On a line, and in the filter. */
const KINDS: Record<Kind, [string, string, Icon]> = {
  read: ['Query', 'Queries', MagnifyingGlassIcon], change: ['Mutation', 'Mutations', PencilSimpleIcon], file: ['Asset', 'Assets', ImageSquareIcon], live: ['Listener', 'Listeners', BroadcastIcon],
  webhook: ['Webhook', 'Webhooks', WebhooksLogoIcon], signin: ['Sign-in', 'Sign-ins', SignInIcon], other: ['Other', 'Other requests', DotsThreeCircleIcon],
}
const KindOf = ({kind}: Line) => {
  const [title, , Shape] = KINDS[kind]
  return <span className="flex items-center gap-2"><Shape aria-hidden className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{title}</span></span>
}
const SLOW_MS = 500
const LOOK_MS = 2000
const PAGE = 100
/** More than this is slow to show, and nobody reads it. */
const MOST = 2000

interface Wanted { kind: string; state: string; from: string; text: string }
const ALL: Wanted = {kind: '', state: '', from: '', text: ''}
/** The filters are part of the page's address: somebody comes back to them, and can send them on. */
const inAddress = (): Wanted => ({...ALL, ...Object.fromEntries([...new URLSearchParams(location.hash.split('?')[1])].filter(([name]) => name in ALL))})

const address = ({kind, state, from, text}: Wanted, more: Record<string, string>) => {
  const asked = {kind, from, text, failed: state === 'failed' ? 'true' : '', slow: state === 'slow' ? String(SLOW_MS) : '', ...more}
  return `${base}/log?${new URLSearchParams(Object.entries(asked).filter(([, value]) => value))}`
}

/** `more` on top of `lines`: each once, newest first. */
function together(more: Line[], lines: Line[]) {
  const known = new Set(lines.map(({id}) => id))
  return [...more.filter(({id}) => !known.has(id)), ...lines].sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0))
}

/** Which of two lines was written later. */
function later(a: string, b: string) {
  const [[an = 0, ai = 0], [bn = 0, bi = 0]] = [a, b].map((id) => id.split('-').map(Number)) as [number[], number[]]
  return an > bn || (an === bn && ai > bi) ? a : b
}

interface Shown { lines: Line[]; older: string | null; since: string | null }

/** The lines that match, and new ones as they come. While `calm`, those wait to be asked for. */
function useLog(wanted: Wanted, paused: boolean, calm: () => boolean) {
  const [shown, setShown] = useState<Shown>()
  const [held, setHeld] = useState(0)
  const [trouble, setTrouble] = useState<string>()
  /** Fetching older lines: under way, or why it did not work. */
  const [further, setFurther] = useState<{busy?: boolean; trouble?: string}>({})
  const [again, setAgain] = useState(0)
  /** `search` counts the searches: what comes back for an earlier one is not shown. */
  const now = useRef({paused, calm, waiting: [] as Line[], cut: [] as string[], search: 0})
  Object.assign(now.current, {paused, calm})
  const {kind, state, from, text} = wanted

  /** Shows what waited; the newest of it. */
  const release = useCallback(() => {
    const {waiting, cut} = now.current
    Object.assign(now.current, {waiting: [], cut: []})
    setHeld(0)
    setShown((old) => {
      if (!old || waiting.length === 0) return old
      const lines = together(waiting, old.lines)
      const gone = [...lines.splice(MOST).map(({id}) => id), ...cut]
      // "Show older" goes on from the last written of them: they are sorted by when they began.
      return gone.length ? {...old, lines, older: gone.reduce(later).replace(/\d+$/, (n) => String(Number(n) + 1))} : {...old, lines}
    })
    return waiting[0]?.id
  }, [])

  useEffect(() => {
    const mine = ++now.current.search
    const over = () => mine !== now.current.search
    let timer: ReturnType<typeof setTimeout>
    let newer: string | undefined
    Object.assign(now.current, {waiting: [], cut: []})
    setHeld(0)
    setShown(undefined)
    setTrouble(undefined)
    setFurther({})
    // Each look waits for the one before it.
    const look = async () => {
      if (newer === undefined || !(document.hidden || now.current.paused)) {
        try {
          const page = await api<LogPage>(address({kind, state, from, text}, newer === undefined ? {limit: String(PAGE)} : {after: newer, limit: '1000'}), 'GET', undefined, 20)
          if (over()) return
          setTrouble(undefined)
          if (newer === undefined) setShown(page)
          else {
            const waiting = together(page.lines, now.current.waiting)
            // Of those that do not fit, only the last written matters: "Show older" begins there.
            const cut = [...now.current.cut, ...waiting.splice(MOST).map(({id}) => id)]
            Object.assign(now.current, {waiting, cut: cut.length ? [cut.reduce(later)] : []})
            // It may have been paused while this was on its way.
            if (now.current.paused || now.current.calm()) setHeld(now.current.waiting.length)
            else release()
          }
          newer = page.newer
        } catch (error) {
          if (over()) return
          setTrouble((error as Error).message)
        }
      }
      timer = setTimeout(look, LOOK_MS)
    }
    void look()
    return () => { now.current.search++; clearTimeout(timer) }
  }, [kind, state, from, text, again, release])

  /** Gets older lines; the first of them, when there are any. */
  const goBack = async (): Promise<Line | undefined> => {
    if (!shown?.older || further.busy) return
    const mine = now.current.search
    setFurther({busy: true})
    try {
      const page = await api<LogPage>(address(wanted, {before: shown.older, limit: String(PAGE)}), 'GET', undefined, 20)
      if (mine !== now.current.search) return
      setShown((old) => old && {lines: together(page.lines, old.lines), older: old.older === shown.older ? page.older : old.older, since: page.since ?? old.since})
      setFurther({})
      return page.lines[0]
    } catch (error) {
      if (mine === now.current.search) setFurther({trouble: (error as Error).message})
    }
  }
  return {shown, held, trouble, release, further, goBack, reload: () => setAgain(again + 1)}
}

/** Puts the keyboard on a line, when the button that had it is gone and nothing else took it. */
const focusLine = (id?: string) => setTimeout(() => {
  if (id && document.activeElement === document.body) document.getElementById(`at-${id}`)?.focus({preventScroll: true})
}, 50)

export function Log() {
  const desk = useDesk()
  const {sites} = desk
  useFresh(sites)
  const [wanted, setWanted] = useState(inAddress)
  const [typed, setTyped] = useState(wanted.text)
  const [paused, setPaused] = useState(false)
  const [open, setOpen] = useState<string>()
  const list = useRef<HTMLDivElement>(null)
  const want = (change: Partial<Wanted>) => { setOpen(undefined); setWanted((old) => ({...old, ...change})) }
  useEffect(() => {
    const timer = setTimeout(() => { if (typed.trim() !== wanted.text) want({text: typed.trim()}) }, 350)
    return () => clearTimeout(timer)
  }, [typed, wanted.text])
  useEffect(() => {
    const asked = String(new URLSearchParams(Object.entries(wanted).filter(([, value]) => value)))
    history.replaceState(null, '', `#/log${asked && `?${asked}`}`)
  }, [wanted])
  useEffect(() => {
    // From the menu, or back: as the address says.
    const moved = () => {
      if (here() !== 'log') return
      const asked = inAddress()
      setTyped(asked.text)
      want(asked)
    }
    addEventListener('hashchange', moved)
    return () => removeEventListener('hashchange', moved)
  }, [])
  // Nothing moves under somebody who is reading: a line is open, or the top is out of sight.
  const calm = () => open !== undefined || (list.current?.getBoundingClientRect().top ?? 0) < 48
  const {shown, held, trouble, release, further, goBack, reload} = useLog(wanted, paused, calm)
  const narrowed = Object.values(wanted).some(Boolean)

  // Also those that are not on the list: they are often what somebody looks for.
  const [seen, setSeen] = useState<string[]>([])
  useEffect(() => {
    const more = (shown?.lines ?? []).flatMap(({from}) => from ?? [])
    setSeen((old) => (more.every((one) => old.includes(one)) ? old : [...new Set([...old, ...more])].slice(0, 50)))
  }, [shown])
  const origins = [...new Set([...(sites.rows ?? []).map(({origin}) => origin).filter((one) => !one.includes('*')), ...seen])]

  const search = useRef<HTMLInputElement>(null)
  const clear = () => { setTyped(''); want(ALL); search.current?.focus() }
  const showNew = () => {
    setOpen(undefined)
    focusLine(release())
    scrollTo({top: 0})
  }
  const showOlder = async () => {
    focusLine((await goBack())?.id)
  }

  // From is the first to go when there is little room.
  const roomy = useWindow('(min-width: 87.5rem)')
  const table = {own: 'log', spare: roomy ? SPARE : TIGHT, dense: true, label: 'Log', className: 'xl:table-fixed', columns: COLUMNS, id: idOf, group: dayOf}
  const latest = useRef(desk)
  latest.current = desk
  const detail = useMemo(() => ({
    open, onOpen: setOpen, name: named, of: (line: Line) => <About line={line} sites={sites.rows} onAdd={(origin) => addOrigin(latest.current, origin)} />,
  }), [open, sites.rows])

  return (
    <Page wide title="Log" text="You see requests and webhook deliveries from the last 7 days. We do not record tokens, passwords or IP addresses."
      command={['Tail', `npx cloudlake log --follow -c ${PROJECT}`]}>
      <section ref={list} aria-label="Requests">
      <div className="relative z-10 -mt-(--near) bg-(--pane) py-(--near) md:sticky md:top-0">
      <div role="search" aria-label="Log" className="flex flex-wrap gap-2">
        <div className="flex min-w-56 flex-1 gap-2 max-xl:basis-full"><span className="relative min-w-0 flex-1"><MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" /><Input ref={search} type="search" aria-label="Search the log" placeholder="Search queries, paths, IDs, tags" maxLength={200} className="pl-9!" value={typed} onChange={(event) => setTyped(event.target.value)} /></span>
          {held > 0 && <span className="shrink-0 max-md:fixed max-md:bottom-4 max-md:left-1/2 max-md:-translate-x-1/2 max-md:rounded-md max-md:bg-popover max-md:shadow-md"><Button variant="outline" onClick={showNew}>Show {held} new</Button></span>}
        </div>
        <Pick wide label="Kind" value={wanted.kind} onPick={(kind) => want({kind})} options={[['', 'All kinds'], ...Object.entries(KINDS).map(([id, [, title]]): [string, string] => [id, title])]} />
        <Pick wide label="Status" value={wanted.state} onPick={(state) => want({state})} options={[['', 'All statuses'], ['failed', 'Failed'], ['slow', `Slower than ${SLOW_MS} ms`]]} />
        <Pick wide label="Origin" value={wanted.from} onPick={(from) => want({from})} options={[['', 'All origins'], ...origins.map((origin): [string, string] => [origin, bare(origin)])]} />
        <Button variant="outline" className="min-w-24 max-sm:grow max-sm:basis-[calc(50%-(--spacing(1)))]" onClick={() => setPaused(!paused)}><span aria-hidden data-slot="dot" data-tone={paused ? 'idle' : trouble ? 'bad' : 'good'} />{paused ? 'Resume' : 'Pause'}</Button>
      </div>
      </div>
        {/* Said to everybody; shown when there is something to know, over the page but never over the heads or the filters. */}
        <div className="pointer-events-none fixed inset-x-4 bottom-4 z-20 flex justify-center max-md:bottom-20 md:pl-62">
          <p role="status" className={cn('min-w-0 text-xs wrap-anywhere', trouble && shown && !paused ? 'rounded-md border bg-popover px-(--near) py-2 text-destructive shadow-md' : 'sr-only')}>
            {paused ? 'Paused' : !shown ? (trouble ? '' : 'Loading…') : trouble ? `Not updating: ${trouble}` : held ? 'New requests' : shown.lines.length ? 'Live' : 'Live, no matches yet'}
          </p>
        </div>
        {!shown ? (trouble ? <Trouble text={trouble} again={reload} /> : <Blank {...table} blank={12} />) : (
          shown.lines.length > 0 ? <Frame><DataTable {...table} rows={shown.lines} detail={detail} /></Frame>
            : shown.older ? <None title={`Nothing since ${moment(shown.since!)}`} text="Select Show older to search further back." />
              : narrowed ? <None title="No matches in the last 7 days" text="Try another search, or clear the filters." action={<Button variant="outline" onClick={clear}>Clear filters</Button>} />
                : <None icon={PulseIcon} title="No requests yet" text="You see a request here a few seconds after it is made." />
        )}
        {shown?.older && (
          <div className="flex flex-wrap items-center gap-3 pt-(--near)">
            <Button variant="outline" aria-disabled={further.busy || undefined} onClick={showOlder}>{further.busy ? 'Loading…' : 'Show older'}</Button>
            {further.trouble && <p role="alert" className="min-w-0 flex-1 text-xs wrap-anywhere text-destructive">{further.trouble}</p>}
          </div>
        )}
      </section>
    </Page>
  )
}

/** Of the days before today. */
const dayOf = ({time}: Line) => {
  const day = new Date(time)
  return day.toDateString() === new Date().toDateString() ? undefined : day.toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long'})
}

/** The status, or why there is none that counts. */
function result({status, blocked}: Line) {
  if (blocked) return 'Blocked'
  if (status === null) return 'No response'
  return String(status)
}
/** Without the version of the API, which says nothing. */
const short = (path = '') => path.replace(/^\/v(\d[\d-]*|X)(?=\/)/, '')
const listed = ({documents = [], changed = 0}: Line) => `${documents.join(', ')}${changed > documents.length ? ` and ${changed - documents.length} more` : ''}`

/** What it was about, in words and in code. */
function about(line: Line): string[] {
  const {kind, method, path, query, documents, error, webhook} = line
  if (webhook) return [webhook.name, listed(line)]
  if (kind === 'signin') return [path?.endsWith('logout') ? 'Signed out' : error || wentWrong(line) ? 'Sign-in failed' : 'Signed in']
  return ['', documents ? listed(line) : query ? query.trim().replace(/\s+/g, ' ') : kind === 'file' && method === 'GET' ? path?.split('/').pop() ?? '' : `${method} ${short(path)}`]
}
function asker({kind, who, from, program}: Line): ReactNode {
  if (who) return who.name
  if (kind === 'webhook') return 'Cloudlake'
  return from ? bare(from) : program ?? 'Unknown'
}

const idOf = ({id}: Line) => id
const named = (line: Line) => [...about(line).filter(Boolean), exactly(line.time)].join(', ')
/** Narrower windows have two lines for each request, wider ones a column for each thing. */
const WIDE = 'max-xl:hidden'
const SPARE = ['dataset', 'client', 'tag', 'cache']
const TIGHT = [...SPARE, 'from']
const column = columnsOf<Line>()
const Result = ({line}: {line: Line}) => <span className={wentWrong(line) ? 'text-destructive' : 'text-muted-foreground'}>{result(line)}</span>
const Took = ({ms}: Line) => <span className={ms >= SLOW_MS ? 'text-warning' : 'text-muted-foreground'}>{lasted(ms)}</span>
const COLUMNS = column.columns([
  column.accessor('time', {header: 'Time', size: 108, minSize: 100, enableSorting: false, meta: {className: cn(WIDE, 'text-muted-foreground tabular-nums whitespace-nowrap')}, cell: ({getValue}) => exactly(getValue())}),
  column.display({id: 'status', header: 'Status', size: 80, minSize: 64, meta: {className: cn(WIDE, 'truncate tabular-nums')}, cell: ({row}) => <Result line={row.original} />}),
  column.display({id: 'kind', header: 'Kind', size: 108, minSize: 96, meta: {className: cn(WIDE, 'truncate')}, cell: ({row}) => <KindOf {...row.original} />}),
  column.display({id: 'request', header: 'Request', meta: {lead: true, className: 'max-xl:w-full xl:w-auto font-normal', second: 'xl:hidden'}, cell: ({row: {original: line}}) => {
    const [said, code] = about(line)
    const Shape = KINDS[line.kind][2]
    return (
      <>
        <span className="flex gap-4 text-muted-foreground tabular-nums xl:hidden"><span className="w-20 whitespace-nowrap">{exactly(line.time)}</span><Result line={line} /><span className="min-w-0 flex-1 truncate max-sm:hidden">{asker(line)}</span><span className="ml-auto whitespace-nowrap"><Took {...line} /></span></span>
        <span className="block truncate"><span className="mr-3 inline-flex w-20 items-center gap-1.5 align-bottom text-muted-foreground xl:hidden"><Shape aria-hidden className="size-4 shrink-0" />{KINDS[line.kind][0]}</span>{said}{said && code && ', '}{code && <span className={line.query && !line.documents ? 'font-mono' : undefined}>{code}</span>}</span>
      </>
    )
  }}),
  column.display({id: 'from', header: 'From', size: 180, meta: {className: cn(WIDE, 'truncate text-muted-foreground')}, cell: ({row}) => asker(row.original)}),
  column.display({id: 'dataset', header: 'Dataset', size: 104, minSize: 88, meta: {className: cn(WIDE, 'truncate text-muted-foreground')}, cell: ({row}) => row.original.dataset}),
  column.display({id: 'client', header: 'Client', size: 128, meta: {className: cn(WIDE, 'truncate text-muted-foreground')}, cell: ({row}) => row.original.program}),
  column.display({id: 'tag', header: 'Tag', size: 120, meta: {className: cn(WIDE, 'truncate text-muted-foreground')}, cell: ({row}) => row.original.tag}),
  column.display({id: 'cache', header: 'Cache', size: 72, meta: {className: cn(WIDE, 'text-muted-foreground')}, cell: ({row}) => row.original.cached && 'Hit'}),
  column.display({id: 'took', header: 'Duration', size: 88, minSize: 80, meta: {figures: true, className: cn(WIDE, 'whitespace-nowrap')}, cell: ({row}) => <Took {...row.original} />}),
  column.display({id: 'more', size: 48, meta: {end: true}}),
])

/** Longer addresses are refused by servers, Cloudflare's among them. */
const MOST_ADDRESS = 12_000
/**
 * The same query in Vision, in the Studio it came from or else the first. Vision takes the address
 * of a request. Nothing when that would be another query: the log cuts long ones and leaves
 * secrets out, and Vision cannot show a release.
 */
function inVision({kind, path = '', query, params, perspective, from}: Line, sites?: Site[]) {
  const known = studios(sites)
  const studio = known.find(({origin}) => origin === from) ?? known[0]
  if (!studio || kind !== 'read' || !query || query.length > 4_000 || !/^\/v[^/]+\/data\/query\/[^/]+$/.test(path) || typeof params === 'string') return
  const view = perspective?.replace(/^\["(\w+)"\]$/, '$1')
  if (view && !['raw', 'published', 'drafts', 'previewDrafts'].includes(view)) return
  const given = Object.entries(params ?? {}).map(([name, value]) => [`$${name}`, JSON.stringify(value)] as const)
  if (given.some(([, value]) => value.includes('"(hidden)"'))) return
  const asked = `${location.origin}${path}?${new URLSearchParams([['query', query], ...given, ...(view ? [['perspective', view]] : [])] as string[][])}`
  const address = `${studio.origin}/vision?${new URLSearchParams({'vision[url]': asked})}`
  return address.length > MOST_ADDRESS ? undefined : address
}

function About({line, sites, onAdd}: {line: Line; sites?: Site[]; onAdd: (origin: string) => void}) {
  const vision = inVision(line, sites)
  const {time, method, path, dataset, status, ms, cached, blocked, error, who, from, program, tag, query, params, perspective, documents, webhook} = line
    const facts: [string, ReactNode][] = [
    ['Time', new Date(time).toLocaleString(undefined, {dateStyle: 'long', timeStyle: 'medium'})],
    ['Response', status === null ? `None after ${lasted(ms)}` : `${status} in ${lasted(ms)}${cached ? ', cache hit' : ''}${blocked ? ', blocked by CORS' : ''}`],
    ['Identity', who && (who.type === 'token' ? `${who.name} (API token)` : who.name)],
    ['Origin', from && <Address key="from">{from}</Address>],
    ['Client', program],
    ['Request tag', tag],
    ['Dataset', dataset],
    ['Perspective', perspective],
    ['Documents', documents && listed(line)],
    ['Sent to', webhook?.host],
    ['Request', path && `${method} ${path}`],
  ]
  return (
    <div className="flex flex-col gap-(--pad) p-(--pad) pt-(--near)">
      {(blocked || error) && (
        <div className="flex flex-col items-start gap-3">
          {blocked && <p className="wrap-anywhere">{from ?? 'This origin'} is not an allowed CORS origin, so the browser blocked the response.</p>}
          {error && <p className="wrap-anywhere text-destructive">{error}</p>}
          {blocked && from && <Button variant="outline" onClick={() => onAdd(from)}>Add origin</Button>}
        </div>
      )}
      <Facts of={facts} />
      {query && <Code title="Query">{query.trim()}</Code>}
      {params && <Code title="Params">{typeof params === 'string' ? params : JSON.stringify(params, null, 2)}</Code>}
      {vision && <LinkButton variant="outline" className="self-start" href={vision} target="_blank" rel="noopener">Open in Vision</LinkButton>}
      {webhook && <LinkButton variant="outline" className="self-start" href={`#/webhooks/${part(webhook.id)}`}>View deliveries</LinkButton>}
    </div>
  )
}
