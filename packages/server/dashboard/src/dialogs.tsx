// The three dialogs everything here uses: a question, a form, and something to
// hand over that may be shown only once.
import {type FormEvent, useEffect, useState} from 'react'
import {flushSync} from 'react-dom'
import {CaretRightIcon} from '@phosphor-icons/react'
import {AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle} from '@/components/ui/alert-dialog'
import {Button} from '@/components/ui/button'
import {Checkbox} from '@/components/ui/checkbox'
import {Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog'
import {Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle} from '@/components/ui/field'
import {Input} from '@/components/ui/input'
import {RadioGroup, RadioGroupItem} from '@/components/ui/radio-group'
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from '@/components/ui/select'
import {Textarea} from '@/components/ui/textarea'
import {CopyField, Terminal} from './parts'
import {SignedOut, signIn} from './server'

/** `type`: what has to be typed before the button works. `gone`: something is lost for good. It stays open when `run` fails. */
export interface Question { title: string; text: string; command?: string; action: string; run: () => Promise<unknown>; type?: string; gone?: boolean }

/** Another page has its own dialogs. What is being saved, or shown only once, stays. */
function useGone(open: boolean, stay: boolean, close: () => void) {
  useEffect(() => {
    if (!open || stay) return
    addEventListener('hashchange', close)
    return () => removeEventListener('hashchange', close)
  })
}

/** What a dialog shows until it is out of sight, a moment after it was closed. */
function useLast<T>(now?: T): [T | undefined, (open: boolean) => void] {
  const [last, setLast] = useState(now)
  if (now !== undefined && now !== last) setLast(now)
  return [now ?? last, (open) => { if (!open) setLast(undefined) }]
}

export function Confirm({question, close}: {question?: Question; close: () => void}) {
  const [busy, setBusy] = useState(false)
  const [seen, forget] = useLast(question)
  useGone(Boolean(question), busy, close)
  return (
    <AlertDialog open={Boolean(question)} onOpenChange={(open) => !open && !busy && close()} onOpenChangeComplete={forget}>
      <AlertDialogContent inert={!question} initialFocus={() => document.getElementById('typed') ?? true}>{seen && <Asked key={seen.title} question={seen} close={close} busy={busy} setBusy={setBusy} />}</AlertDialogContent>
    </AlertDialog>
  )
}

function Asked({question: {title, text, command, action, run, type, gone}, close, busy, setBusy}: {question: Question; close: () => void} & Busy) {
  const [typed, setTyped] = useState('')
  const {trouble, start} = useWork({busy, setBusy})
  const ready = !type || typed === type
  const send = (event: FormEvent) => {
    event.preventDefault()
    if (ready) void start(async () => { await run(); close() })
  }
  return (
    <form className="contents" onSubmit={send}>
      <AlertDialogHeader>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{text}</AlertDialogDescription>
      </AlertDialogHeader>
      {command && <Terminal label="Copy the command">{command}</Terminal>}
      {type && <Field><FieldLabel htmlFor="typed"><span>Type <strong className="font-semibold">{type}</strong> to confirm</span></FieldLabel><Input id="typed" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} /></Field>}
      {trouble && <Problem error={trouble} />}
      <AlertDialogFooter>
        <AlertDialogCancel aria-disabled={busy || undefined}>Cancel</AlertDialogCancel>
        <Button type="submit" variant={gone ? 'destructive' : 'default'} disabled={!ready} aria-disabled={busy || undefined}>{busy ? 'Working…' : action}</Button>
      </AlertDialogFooter>
    </form>
  )
}

/** A dialog cannot be closed while it is busy: its answer may be a key that is shown once. */
interface Busy { busy: boolean; setBusy: (busy: boolean) => void }

/** Work that is not started twice, and what went wrong with it. */
function useWork({busy, setBusy}: Busy) {
  const [trouble, setTrouble] = useState<Error>()
  const start = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setTrouble(undefined)
    await work().catch((error: Error) => setTrouble(error))
    setBusy(false)
  }
  return {trouble, start}
}

const Problem = ({error}: {error: Error}) => (
  <FieldError className="flex basis-full max-sm:order-1 items-center gap-2"><span className="flex-1 wrap-anywhere">{error.message}</span>{error instanceof SignedOut && <Button variant="outline" onClick={signIn}>Sign in</Button>}</FieldError>
)

/** It cannot be shown again, so only "Done" closes it. */
export interface Handover { title: string; text: string; value: string; label: string }

interface FormField {
  id: string
  label: string
  /** One line of text when left out. `choice` is one of a few, `checks` any of them, `check` yes or no. */
  kind?: 'area' | 'select' | 'choice' | 'checks' | 'check'
  type?: string
  placeholder?: string
  hint?: string
  autoComplete?: string
  /** Code or an address: no corrections; code in letters of one width. */
  code?: boolean
  /** Value, name, and what it means. */
  options?: [string, string, string?][]
  /** What is filled in; of `checks` the values with commas, of `check` "yes" or nothing. */
  start?: string
  /** Under "More settings". */
  more?: boolean
  /** Only there when this is so; `send` gets the field all the same. */
  when?: (values: Record<string, string>) => boolean
}
interface Wrong { field: string; text: string }
export interface Form {
  title: string
  text?: string
  fields: FormField[]
  /** "More settings" is open from the start: something there is set. */
  more?: boolean
  action: string
  /** What is wrong with a field, or what to hand over, or nothing when all is done. */
  send: (values: Record<string, string>) => Promise<Wrong | Handover | undefined | void>
}

export function FormDialog({form, handover, close}: {form?: Form; handover?: Handover; close: () => void}) {
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<Handover>()
  const given = made ?? handover
  const [seenForm, forgetForm] = useLast(form)
  const [lastGiven, forget] = useLast(given)
  // A new form may come while the old one is still going.
  const seen = form && !given ? undefined : lastGiven
  const done = () => { setMade(undefined); close() }
  useGone(Boolean(form || handover), busy || Boolean(given), done)
  return (
    <Dialog open={Boolean(form || handover)} disablePointerDismissal onOpenChange={(open, {reason}) => !open && !busy && !(given && reason === 'escape-key') && done()} onOpenChangeComplete={(open) => { forgetForm(open); forget(open) }}>
      <DialogContent inert={!form && !handover} className={seenForm?.fields.some(({more}) => more) && !seen ? 'sm:max-w-lg' : 'sm:max-w-md'} showCloseButton={!seen && !busy}>
        {seen ? <Given {...seen} /> : seenForm && <Filled key={seenForm.title} form={seenForm} close={done} give={setMade} busy={busy} setBusy={setBusy} />}
      </DialogContent>
    </Dialog>
  )
}

function Given({title, text, value, label}: Handover) {
  // The form that had the focus is gone.
  useEffect(() => document.querySelector<HTMLElement>('[data-slot="dialog-content"] input')?.focus(), [])
  return <>
    <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{text}</DialogDescription></DialogHeader>
    <CopyField value={value} label={label} />
    <DialogFooter><DialogClose render={<Button variant="outline" />}>Done</DialogClose></DialogFooter>
  </>
}

function Filled({form, close, give, busy, setBusy}: {form: Form; close: () => void; give: (made: Handover) => void} & Busy) {
  const [values, setValues] = useState(() => Object.fromEntries(form.fields.map(({id, start = ''}) => [id, start])))
  const [wrong, setWrong] = useState<Wrong>()
  const [more, setMore] = useState(Boolean(form.more))
  const {trouble, start} = useWork({busy, setBusy})

  const send = (event: FormEvent) => {
    event.preventDefault()
    void start(async () => {
      setWrong(undefined)
      const answer = await form.send(Object.fromEntries(form.fields.map(({id, type}) => [id, type === 'password' ? values[id]! : values[id]!.trim()])))
      if (!answer) return close()
      if (!('field' in answer)) return give(answer)
      // A field under "More settings" has to be there before it can have the focus.
      flushSync(() => {
        setWrong(answer)
        if (form.fields.find(({id}) => id === answer.field)?.more) setMore(true)
      })
      document.getElementById(answer.field)?.focus()
    })
  }
  const show = (field: FormField) => (
    <Entry key={field.id} field={field} value={values[field.id]!} wrong={wrong?.field === field.id ? wrong.text : undefined}
      change={(value) => { setWrong(undefined); setValues((old) => ({...old, [field.id]: value})) }} />
  )
  const there = form.fields.filter(({when}) => !when || when(values))
  const extra = there.filter((field) => field.more)
  return (
    <form noValidate className="contents" onSubmit={send}>
      <DialogHeader><DialogTitle>{form.title}</DialogTitle>{form.text && <DialogDescription>{form.text}</DialogDescription>}</DialogHeader>
      <FieldGroup className="gap-(--pad)">
        {there.filter((field) => !field.more).map(show)}
        {extra.length > 0 && (
          <details open={more} onToggle={(event) => setMore(event.currentTarget.open)} className="group/more">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-xs font-medium underline-offset-4 hover:underline pointer-coarse:min-h-(--touch) [&::-webkit-details-marker]:hidden"><CaretRightIcon data-turn className="group-open/more:rotate-90" />More settings</summary>
            <FieldGroup className="gap-(--pad) pt-(--pad)">{extra.map(show)}</FieldGroup>
          </details>
        )}
      </FieldGroup>
      <DialogFooter className="sm:flex-wrap">{trouble && <Problem error={trouble} />}<DialogClose aria-disabled={busy || undefined} render={<Button variant="outline" />}>Cancel</DialogClose><Button type="submit" aria-disabled={busy || undefined}>{busy ? 'Working…' : form.action}</Button></DialogFooter>
    </form>
  )
}

function Entry({field: {id, label, kind, type, placeholder, hint, autoComplete = 'off', code, options = []}, value, wrong, change}: {field: FormField; value: string; wrong?: string; change: (value: string) => void}) {
  const about = [hint && `${id}-hint`, wrong && `${id}-wrong`].filter(Boolean).join(' ') || undefined
  const said = <>{hint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}{wrong && <FieldError id={`${id}-wrong`}>{wrong}</FieldError>}</>
  const common = {
    id, placeholder, autoComplete, value, 'aria-invalid': Boolean(wrong) || undefined, 'aria-describedby': about,
    ...(code && {...(kind === 'area' && {className: 'font-mono'}), autoCapitalize: 'none', spellCheck: false}),
  }
  if (kind === 'check') {
    return (
      <FieldLabel htmlFor={id}>
        <Field orientation="horizontal">
          <Checkbox id={id} checked={value === 'yes'} onCheckedChange={(on) => change(on ? 'yes' : '')} />
          <FieldContent className="gap-0"><FieldTitle>{label}</FieldTitle>{said}</FieldContent>
        </Field>
      </FieldLabel>
    )
  }
  if (kind === 'choice' || kind === 'checks') {
    const chosen = value.split(',').filter(Boolean)
    const toggle = (one: string, on: boolean) => change(options.map(([name]) => name).filter((name) => (name === one ? on : chosen.includes(name))).join(','))
    const row = (one: string, title: string, does: string | undefined, n: number) => (
      <FieldLabel key={one} htmlFor={n ? `${id}-${one}` : id}>
        <Field orientation="horizontal">
          {kind === 'choice' ? <RadioGroupItem value={one} id={n ? `${id}-${one}` : id} /> : <Checkbox id={n ? `${id}-${one}` : id} checked={chosen.includes(one)} onCheckedChange={(on) => toggle(one, on)} />}
          <FieldContent className="gap-0"><FieldTitle>{title}</FieldTitle>{does && <FieldDescription>{does}</FieldDescription>}</FieldContent>
        </Field>
      </FieldLabel>
    )
    const rows = options.map(([one, title, does], n) => row(one, title, does, n))
    return (
      <FieldSet className="gap-2" aria-describedby={about}>
        <FieldLegend variant="label">{label}</FieldLegend>
        {kind === 'choice' ? <RadioGroup value={value} onValueChange={(next) => change(next as string)} className="gap-1.5">{rows}</RadioGroup> : <div className="grid gap-1.5">{rows}</div>}
        {said}
      </FieldSet>
    )
  }
  return (
    <Field data-invalid={Boolean(wrong) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {kind === 'area' ? <Textarea {...common} onChange={(event) => change(event.target.value)} />
        : kind === 'select' ? (
          <Select items={options.map(([one, title]) => ({value: one, label: title}))} value={value} onValueChange={(next) => change(next as string)}>
            <SelectTrigger id={id} className="w-full" aria-describedby={about}><SelectValue /></SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>{options.map(([one, title]) => <SelectItem key={one} value={one}>{title}</SelectItem>)}</SelectContent>
          </Select>
        ) : <Input {...common} type={type} onChange={(event) => change(event.target.value)} />}
      {said}
    </Field>
  )
}
