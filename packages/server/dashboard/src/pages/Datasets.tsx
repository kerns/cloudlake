import {type ReactNode, useEffect, useMemo, useState} from 'react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger} from '@/components/ui/dialog'
import {useDesk} from '../desk'
import {More, None, Page, Pick, Terminal, focusHeading} from '../parts'
import {Trash} from '../icons'
import {type Dataset, PROJECT, api, date, documentDownload, part, useFresh} from '../server'
import {Listed, columnsOf} from '../table'

const COUNTS = `{
  "published": count(*[!(_id in path("drafts.**")) && !(_id in path("versions.**")) && !(_id in path("_.**")) && !(_type in ["sanity.imageAsset", "sanity.fileAsset"])]),
  "drafts": count(*[_id in path("drafts.**")]),
  "files": count(*[_type in ["sanity.imageAsset", "sanity.fileAsset"]]),
  "size": math::sum(*[_type in ["sanity.imageAsset", "sanity.fileAsset"]].size)
}`
interface Counts { published: number; drafts: number; files: number; size: number | null }

function bytes(size: number) {
  const step = Math.min(3, Math.floor(Math.log10(Math.max(size, 1)) / 3))
  return `${(size / 1000 ** step).toLocaleString(undefined, {maximumFractionDigits: size < 10 * 1000 ** step ? 1 : 0})} ${['bytes', 'kB', 'MB', 'GB'][step]}`
}

/** `undefined` while it is being counted, `null` when that did not work. */
type Counted = Dataset & {counts?: Counts | null}
/** Counted apart from the list, so a big dataset does not hold it up. */
function useCounts(rows?: Dataset[]) {
  const [counts, setCounts] = useState<Record<string, Counts | null>>({})
  useEffect(() => {
    let away = false
    const query = new URLSearchParams({query: COUNTS, perspective: 'raw'})
    for (const {name} of rows ?? []) {
      const set = (found: Counts | null) => { if (!away) setCounts((old) => ({...old, [name]: found})) }
      api<{result: Counts}>(`/v2025-02-19/data/query/${part(name)}?${query}`).then(({result}) => set(result), () => set(null))
    }
    return () => { away = true }
  }, [rows])
  return useMemo(() => rows?.map((one): Counted => ({...one, counts: counts[one.name]})), [rows, counts])
}
const number = ({counts}: Counted, what: 'published' | 'drafts' | 'files') => (counts === undefined ? '…' : counts === null ? 'Count failed' : counts[what].toLocaleString())

const column = columnsOf<Counted>()
const COLUMNS = column.columns([
  column.accessor('name', {header: 'Name', meta: {lead: true}, cell: ({getValue}) => <span className="font-mono wrap-break-word">{getValue()}</span>}),
  column.accessor(({counts}) => counts?.published, {id: 'documents', header: 'Documents', sortUndefined: 'last', sortDescFirst: true, meta: {figures: true, className: 'max-sm:hidden'}, cell: ({row}) => number(row.original, 'published')}),
  column.accessor(({counts}) => counts?.drafts, {id: 'drafts', header: 'Drafts', sortUndefined: 'last', sortDescFirst: true, meta: {figures: true, className: 'max-lg:hidden'}, cell: ({row}) => number(row.original, 'drafts')}),
  column.accessor(({counts}) => counts?.files, {id: 'assets', header: 'Assets', sortUndefined: 'last', sortDescFirst: true, meta: {figures: true, className: 'max-lg:hidden'}, cell: ({row}) => number(row.original, 'files')}),
  column.accessor(({counts}) => counts && (counts.size ?? 0), {id: 'size', header: 'Size', sortUndefined: 'last', sortDescFirst: true, meta: {figures: true, className: 'max-lg:hidden whitespace-nowrap'}, cell: ({row: {original: {counts}}}) => counts && bytes(counts.size ?? 0)}),
  column.accessor('createdAt', {header: 'Created', sortDescFirst: true, meta: {className: 'max-xl:hidden text-muted-foreground whitespace-nowrap'}, cell: ({getValue}) => getValue() && date(getValue())}),
  column.accessor('aclMode', {header: 'Visibility', meta: {bar: 'w-28'}, cell: ({row}) => <Visibility of={row.original} />}),
  column.display({id: 'more', meta: {end: true}, cell: ({row}) => <Actions of={row.original} />}),
])
const at = (name: string) => `/v1/datasets/${part(name)}`

function Visibility({of: {name, aclMode: now}}: {of: Dataset}) {
  const {datasets, ask} = useDesk()
  const setMode = (aclMode: string) => {
    const save = async () => { await api(at(name), 'PATCH', {aclMode}); datasets.set(datasets.rows!.find((row) => row.name === name)!, {aclMode} as Partial<Dataset>); await datasets.reload() }
    if (aclMode === 'private') return ask({
      title: `Make ${name} private?`, text: 'Requests without a token stop returning documents within 10 seconds. Asset URLs stay public.', action: 'Make private',
      run: async () => { await save(); toast.success(`${name} is now private`) },
    })
    ask({
      title: `Make ${name} public?`, text: 'Anyone can query its published documents without a token. Drafts stay private.', action: 'Make public',
      run: async () => { await save(); toast.success(`${name} is now public`) },
    })
  }
  return <Pick label={`Visibility of ${name}`} options={[['public', 'Public'], ['private', 'Private']]} value={now} onPick={setMode} />
}
function Actions({of: {name}}: {of: Dataset}) {
  const {datasets, ask} = useDesk()
  const remove = () => ask({
    title: `Delete ${name}?`, text: `Deletes all documents, assets and history. This cannot be undone. To keep a copy, run this first.`, command: `npx cloudlake export ${name} -c ${PROJECT}`, action: 'Delete dataset', gone: true, type: name,
    run: async () => { await api(at(name), 'DELETE'); void datasets.reload(); toast.success(`${name} deleted`); focusHeading() },
  })
  return <More of={name} actions={[{title: 'Delete…', icon: Trash, gone: true, run: remove}]} />
}

function ExportDataset({rows}: {rows: Dataset[]}) {
  const [picked, pick] = useState('production')
  const [busy, setBusy] = useState(false)
  const name = rows.find((row) => row.name === picked)?.name ?? rows[0]?.name
  if (!name) return null
  const file = `${name}.tar.gz`
  const download = async () => {
    setBusy(true)
    try { await documentDownload(name) }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Download failed. Use the command instead.') }
    finally { setBusy(false) }
  }
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>Export</DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-6 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export dataset</DialogTitle>
          <DialogDescription>Drafts are included. History, people and settings are not.</DialogDescription>
        </DialogHeader>
        <Pick label="Dataset to export" options={rows.map(({name}) => [name, name])} value={name} onPick={pick} wide />
        <Way title="Everything" text="Documents, images and files in one archive.">
          <Terminal label="Copy the export command">{`npx cloudlake export ${name} ${file} -c ${PROJECT}`}</Terminal>
        </Way>
        <Way title="Move it to Sanity" text={<>Create an empty private dataset <code className="font-mono">migration</code> there, and run this in that project’s folder. <a className="underline underline-offset-4" href="https://www.sanity.io/docs/cli-reference/cli-datasets" target="_blank" rel="noreferrer">Sanity’s guide</a></>}>
          <Terminal label="Copy the import command">{`npx sanity@latest datasets import ${file} --dataset migration`}</Terminal>
        </Way>
        <Way title="Documents only" text="NDJSON, without images and files.">
          <Button className="justify-self-start" variant="outline" disabled={busy} onClick={download}>{busy ? 'Downloading…' : 'Download NDJSON'}</Button>
        </Way>
      </DialogContent>
    </Dialog>
  )
}

const Way = ({title, text, children}: {title: string; text: ReactNode; children: ReactNode}) => (
  <section className="grid min-w-0 gap-3 text-xs">
    <div className="grid gap-1"><h3 className="text-sm font-medium">{title}</h3><p className="text-pretty text-muted-foreground">{text}</p></div>
    {children}
  </section>
)

export function Datasets() {
  const {datasets, open} = useDesk()
  useFresh(datasets)
  const rows = useCounts(datasets.rows)
  const add = () => open({
    title: 'Create dataset',
    fields: [
      {id: 'name', label: 'Name', placeholder: 'staging', code: true, hint: 'Lowercase letters, digits, - and _'},
      {id: 'who', label: 'Visibility', kind: 'choice', start: 'private', options: [['private', 'Private', 'Reads need a token or a signed-in user'], ['public', 'Public', 'Published documents are readable without a token, drafts are not']]},
    ],
    action: 'Create dataset',
    send: async ({name = '', who}) => {
      if (!/^[a-z0-9][-_a-z0-9]{0,63}$/.test(name)) return {field: 'name', text: 'Use 1 to 64 lowercase letters, digits, - and _, starting with a letter or digit.'}
      if (datasets.rows?.some((one) => one.name === name)) return {field: 'name', text: `${name} already exists.`}
      await api(at(name), 'PUT', {aclMode: who})
      void datasets.reload()
      toast.success(`${name} created`)
    },
  })
  return (
    <Page title="Datasets" text="Private datasets need a token to query. Asset URLs are public in both." action={<><ExportDataset rows={rows ?? []} /><Button onClick={add}>Create dataset</Button></>}>
      <Listed list={{...datasets, rows}} label="Datasets" columns={COLUMNS} id={({name}) => name} none={<None title="No datasets" text="The Studio needs one to connect to." />} />
    </Page>
  )
}
