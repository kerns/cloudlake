import {useMemo} from 'react'
import {Ban} from 'lucide-react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {useDesk} from '../desk'
import {More, None, Page, focusHeading} from '../parts'
import {type Key, ROLES, PROJECT, api, base, date, part, roles, useFresh} from '../server'
import {Listed, columnsOf} from '../table'

/** Two may have the same name: then the ID tells them apart. */
type Named = Key & {name: string}
const column = columnsOf<Named>()
const COLUMNS = column.columns([
  column.accessor('name', {header: 'Name', meta: {lead: true}, cell: ({getValue}) => <span className="wrap-break-word">{getValue()}</span>}),
  column.accessor(({roles}) => ROLES[roles[0]!.name].title, {id: 'role', header: 'Role'}),
  column.accessor(({roles}) => ROLES[roles[0]!.name].does, {id: 'access', header: 'Access', enableSorting: false, meta: {className: 'max-xl:hidden text-muted-foreground'}}),
  column.accessor('createdAt', {header: 'Created', sortDescFirst: true, meta: {className: 'max-md:hidden text-muted-foreground whitespace-nowrap'}, cell: ({getValue}) => date(getValue())}),
  column.display({id: 'more', meta: {end: true}, cell: ({row}) => <Actions of={row.original} />}),
])
function Actions({of}: {of: Named}) {
  const {keys, ask} = useDesk()
  const remove = () => ask({
    title: `Revoke ${of.name}?`, text: 'Requests with this token get 401 from now on.', action: 'Revoke token', gone: true,
    run: async () => { await api(`${base}/tokens/${part(of.id)}`, 'DELETE'); void keys.reload(); toast.success(`${of.name} revoked`); focusHeading() },
  })
  return <More of={of.name} actions={[{title: 'Revoke…', icon: Ban, gone: true, run: remove}]} />
}

export function Tokens() {
  const {keys, open} = useDesk()
  useFresh(keys)
  const add = () => open({
    title: 'Create API token',
    fields: [
      {id: 'label', label: 'Name', placeholder: 'Next.js preview'},
      {id: 'role', label: 'Role', kind: 'choice', start: 'viewer', options: roles},
    ],
    action: 'Create token',
    send: async ({label = '', role}) => {
      if (!label) return {field: 'label', text: 'Name is required.'}
      if (keys.rows?.some((one) => one.label === label)) return {field: 'label', text: 'A token with this name exists.'}
      const {key} = await api<{key: string}>(`${base}/tokens`, 'POST', {label, roleName: role})
      void keys.reload()
      return {title: `Token for ${label}`, text: 'Shown once; only a hash is stored.', value: key, label: 'Token'}
    },
  })
  const rows = useMemo(() => keys.rows?.map((one): Named => ({...one, name: keys.rows!.filter(({label}) => label === one.label).length > 1 ? `${one.label} (${one.id})` : one.label})), [keys.rows])
  return (
    <Page title="API tokens" text="Published documents in a public dataset can be read without one." action={<Button onClick={add}>Create token</Button>}
      command={['Create', `npx cloudlake keys create Website --to .env.local -c ${PROJECT}`]}>
      <Listed list={{...keys, rows}} label="API tokens" columns={COLUMNS} id={({id}) => id} none={<None title="No API tokens" text="Create one to read drafts or private datasets, or to write." />} />
    </Page>
  )
}
