import {type ComponentProps, Fragment, type ReactNode, useState, useSyncExternalStore} from 'react'
import {CaretLeftIcon, CopyIcon, DotsThreeIcon, type Icon} from '@phosphor-icons/react'
import type {LucideIcon} from 'lucide-react'
import {cn} from 'cn'
import {toast} from 'sonner'
import {Avatar, AvatarFallback} from '@/components/ui/avatar'
import {Button, buttonVariants} from '@/components/ui/button'
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger} from '@/components/ui/dropdown-menu'
import {Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle} from '@/components/ui/empty'
import {InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput} from '@/components/ui/input-group'
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from '@/components/ui/select'
import {GROUND, WATER, blocksOf} from '../../src/mark'
import {PROJECT} from './server'

export async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error('Your browser blocked access to the clipboard. Select the text and copy it yourself.')
  }
}

/** For what is saved at once, without a dialog to show the trouble in. */
export async function attempt(work: () => Promise<unknown>, said: string) {
  try {
    await work()
    toast.success(said)
  } catch (error) {
    toast.error((error as Error).message)
  }
}

interface PageProps {
  title: string
  /** Beside the title. */
  sign?: ReactNode
  text?: ReactNode
  action?: ReactNode
  /** What it does, and the command. */
  command?: [string, string]
  /** The page this one belongs to: its address and name. */
  back?: [string, string]
  /** For what needs the width: the log. */
  wide?: boolean
  children: ReactNode
}

export function Page({title, sign, text, action, command, back, wide, children}: PageProps) {
  return (
    <div data-slot="page" data-wide={wide || undefined} className="mx-auto w-full flex-1">
      <header>
        {back && <p className="-mb-1 basis-full text-xs"><a href={back[0]} className="flex w-fit items-center gap-1.5 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"><CaretLeftIcon aria-hidden data-turn />{back[1]}</a></p>}
        <div className="flex min-w-0 flex-1 items-center gap-4 max-sm:basis-full">
          {sign}
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 tabIndex={-1} className="min-w-0 text-2xl font-semibold tracking-tight wrap-anywhere outline-none">{title}</h1>
            {text && <div className="max-w-3xl text-sm text-pretty text-muted-foreground">{text}</div>}
          </div>
        </div>
        {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </header>
      <div data-slot="body">
        {children}
        {command && <Command what={command[0]}>{command[1]}</Command>}
      </div>
    </div>
  )
}

/** The title of a page. It gets the focus when the page changes. */
export const Heading = ({title, children}: {title: string; children: ReactNode}) => (
  <div className="flex min-w-0 flex-col gap-1">
    <h1 tabIndex={-1} className="min-w-0 text-xl font-semibold tracking-tight wrap-anywhere outline-none">{title}</h1>
    <div className="max-w-prose text-xs text-pretty text-muted-foreground empty:hidden">{children}</div>
  </div>
)

/** `trouble`: what is shown below is not the latest. */
export const Section = ({title, side, trouble, children}: {title: string; side?: ReactNode; trouble?: string; children: ReactNode}) => (
  <section className="flex min-w-0 flex-col gap-(--near)">
    <div className="flex min-h-(--control-in) flex-wrap items-center justify-between gap-x-4 gap-y-1"><h2 className="text-sm font-semibold">{title}</h2>{side && <div className="text-xs text-muted-foreground">{side}</div>}</div>
    {trouble && <Stale text={trouble} />}
    {children}
  </section>
)

export const dialogOpen = () => Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'))

/** When somebody last did something themselves. */
let acted = 0
for (const what of ['pointerdown', 'keydown']) addEventListener(what, () => { acted++ }, {capture: true})

/** After a page change, or when the row that had the focus is gone. Never behind a dialog, nor once somebody went on. */
export function focusHeading(tries = 10, since = acted) {
  setTimeout(() => {
    if (acted !== since) return
    if (!dialogOpen()) document.querySelector('h1')?.focus()
    else if (tries) focusHeading(tries - 1, since)
  }, 160)
}

/** A link that looks like the kit's button, and still is a link. */
export const LinkButton = ({variant, size, className, ...rest}: ComponentProps<'a'> & {variant?: 'default' | 'outline'; size?: 'sm'}) => <a data-slot="button" className={cn(buttonVariants({variant, size}), className)} {...rest} />

/** The same thing in the terminal, for whoever works there, or for an agent. */
const Command = ({what, children}: {what: string; children: string}) => <div className="max-md:hidden"><Terminal label={`Copy the command: ${what}`} before={`${what} from the terminal`}>{children}</Terminal></div>

/** A long command goes on the next line between its words, not at a dash. */
const words = (command: string) => command.split(' ').flatMap((word, n) => [n ? ' ' : '', <span key={n} className="inline-block max-w-full">{word}</span>])
export const Terminal = ({label, before, children}: {label: string; before?: string; children: string}) => (
  <div data-slot="command" className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground">{before && <span className="shrink-0">{before}</span>}<code className={cn('min-w-0 flex-1 font-mono text-foreground', before ? 'truncate' : 'py-2 wrap-anywhere')}>{before ? children : words(children)}</code><CopyButton text={children} what="Command" label={label} /></div>
)

export const CopyButton = ({text, what, label}: {text: string; what: string; label: string}) => (
  <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={label} onClick={() => copy(text, what)}><CopyIcon /></Button>
)

/** What holds a list: how it is set off from the page is up to index.css. */
export const Frame = ({children, className}: {children: ReactNode; className?: string}) => <div data-slot="frame" className={cn('min-w-0', className)}>{children}</div>

export const None = ({icon, title, text, action}: {icon?: Icon; title: string; text: string; action?: ReactNode}) => (
  <Frame><Empty className="flex-none border-0"><EmptyHeader>{icon && <Sign of={icon} />}<EmptyTitle>{title}</EmptyTitle><EmptyDescription>{text}</EmptyDescription></EmptyHeader>{action && <EmptyContent>{action}</EmptyContent>}</Empty></Frame>
)

export const Trouble = ({text, again}: {text: string; again: () => void}) => (
  <Frame className="flex flex-wrap items-center justify-between gap-(--near) p-(--pad) text-xs"><div role="alert"><Status tone="bad">{text}</Status></div><Button variant="outline" onClick={() => { again(); focusHeading() }}>Try again</Button></Frame>
)

/** What is on the page is not the latest. `again` when it does not try by itself. */
export const Stale = ({text, again}: {text: string; again?: () => void}) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs"><p role="alert" className="min-w-0 wrap-anywhere text-destructive">Not updating: {text}</p>{again && <Button variant="outline" size="sm" onClick={() => { again(); focusHeading() }}>Try again</Button>}</div>
)

/** Whether the window is like this, also when that changes. */
export function useWindow(query: string) {
  const [media] = useState(() => matchMedia(query))
  return useSyncExternalStore((told) => { media.addEventListener('change', told); return () => media.removeEventListener('change', told) }, () => media.matches)
}

type Tone = 'good' | 'bad' | 'busy' | 'idle'
export const Status = ({tone, children}: {tone: Tone; children: ReactNode}) => <span className="flex w-fit items-start gap-2 wrap-anywhere"><span aria-hidden data-slot="dot" data-tone={tone} className="mt-[calc((1lh-7px)/2)]" /><span>{children}</span></span>

/** Names and what belongs to them. */
export const Facts = ({of}: {of: [string, ReactNode][]}) => (
  <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-(--near) gap-y-1.5 text-xs">
    {of.filter(([, value]) => value).map(([name, value]) => <Fragment key={name}><dt className="text-muted-foreground">{name}</dt><dd className="wrap-anywhere">{value}</dd></Fragment>)}
  </dl>
)

/** An address, which may go on to the next line after a slash or a full stop. */
export const Address = ({children, before}: {children: string; before?: string}) => <span className="wrap-break-word">{before && <span className="text-muted-foreground">{before}</span>}{children.split(/(?<=[/.])(?![/.])/).map((bit, n) => <Fragment key={n}>{bit}<wbr /></Fragment>)}</span>

/** The same, and it opens. Not one with a * in it: that is no address. */
export const SiteLink = ({origin}: {origin: string}) => {
  const [before] = /^https:\/\//.exec(origin) ?? []
  const text = <Address before={before}>{before ? origin.slice(before.length) : origin}</Address>
  return /^https?:\/\/[^*]+$/.test(origin) ? <a href={origin} target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:underline">{text}</a> : text
}

/** What a program sent or asked, as it is. */
export const Code = ({title, children}: {title: string; children?: string}) => (
  <div className="flex min-w-0 flex-col gap-1.5 text-xs">
    <p className="text-muted-foreground">{title}</p>
    {children && <pre tabIndex={0} aria-label={title} className="max-h-72 overflow-auto bg-(--well) p-(--near) font-mono wrap-anywhere whitespace-pre-wrap">{children}</pre>}
  </div>
)

export const Face = ({name}: {name: string}) => (
  <Avatar size="sm" aria-hidden>
    <AvatarFallback className="font-semibold text-foreground group-data-[size=sm]/avatar:text-[0.625rem]">
      {name.split(/\s+/).map((word) => [...word][0]).slice(0, 2).join('').toUpperCase()}
    </AvatarFallback>
  </Avatar>
)

/** The sign of a Cloudlake, see src/mark.ts. */
export const Mark = ({id = PROJECT, className = 'size-7'}: {id?: string; className?: string}) => (
  <svg aria-hidden data-slot="mark" viewBox="0 0 7 7" className={cn('shrink-0', className)}>
    <rect width="7" height="7" rx="1.5" fill={GROUND} />
    {blocksOf(id).map(([x, y]) => <rect key={`${x} ${y}`} x={x + 1} y={y + 1} width="1.02" height="1.02" fill={WATER[y]} />)}
  </svg>
)

/** What kind of thing this is. */
export const Sign = ({of: Shape, tone}: {of: Icon; tone?: 'bad'}) => <span aria-hidden data-slot="sign" data-tone={tone}><Shape weight={tone ? 'regular' : 'duotone'} /></span>

/** What a row is about, behind its sign. */
export const Lead = ({of, tone, children}: {of: Icon; tone?: 'bad'; children: ReactNode}) => <span className="flex items-center gap-3"><Sign of={of} tone={tone} /><span className="min-w-0 flex-1 wrap-break-word">{children}</span></span>

interface Action { title: string; icon: LucideIcon; run: () => void; gone?: boolean }

export function More({of, actions}: {of: string; actions: Action[]}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More for ${of}`} />}>
        <DotsThreeIcon weight="bold" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map(({title, icon: Sign, run, gone}) => (
          <DropdownMenuItem key={title} variant={gone ? 'destructive' : 'default'} onClick={run}><Sign /><span>{title}</span></DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A choice in a row. `onPick` saves it, or asks first and then returns nothing. */
export function Pick({label, options, value, onPick, wide}: {label: string; wide?: boolean; options: [string, string][]; value: string; onPick: (value: string) => Promise<void> | void}) {
  const [saving, setSaving] = useState<string>()
  const pick = async (next: string | null) => {
    if (next === null || next === value || saving) return
    const work = onPick(next)
    if (!work) return
    setSaving(next)
    await work
    setSaving(undefined)
  }
  return (
    <Select items={options.map(([id, title]) => ({value: id, label: title}))} value={saving ?? value} onValueChange={pick}>
      <SelectTrigger aria-label={label} aria-busy={Boolean(saving) || undefined} data-quiet={wide ? undefined : ''} className={wide ? 'w-44 sm:max-xl:w-auto sm:max-xl:min-w-0 sm:max-xl:flex-1 md:max-lg:gap-1 md:max-lg:px-2 max-sm:grow max-sm:basis-[calc(50%-(--spacing(1)))]' : 'w-28'}><SelectValue /></SelectTrigger>
      <SelectContent align="start" alignOffset={-2} alignItemWithTrigger={false}>{options.map(([id, title]) => <SelectItem key={id} value={id}>{title}</SelectItem>)}</SelectContent>
    </Select>
  )
}

/** An address or key to hand over. */
export function CopyField({value, label}: {value: string; label: string}) {
  return (
    <InputGroup>
      <InputGroupInput readOnly value={value} aria-label={label} className="font-mono" onFocus={(event) => event.target.select()} />
      <InputGroupAddon align="inline-end"><InputGroupButton variant="default" onClick={() => copy(value, label)}>Copy</InputGroupButton></InputGroupAddon>
    </InputGroup>
  )
}
