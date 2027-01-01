import {Component, type FormEvent, type ReactNode, useEffect, useState} from 'react'
import {Menu as MenuKit} from '@base-ui/react/menu'
import {CaretDownIcon, CaretUpDownIcon, CheckIcon, DatabaseIcon, GearSixIcon, GlobeIcon, CloudIcon, type Icon, KeyIcon, PulseIcon, SparkleIcon, SquaresFourIcon, UsersIcon, WebhooksLogoIcon} from '@phosphor-icons/react'
import {Copy, KeyRound, LogOut, Moon, Sun} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Card, CardContent} from '@/components/ui/card'
import {Field, FieldDescription, FieldError, FieldLabel} from '@/components/ui/field'
import {Input} from '@/components/ui/input'
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger} from '@/components/ui/dropdown-menu'
import {Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar} from '@/components/ui/sidebar'
import {Toaster} from '@/components/ui/sonner'
import {DeskProvider, loadSites, openStudio, useDesk, useLists} from './desk'
import {Confirm, type Form, FormDialog, type Handover, type Question} from './dialogs'
import {Ai} from './pages/Ai'
import {Datasets} from './pages/Datasets'
import {Tokens} from './pages/Tokens'
import {Log} from './pages/Log'
import {Messages} from './pages/Messages'
import {Overview, changeName} from './pages/Overview'
import {People, changePassword, roleOf} from './pages/People'
import {Webhooks, failingOf} from './pages/Webhooks'
import {Origins} from './pages/Origins'
import {Face, Heading, LinkButton, Mark, copy, focusHeading, useWindow} from './parts'
import {type Guest, type Me, type Other, PROJECT, here, leave, signIn, useFresh} from './server'
import {useColours} from './theme'

type PageOf = [string, string, Icon, () => ReactNode]
const GROUPS: PageOf[][] = [
  [['', 'Overview', SquaresFourIcon, Overview], ['datasets', 'Datasets', DatabaseIcon, Datasets], ['log', 'Log', PulseIcon, Log]],
  [['people', 'People', UsersIcon, People], ['tokens', 'API tokens', KeyIcon, Tokens], ['cors', 'CORS origins', GlobeIcon, Origins]],
  [['webhooks', 'Webhooks', WebhooksLogoIcon, Webhooks], ['ai', 'AI', SparkleIcon, Ai]],
]
const PAGES = GROUPS.flat()

export function App({me, displayName}: {me: Me; displayName: string}) {
  const [name, setName] = useState(displayName)
  const [question, ask] = useState<Question>()
  const [form, open] = useState<Form>()
  const [handover, hand] = useState<Handover>()
  const [left, setLeft] = useState<'leaving' | 'gone' | 'unheard'>()
  const lists = useLists()
  const {dark} = useColours()
  // On a phone the buttons of a dialog are at the bottom.
  const phone = useWindow('(width < 40rem)')
  const signOut = async () => {
    setLeft('leaving')
    toast.dismiss()
    focusHeading()
    setLeft((await leave()) ? 'gone' : 'unheard')
    focusHeading()
  }
  return (
    <>
      {left ? <SignedOut name={name} left={left} again={signOut} /> : (
        <DeskProvider value={{me, name, setName, ask, open, hand, ...lists}}>
          {me.role === 'administrator' ? <Dashboard signOut={signOut} /> : <Account signOut={signOut} />}
          <Confirm question={question} close={() => ask(undefined)} />
          <FormDialog form={form} handover={handover} close={() => { open(undefined); hand(undefined) }} />
        </DeskProvider>
      )}
      <Toaster theme={dark ? 'dark' : 'light'} position={phone ? 'top-center' : 'bottom-right'} />
    </>
  )
}

function Dashboard({signOut}: {signOut: () => void}) {
  const {name, hooks, others} = useDesk()
  const [[page = '', id], go] = useState(() => here().split('/'))
  useEffect(() => {
    const moved = () => { go(here().split('/')); focusHeading() }
    addEventListener('hashchange', moved)
    return () => removeEventListener('hashchange', moved)
  }, [])
  const [at, title, , Shown] = PAGES.find(([one]) => one === page) ?? PAGES[0]!
  // The menu shows when one fails; these pages fetch them by themselves.
  useEffect(() => { if (at !== '' && at !== 'webhooks') void hooks.reload() }, [])
  useEffect(() => { void others.reload() }, [])
  const shown = (at === 'webhooks' && id && hooks.rows?.find((one) => one.id === id)?.name) || title
  useEffect(() => { document.title = `${shown} | ${name}` }, [shown, name])
  return (
    // Always open on wide screens: nothing there could bring it back.
    <SidebarProvider open>
      <Menu page={at} signOut={signOut} />
      <SidebarInset className="min-w-0">
        <div className="flex items-center gap-2 border-b bg-sidebar p-2 md:hidden"><Opener /><Mark className="size-[21px]" /><span className="truncate text-xs font-medium">{name}</span></div>
        {at === 'webhooks' && id ? <Messages key={id} id={id} /> : <Shown key={at} />}
      </SidebarInset>
    </SidebarProvider>
  )
}

function Opener() {
  const {openMobile} = useSidebar()
  return <SidebarTrigger aria-label="Menu" aria-expanded={openMobile} />
}

function Menu({page, signOut}: {page: string; signOut: () => void}) {
  const desk = useDesk()
  const {me, name, open, hooks} = desk
  const failing = failingOf(hooks.rows).length
  const {setOpenMobile} = useSidebar()
  const {dark, toggle} = useColours()
  return (
    <Sidebar>
      <SidebarHeader>
        <div className="flex items-center gap-2.5 pl-1">
          <Mark /><span className="min-w-0 flex-1 truncate text-sm font-semibold" title={name}>{name}</span>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label="Project settings" title="Project settings" onClick={() => { setOpenMobile(false); changeName(desk) }}><GearSixIcon /></Button>
        </div>
        <Switcher page={page} />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Dashboard">{GROUPS.map((pages, n) => (
          <SidebarGroup key={n}><SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {pages.map(([id, title, Sign]) => (
                <SidebarMenuItem key={id}>
                  <SidebarMenuButton isActive={page === id} render={<a href={`#/${id}`} aria-current={page === id ? 'page' : undefined} onClick={() => setOpenMobile(false)} />}>
                    <Sign /><span className="flex-1">{title}</span>{id === 'webhooks' && failing > 0 && <span data-slot="dot" data-tone="bad" role="img" aria-label={`${failing} failing`} />}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent></SidebarGroup>
        ))}</nav>
      </SidebarContent>
      <SidebarFooter>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
            <Face name={me.name} /><span className="flex-1 truncate">{me.name}</span><CaretUpDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start">
            <DropdownMenuItem onClick={() => { setOpenMobile(false); changePassword(open, me) }}><KeyRound /><span>Change password…</span></DropdownMenuItem>
            <DropdownMenuItem onClick={toggle}>{dark ? <Sun /> : <Moon />}<span>{dark ? 'Light theme' : 'Dark theme'}</span></DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={signOut}><LogOut /><span>Sign out</span></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarFooter>
    </Sidebar>
  )
}

const Which = ({name, at, id}: {name: string; at: string; id?: string}) => (
  <><Mark id={id} /><span data-slot="which"><span className="truncate font-medium">{name}</span>{at !== name && <span className="truncate text-muted-foreground">{at}</span>}</span></>
)

/** The project ID is the first part of an address at workers.dev; of one's own domain only the whole tells two apart. */
const idAt = (host: string) => (host.endsWith('.workers.dev') ? host.split('.')[0]! : host)

const Lake = ({name, url, stay}: Other & {stay?: () => void}) => (
  <MenuKit.LinkItem data-slot="dropdown-menu-item" closeOnClick label={name} title={`${name}\n${new URL(url, location.href).host}`} href={url} aria-current={Boolean(stay) || undefined}
    // The page that is open stays as it is, with its filters.
    onClick={stay && ((event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); stay() } })} className="flex items-center gap-2.5 pr-2 text-xs outline-hidden focus:bg-accent">
    <Which name={name} at={new URL(url, location.href).host} id={stay ? undefined : idAt(new URL(url).host)} />{stay && <CheckIcon className="size-4 shrink-0" />}
  </MenuKit.LinkItem>
)

/** Which project this is, what others there are to go to (links, so that they also open in a new tab), and what is needed elsewhere. */
function Switcher({page}: {page: string}) {
  const {name, others} = useDesk()
  const {setOpenMobile} = useSidebar()
  const more = others.rows?.filter(({url}) => URL.canParse(url) && url.startsWith('https:'))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<SidebarMenuButton data-project="" aria-label={`Project ${PROJECT}`} />}><CloudIcon weight="duotone" /><span className="min-w-0 flex-1 truncate">{PROJECT}</span><CaretDownIcon /></DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label="Project">
        {Boolean(more?.length) && <>
          <Lake name={name} url={`#/${page}`} stay={() => setOpenMobile(false)} />
          {more!.map((one) => <Lake key={one.url} name={one.name} url={`${one.url}/admin#/${page}`} />)}
          <DropdownMenuSeparator />
        </>}
        <DropdownMenuItem onClick={() => copy(PROJECT, 'Project ID')}><Copy /><span>Copy project ID</span></DropdownMenuItem>
        <DropdownMenuItem onClick={() => copy(location.origin, 'API URL')}><Copy /><span>Copy API URL</span></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const Door = ({name, children}: {name: string; children: ReactNode}) => (
  <main className="grid min-h-svh place-items-center bg-sidebar p-4">
    <Card className="w-full max-w-sm"><CardContent className="flex flex-col gap-6 py-2"><p className="flex min-w-0 items-center gap-2.5 text-sm font-semibold"><Mark /><span className="truncate">{name}</span></p>{children}</CardContent></Card>
  </main>
)

/** Behind a link: from an admin, or from the command line. */
export function Welcome({guest: {name, email, needsPassword, project, enter}}: {guest: Guest}) {
  const [wrong, setWrong] = useState<string>()
  const [busy, setBusy] = useState(false)
  useEffect(() => { document.title = `Welcome | ${project}` }, [project])
  const go = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const password = needsPassword ? String(new FormData(event.currentTarget).get('password')) : undefined
    if (password !== undefined && password.length < 12) return setWrong('Use at least 12 characters.')
    setBusy(true)
    try {
      const me = await enter(password)
      // Somebody new who writes came for the Studio. An admin came for the dashboard.
      const studio = password !== undefined && me.role !== 'administrator' && openStudio(await loadSites().catch(() => []))
      if (studio) location.assign(studio.origin)
      else location.reload()
    } catch (error) {
      setWrong((error as Error).message)
      setBusy(false)
    }
  }
  return (
    <Door name={project}>
      <Heading title={needsPassword ? 'Choose a password' : `Continue as ${name}`}>{needsPassword ? 'You use it to sign in to the dashboard and to the Studio.' : email}</Heading>
      <form onSubmit={go} className="flex flex-col gap-4">
        {/* For password managers: this is the account the password belongs to. */}
        {needsPassword && <Field><FieldLabel htmlFor="email">Email</FieldLabel><Input id="email" name="email" type="email" autoComplete="username" readOnly value={email} /></Field>}
        {needsPassword ? (
          <Field data-invalid={Boolean(wrong) || undefined}>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Input id="password" name="password" type="password" autoComplete="new-password" autoFocus aria-invalid={Boolean(wrong) || undefined} aria-describedby={wrong ? 'password-wrong' : 'password-hint'} onChange={() => setWrong(undefined)} />
            {wrong ? <FieldError id="password-wrong">{wrong}</FieldError> : <FieldDescription id="password-hint">At least 12 characters</FieldDescription>}
          </Field>
        ) : wrong && <p role="alert" className="text-xs text-destructive">{wrong}</p>}
        <Button type="submit" autoFocus={!needsPassword} disabled={busy}>{needsPassword ? 'Save and continue' : 'Continue'}</Button>
      </form>
    </Door>
  )
}

/** For who writes and does not manage. */
function Account({signOut}: {signOut: () => void}) {
  const {me, name, open, sites} = useDesk()
  useFresh(sites)
  useEffect(() => { document.title = `Account | ${name}` }, [name])
  const studio = openStudio(sites.rows)
  return (
    <Door name={name}>
      <Heading title={`Hello ${me.name}`}>You are signed in as {roleOf(me.role)}. {studio ? 'Your content is in the Studio.' : 'Your content is in the Studio. Ask an admin for its address.'} Only admins can use the dashboard.</Heading>
      <div className="flex flex-col gap-2">
        {studio && <LinkButton href={studio.origin}>Open Studio</LinkButton>}
        <Button variant="outline" onClick={() => changePassword(open, me)}>Change password</Button>
        <Button variant="outline" onClick={signOut}>Sign out</Button>
      </div>
    </Door>
  )
}

function SignedOut({name, left, again}: {name: string; left: 'leaving' | 'gone' | 'unheard'; again: () => void}) {
  useEffect(() => { document.title = `Signed out | ${name}` }, [name])
  if (left === 'leaving') return <Door name={name}><Heading title="Signing out…">{null}</Heading></Door>
  if (left === 'gone') return <Door name={name}><Heading title="Signed out">You are signed out of the dashboard and the Studio in this browser.</Heading><Button onClick={signIn}>Sign in again</Button></Door>
  return (
    <Door name={name}>
      <Heading title="Sign-out failed"><span role="alert">The server did not respond, so you are still signed in.</span></Heading>
      <Button onClick={again}>Try again</Button>
    </Door>
  )
}

export const Starting = () => <Door name="Cloudlake"><Heading title="Loading…">{null}</Heading></Door>

/** When the page could not even start. */
export const Broken = ({title = 'The dashboard could not start', text}: {title?: string; text: string}) => (
  <Door name="Cloudlake">
    <Heading title={title}><span role="alert" className="text-destructive">{text}</span></Heading>
    <div className="flex flex-col gap-2"><Button onClick={() => location.reload()}>Try again</Button><Button variant="outline" onClick={signIn}>Sign in again</Button></div>
  </Door>
)

/** A mistake in here must not leave an empty page. */
export class Net extends Component<{children: ReactNode}, {error?: Error}> {
  state: {error?: Error} = {}
  static getDerivedStateFromError = (error: Error) => ({error})
  render() {
    return this.state.error ? <Broken title="The dashboard stopped" text={this.state.error.message} /> : this.props.children
  }
}
