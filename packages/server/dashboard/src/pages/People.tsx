import {UsersIcon} from '@phosphor-icons/react'
import {KeyRound} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {type Desk, useDesk} from '../desk'
import {Face, More, None, Page, Pick, attempt, focusHeading} from '../parts'
import {Trash} from '../icons'
import {type Me, type Person, ROLES, type Role, PROJECT, api, base, date, invitationLink, part, roles, useFresh} from '../server'
import {Listed, columnsOf} from '../table'

export const roleOf = (role: Role) => `${/^[ae]/.test(role) ? 'an' : 'a'} ${ROLES[role].title.toLowerCase()}`

const handOver = (person: string, code: string) => ({
  title: `Link for ${person}`, label: 'Link', value: invitationLink(code),
  text: 'Send this link to them. They use it to choose a password. It works once, and it expires after 3 days.',
})

export const addPerson = ({open, people}: Desk) => open({
  title: 'Add person',
  fields: [
    {id: 'name', label: 'Name'},
    {id: 'email', label: 'Email', type: 'email'},
    {id: 'role', label: 'Role', kind: 'choice', start: 'editor', options: roles},
  ],
  action: 'Add person',
  send: async ({name = '', email = '', role}) => {
    if (!name) return {field: 'name', text: 'Name is required.'}
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) return {field: 'email', text: 'Enter a valid email address.'}
    let code
    try {
      code = (await api<{invitation: string}>(`${base}/members`, 'POST', {name, email, role})).invitation
    } catch (error) {
      if (/already exists/.test((error as Error).message)) return {field: 'email', text: `${email} already has an account.`}
      throw error
    }
    void people.reload()
    return handOver(name, code)
  },
})

export const changePassword = (open: Desk['open'], me: Me) => open({
  title: 'Change password', text: 'This signs you out everywhere else.',
  fields: [
    {id: 'current', label: 'Current password', type: 'password', autoComplete: 'current-password'},
    {id: 'password', label: 'New password', type: 'password', autoComplete: 'new-password', hint: 'At least 12 characters'},
  ],
  action: 'Save password',
  send: async ({current = '', password = ''}) => {
    if (!current) return {field: 'current', text: 'Current password is required.'}
    if (password.length < 12) return {field: 'password', text: 'Use at least 12 characters.'}
    try {
      await api(`${base}/members/${part(me.id)}/password`, 'PUT', {current, password})
    } catch (error) {
      if (/current password/.test((error as Error).message)) return {field: 'current', text: 'Current password is incorrect.'}
      throw error
    }
    toast.success('Password changed')
  },
})

const column = columnsOf<Person>()
const COLUMNS = column.columns([
  column.accessor('name', {header: 'Name', meta: {lead: true, second: 'lg:hidden'}, cell: ({row}) => <Name of={row.original} />}),
  column.accessor('email', {header: 'Email', meta: {bar: 'w-44', className: 'max-lg:hidden max-w-80 truncate text-muted-foreground'}}),
  column.accessor('createdAt', {header: 'Added', sortDescFirst: true, meta: {className: 'max-xl:hidden text-muted-foreground whitespace-nowrap'}, cell: ({getValue}) => date(getValue())}),
  column.accessor(({role}) => ROLES[role].title, {id: 'role', header: 'Role', meta: {bar: 'w-28'}, cell: ({row}) => <RoleOf of={row.original} />}),
  column.display({id: 'more', meta: {end: true}, cell: ({row}) => <Actions of={row.original} />}),
])
const Name = ({of: {id, name, email}}: {of: Person}) => (
  <span className="flex items-center gap-3">
    <Face name={name} />
    <span className="min-w-0 wrap-break-word">{name}{useDesk().me.id === id && <span className="font-normal text-muted-foreground"> (you)</span>}{' '}<span className="block truncate font-normal text-muted-foreground lg:hidden">{email}</span></span>
  </span>
)

function usePerson(one: Person) {
  const {me, people, ask, hand, open} = useDesk()
  const at = `${base}/members/${part(one.id)}`
  const setRole = (role: Role) => {
    const save = async () => { await api(at, 'PATCH', {role}); people.set(one, {role}); await people.reload() }
    if (role !== 'administrator') return attempt(save, `${one.name} is now ${roleOf(role)}`)
    ask({
      title: `Make ${one.name} an admin?`, text: 'Admins manage people, tokens, webhooks and datasets. They can also remove you.', action: 'Make admin',
      run: async () => { await save(); toast.success(`${one.name} is now an admin`) },
    })
  }
  const newOne = () => ask({
    title: `Reset the password of ${one.name}?`, text: 'This ends their password and signs them out everywhere. You get a link to send them, so that they can choose a new password.', action: 'Reset password',
    run: async () => {
      hand(handOver(one.name, (await api<{invitation: string}>(`${at}/password`, 'PUT', {})).invitation))
    },
  })
  const remove = () => ask({
    title: `Remove ${one.name}?`, text: 'This signs them out everywhere, and they can no longer sign in. The documents they edited stay.', action: 'Remove person', gone: true,
    run: async () => { await api(at, 'DELETE'); void people.reload(); toast.success(`${one.name} removed`); focusHeading() },
  })
  return {you: one.id === me.id, setRole, newOne, remove, change: () => changePassword(open, me)}
}
function RoleOf({of: one}: {of: Person}) {
  const {you, setRole} = usePerson(one)
  return you ? ROLES[one.role].title : <Pick label={`Role of ${one.name}`} options={roles.map(([id, title]) => [id, title])} value={one.role} onPick={(role) => setRole(role as Role)} />
}
function Actions({of: one}: {of: Person}) {
  const {you, change, newOne, remove} = usePerson(one)
  return <More of={one.name} actions={you ? [{title: 'Change password…', icon: KeyRound, run: change}] : [{title: 'Reset password…', icon: KeyRound, run: newOne}, {title: 'Remove…', icon: Trash, gone: true, run: remove}]} />
}

export function People() {
  const desk = useDesk()
  const {people} = desk
  useFresh(people)
  return (
    <Page title="People" text="These people can sign in to the Studio. Admins can also use this dashboard. A role applies to every dataset." action={<Button onClick={() => addPerson(desk)}>Add person</Button>}
      command={['Add', `npx cloudlake people add anna@example.com --role editor -c ${PROJECT}`]}>
      <Listed list={people} label="People" columns={COLUMNS} id={({id}) => id} none={<None icon={UsersIcon} title="No people" text="Add each person who edits content in the Studio." />} />
    </Page>
  )
}
