import {useCallback, useEffect, useMemo} from 'react'
import {GlobeSimpleIcon, ProhibitIcon} from '@phosphor-icons/react'
import {ShieldCheck, ShieldOff} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {type Desk, isLocal, loadSites, useDesk} from '../desk'
import {Address, Lead, More, None, Page, Section, SiteLink, focusHeading} from '../parts'
import {Trash} from '../icons'
import {type LogPage, type Site, PROJECT, api, bare, base, date, here, moment, useFresh, useList} from '../server'
import {Listed, columnsOf} from '../table'

const save = (origin: string, allowCredentials: boolean) => api(`${base}/cors`, 'POST', {origin, allowCredentials})

/** `https://www.example.com` from whatever was typed, or nothing. */
function originOf(typed: string) {
  const url = URL.parse(/^https?:\/\//.test(typed) ? typed : `${/^(localhost|127\.)/.test(typed) ? 'http' : 'https'}://${typed}`)
  // The parser spells a star in a host name out.
  const host = url?.host.replaceAll('%2A', '*') ?? ''
  return url && /^[^.]*localhost(:|$)|^\d|\.[a-z0-9-]{2,}(:|$)/.test(host) ? `${url.protocol}//${host}` : undefined
}

export const addOrigin = ({open, sites}: Desk, start?: string, credentials = false) => open({
  title: 'Add CORS origin',
  fields: [
    {id: 'origin', label: 'Origin', type: 'url', start, placeholder: 'https://www.example.com', code: true, hint: 'You can use a wildcard in the host, such as https://*.example.com.'},
    {id: 'credentials', label: 'Allow credentials', kind: 'check', start: credentials ? 'yes' : '', hint: 'A Studio needs this. People can sign in from this origin, so only allow it for origins you control.'},
  ],
  action: 'Add origin',
  send: async ({origin: typed = '', credentials}) => {
    const origin = originOf(typed)
    if (!origin) return {field: 'origin', text: 'Enter an origin, such as https://www.example.com.'}
    const known = (await loadSites()).find((one) => one.origin === origin)
    // Adding credentials to one that is there is fine; taking them away is asked for elsewhere.
    if (known && (known.allowCredentials || credentials !== 'yes')) return {field: 'origin', text: `${bare(origin)} is already on the list.`}
    await save(origin, credentials === 'yes')
    void sites.reload()
    toast.success(`${bare(origin)} added`)
  },
})

const column = columnsOf<Site>()
const COLUMNS = column.columns([
  column.accessor(({origin}) => bare(origin), {id: 'origin', header: 'Origin', meta: {lead: true}, cell: ({row: {original: {origin}}}) => <Lead of={GlobeSimpleIcon}><SiteLink origin={origin} /></Lead>}),
  column.accessor(({allowCredentials}) => (allowCredentials ? 'Allowed' : 'Not allowed'), {id: 'credentials', header: 'Credentials', meta: {className: 'whitespace-nowrap'}}),
  column.accessor('createdAt', {header: 'Added', sortDescFirst: true, meta: {className: 'max-lg:hidden text-muted-foreground whitespace-nowrap'}, cell: ({getValue}) => date(getValue())}),
  column.display({id: 'more', meta: {end: true}, cell: ({row}) => <Actions of={row.original} />}),
])
function Actions({of: one}: {of: Site}) {
  const {sites, ask} = useDesk()
  const allow = () => ask({
    title: `Allow credentials for ${bare(one.origin)}?`, action: 'Allow credentials',
    text: 'A Studio needs this. Code on this origin can then act as any user who signs in there.',
    run: async () => { await save(one.origin, true); sites.set(one, {allowCredentials: true}); await sites.reload(); toast.success(`Credentials allowed for ${bare(one.origin)}`) },
  })
  const block = () => ask({
    title: `Disallow credentials for ${bare(one.origin)}?`, action: 'Disallow credentials',
    text: 'People can no longer sign in from this origin. Those who are signed in stay signed in until you remove the origin.',
    run: async () => { await save(one.origin, false); sites.set(one, {allowCredentials: false}); await sites.reload(); toast.success(`Credentials disallowed for ${bare(one.origin)}`) },
  })
  const remove = () => ask({
    title: `Remove ${bare(one.origin)}?`, action: 'Remove origin', gone: true,
    text: one.allowCredentials ? 'Within 10 seconds, browsers block requests from this origin. A Studio there stops working.' : 'Within 10 seconds, browsers block requests from this origin. Requests from a server keep working.',
    run: async () => { await api(`${base}/cors/${one.id}`, 'DELETE'); void sites.reload(); toast.success(`${bare(one.origin)} removed`); focusHeading() },
  })
  return <More of={bare(one.origin)} actions={[one.allowCredentials ? {title: 'Disallow credentials…', icon: ShieldOff, run: block} : {title: 'Allow credentials…', icon: ShieldCheck, run: allow}, {title: 'Remove…', icon: Trash, gone: true, run: remove}]} />
}

/** An origin the browser turned away, because it is not on the list. No link: anybody can put an address there. */
interface Refused { origin: string; requests: number; last: string }
const BLOCKED_SHOWN = 5

/** Newest first. The log goes back 7 days. */
async function loadBlocked(): Promise<Refused[]> {
  const {lines} = await api<LogPage>(`${base}/log?blocked=true&limit=1000`)
  const found = new Map<string, Refused>()
  for (const {from, time} of lines) {
    if (!from) continue
    const one = found.get(from) ?? {origin: from, requests: 0, last: time}
    one.requests++
    found.set(from, one)
  }
  return [...found.values()]
}
const covers = (pattern: string, origin: string) =>
  new RegExp(`^${pattern.split('*').map((bit) => bit.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(origin)

const turned = columnsOf<Refused>()
const BLOCKED = turned.columns([
  turned.accessor(({origin}) => bare(origin), {id: 'origin', header: 'Origin', meta: {lead: true}, cell: ({row: {original: {origin}}}) => <Lead of={ProhibitIcon} tone="bad"><Address before={/^https:\/\//.exec(origin)?.[0]}>{bare(origin)}</Address></Lead>}),
  turned.accessor('requests', {header: 'Requests', sortDescFirst: true, meta: {figures: true, className: 'max-sm:hidden'}}),
  turned.accessor('last', {header: 'Last request', sortDescFirst: true, meta: {className: 'max-lg:hidden text-muted-foreground whitespace-nowrap'}, cell: ({getValue}) => moment(getValue())}),
  turned.display({id: 'add', meta: {end: true}, cell: ({row: {original: {origin}}}) => <AddThis origin={origin} />}),
])
function AddThis({origin}: {origin: string}) {
  const desk = useDesk()
  return <Button variant="outline" size="sm" aria-label={`Add ${bare(origin)}`} onClick={() => addOrigin(desk, origin)}>Add</Button>
}

export function Origins() {
  const desk = useDesk()
  const {sites} = desk
  const blocked = useList(loadBlocked)
  useFresh(sites, blocked)
  // A dashboard link can prefill #/cors?add=<its origin>.
  const asked = useCallback(() => {
    if (here() !== 'cors') return
    const query = new URLSearchParams(location.hash.split('?')[1])
    const origin = query.get('add')
    if (!origin) return
    history.replaceState(null, '', '#/cors')
    addOrigin(desk, origin, query.get('credentials') === '1')
  }, [])
  useEffect(() => {
    asked()
    addEventListener('hashchange', asked)
    return () => removeEventListener('hashchange', asked)
  }, [asked])
  const refused = useMemo(() => sites.rows && blocked.rows?.filter(({origin}) => !sites.rows!.some((one) => covers(one.origin, origin))).slice(0, BLOCKED_SHOWN), [sites.rows, blocked.rows])
  // The ones on somebody's own computer come last.
  const rows = useMemo(() => sites.rows?.toSorted((a, b) => Number(isLocal(a)) - Number(isLocal(b))), [sites.rows])
  const add = <Button onClick={() => addOrigin(desk)}>Add origin</Button>
  return (
    <Page title="CORS origins" text="Only these origins can call the API from a browser. You do not need to add an origin for requests from a server." action={add}
      command={['Add', `npx cloudlake connect --origin https://www.example.com -c ${PROJECT}`]}>
      <Listed list={{...sites, rows}} label="CORS origins" columns={COLUMNS} id={({id}) => String(id)} none={<None icon={GlobeSimpleIcon} title="No CORS origins" text="Add the origin of your Studio first, and allow credentials for it." />} />
      {Boolean(refused?.length) && (
        <Section title="Blocked in the last 7 days" side={<a href="#/log?state=failed" className="font-medium text-(--signal) underline-offset-4 hover:underline">Open log</a>}>
          <Listed list={{...blocked, rows: refused}} label="Blocked origins" columns={BLOCKED} id={({origin}) => origin} none={null} />
        </Section>
      )}
    </Page>
  )
}
