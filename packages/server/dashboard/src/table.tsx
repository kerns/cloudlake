// Every table of the dashboard. TanStack Table keeps the order, the columns and
// what is open; how it looks and how the keyboard moves through it is here.
import {type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, Fragment, memo, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {CaretDownIcon, CaretRightIcon, CaretUpIcon, SlidersHorizontalIcon} from '@phosphor-icons/react'
import {
  type Column, type ColumnDef, type ColumnSizingState, type ColumnVisibilityState, type Row, type SortingState,
  columnSizingFeature, columnVisibilityFeature, createColumnHelper, createSortedRowModel, metaHelper, rowExpandingFeature, rowSortingFeature, tableFeatures, useTable,
} from '@tanstack/react-table'
import {cn} from 'cn'
import {Button} from '@/components/ui/button'
import {DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger} from '@/components/ui/dropdown-menu'
import {Skeleton} from '@/components/ui/skeleton'
import {Frame, Stale, Trouble} from './parts'
import {type List, remember, remembered} from './server'

interface Meta {
  /** Of its head and its cells, such as the width of the window it needs. */
  className?: string
  /** What the row is about: a screen reader says it with every cell. */
  lead?: true
  /** Figures: at the right, under each other. */
  figures?: true
  /** The controls at the end of the row. */
  end?: true
  /** Its cells have a second line, in windows that `className` says: so do the rows while they load. */
  second?: string
  third?: string
  /** How wide the grey is while it loads, when its words are much shorter or longer than most. */
  bar?: string
}
const NARROW = 64
const WIDEST = 480
/** What the column that takes the rest always keeps. */
const REST = 240
const features = tableFeatures({
  rowSortingFeature, columnVisibilityFeature, columnSizingFeature, rowExpandingFeature,
  sortedRowModel: createSortedRowModel(), columnMeta: metaHelper<Meta>(),
})
type Features = typeof features
export type Columns<T extends object> = ColumnDef<Features, T, any>[]
/** Columns are made once, outside the page: TanStack takes new ones for other columns. */
export const columnsOf = <T extends object>() => createColumnHelper<Features, T>()

/** As people sort words: `Øster` after `Zoe`, `note-10` after `note-9`. */
const words = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'})
const byWords = <T extends object>(a: Row<Features, T>, b: Row<Features, T>, column: string) => words.compare(String(a.getValue(column)), String(b.getValue(column)))

interface TableProps<T extends object> {
  /** Not there yet: rows of grey under the same heads, so that little moves when they come. */
  rows?: T[]
  /** How many of those. */
  blank?: number
  label: string
  columns: Columns<T>
  id: (one: T) => string
  /** For the log: lower rows. */
  dense?: boolean
  /** The heads are there for screen readers only. */
  bare?: boolean
  /** Columns that can be hidden and made wider, which this browser remembers by this name. The width of the window from which it applies is up to `className`. */
  own?: string
  /** Hidden until somebody asks for them. */
  spare?: string[]
  /** What opens under a row, and what the button for it is called. */
  detail?: {of: (one: T) => ReactNode; /** Made once, outside the page. */ name: (one: T) => string; open?: string; onOpen: (id?: string) => void}
  /** A heading above the first row that has it. */
  group?: (one: T) => string | undefined
  className?: string
}

/** What this browser remembers of a table: only what somebody changed. */
interface Kept { visible: ColumnVisibilityState; sizes: ColumnSizingState }
function kept(name: string | undefined, known: string[]): Kept {
  const only = <V,>(of: Record<string, V> = {}) => Object.fromEntries(Object.entries(of).filter(([id]) => known.includes(id)))
  try {
    const {visible, sizes} = (name && JSON.parse(remembered(`table ${name}`) ?? '')) || {}
    return {visible: only(visible), sizes: only(sizes)}
  } catch {
    return {visible: {}, sizes: {}}
  }
}

/** Widths that leave the column that takes the rest its room. The ones nobody set give first, the one set last gives last; none less than its least. */
function fitted<T extends object>(columns: Column<Features, T>[], own: ColumnSizingState, width = Infinity) {
  const order = Object.keys(own)
  const all = columns.filter(({columnDef}) => !columnDef.meta?.lead).map((column) => {
    const size = column.getSize()
    return {id: column.id, size, least: Math.min(size, column.columnDef.meta?.end ? size : column.columnDef.minSize ?? NARROW), turn: order.indexOf(column.id)}
  })
  const sum = (of: number[]) => of.reduce((a, b) => a + b, 0)
  let over = sum(all.map(({size}) => size)) + REST - width
  for (const group of [all.filter(({turn}) => turn < 0), ...order.map((_, turn) => all.filter((one) => one.turn === turn))]) {
    const slack = sum(group.map(({size, least}) => size - least))
    if (over <= 0 || !slack) continue
    const share = Math.min(1, over / slack)
    for (const one of group) one.size -= (one.size - one.least) * share
    over -= slack * share
  }
  return {
    size: (id: string) => Math.round(all.find((one) => one.id === id)?.size ?? 0),
    /** What it can have when all others give what they can. */
    most: (id: string) => Math.max(NARROW, Math.min(WIDEST, Math.floor(width - REST - sum(all.map((one) => (one.id === id ? 0 : one.least)))))),
  }
}

function Drawn<T extends object>({rows, blank = 3, label, columns, id, dense, bare, own, spare = [], detail, group, className}: TableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>([])
  const usual = Object.fromEntries(spare.map((name) => [name, false]))
  const [mine, setMine] = useState<Kept>(() => kept(own, columns.map(({id: name}) => name ?? '')))
  const first = useRef(mine)
  useEffect(() => {
    if (own && mine !== first.current) remember(`table ${own}`, JSON.stringify(mine))
  }, [own, mine])
  const columnVisibility = {...usual, ...mine.visible}
  // Its width, for as long as columns can be made wider than it.
  const box = useRef<HTMLTableElement>(null)
  const [width, setWidth] = useState<number>()
  useLayoutEffect(() => {
    if (!own) return
    const look = new ResizeObserver(() => setWidth(box.current?.clientWidth))
    setWidth(box.current!.clientWidth)
    look.observe(box.current!)
    return () => look.disconnect()
  }, [own])
  const table = useTable({
    features, columns, data: rows ?? (NOTHING as T[]), getRowId: id, defaultColumn: {sortFn: byWords, minSize: NARROW, maxSize: WIDEST}, enableMultiSort: false,
    state: {sorting, columnVisibility, columnSizing: mine.sizes, expanded: detail?.open ? {[detail.open]: true} : {}},
    onSortingChange: setSorting,
    onColumnVisibilityChange: (change) => setMine((old) => {
      const next = typeof change === 'function' ? change({...usual, ...old.visible}) : change
      return {...old, visible: Object.fromEntries(Object.entries(next).filter(([name, on]) => on !== (usual[name] ?? true)))}
    }),
    onColumnSizingChange: (change) => setMine((old) => ({...old, sizes: typeof change === 'function' ? change(old.sizes) : change})),
    getRowCanExpand: () => Boolean(detail), autoResetExpanded: false,
    // One at a time: the one that was open closes.
    onExpandedChange: (change) => {
      const old = detail?.open
      const next = typeof change === 'function' ? change(old ? {[old]: true} : {}) : change
      const opened = next === true ? old : Object.keys(next).find((one) => next[one] && one !== old)
      const row = document.getElementById(`at-${opened ?? old}`)
      if (row) held.current = {row, top: row.getBoundingClientRect().top}
      detail?.onOpen(opened)
    },
  })
  // When the open one above it closes, a row stays where it was pressed.
  const held = useRef<{row: Element; top: number}>(undefined)
  useLayoutEffect(() => {
    if (held.current?.row.isConnected) scrollBy({top: held.current.row.getBoundingClientRect().top - held.current.top, behavior: 'instant'})
    held.current = undefined
  }, [detail?.open])
  const shown = table.getVisibleLeafColumns()
  const key = shown.map((column) => column.id).join()
  const model = table.getRowModel().rows
  const fit = fitted(shown, mine.sizes, width)
  // Tab stops at one row, the one last visited or else the first; the arrow keys go on from there.
  const stop = useRef<Element>(null)
  useLayoutEffect(() => {
    if (!detail) return
    const at = stop.current?.isConnected ? stop.current : box.current!.querySelector('[data-slot="opener"]')
    for (const one of box.current!.querySelectorAll('[data-slot="opener"][tabindex="0"]')) if (one !== at) one.setAttribute('tabindex', '-1')
    at?.setAttribute('tabindex', '0')
  })
  const visit = ({target}: FocusEvent) => {
    if (!target.matches('[data-slot="opener"]')) return
    for (const one of box.current!.querySelectorAll('[data-slot="opener"][tabindex="0"]')) one.setAttribute('tabindex', '-1')
    target.setAttribute('tabindex', '0')
    stop.current = target
  }
  return (
    <table ref={box} aria-label={label} aria-busy={!rows || undefined} data-slot="table" data-dense={dense || undefined} data-own={own && ''} className={cn('w-full text-xs', className)} onKeyDown={detail && walk} onFocus={detail && visit}>
      {own && <colgroup>{shown.map((column) => <col key={column.id} className={column.columnDef.meta?.className} style={column.columnDef.meta?.lead ? undefined : {width: fit.size(column.id)}} />)}</colgroup>}
      <thead><tr>{table.getHeaderGroups()[0]!.headers.map((header) => {
        const {column} = header
        const {lead, end} = column.columnDef.meta ?? {}
        const sorted = column.getIsSorted()
        const title = titleOf(column)
        return (
          <th key={header.id} scope="col" aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined} data-bare={bare || undefined} data-end={end && ''} className={classOf(column)}>
            {end && own ? <Chooser table={table} usual={usual} />
              : end || bare ? <span className="sr-only">{title}</span>
              : column.getCanSort() ? <button type="button" data-slot="sort" onClick={column.getToggleSortingHandler()}>{title}{sorted === 'desc' ? <CaretDownIcon aria-hidden /> : <CaretUpIcon aria-hidden />}</button> : title}
            {own && !lead && !end && <Edge title={title} size={fit.size(column.id)} least={column.columnDef.minSize ?? NARROW} most={fit.most(column.id)} left={shown.findIndex((one) => one.columnDef.meta?.lead) < shown.indexOf(column)} change={(size) => table.setColumnSizing((old) => {
              const {[column.id]: _, ...rest} = old
              return size === undefined ? rest : {...rest, [column.id]: size}
            })} />}
          </th>
        )
      })}</tr></thead>
      <tbody>{!rows ? Array.from({length: blank}, (_, n) => (
        <tr key={n} data-slot="line">{shown.map((column) => <Grey key={column.id} column={column} />)}</tr>
      )) : model.map((row, n) => {
        const above = group?.(row.original)
        return (
          <Fragment key={row.id}>
            {above && (n === 0 || group!(model[n - 1]!.original) !== above) && <tr data-slot="group"><th scope="colgroup" colSpan={shown.length}>{above}</th></tr>}
            <One row={row} open={row.getIsExpanded()} columns={key} name={detail?.name} />
            {row.getIsExpanded() && <tr data-slot="detail"><td colSpan={shown.length}><div id={`under-${row.id}`}>{detail!.of(row.original)}</div></td></tr>}
          </Fragment>
        )
      })}</tbody>
    </table>
  )
}
const NOTHING: object[] = []
/** Not drawn again while somebody types in a filter above it. */
export const DataTable = memo(Drawn) as typeof Drawn

/** TanStack has a head of its own for those without one, which is not text. */
const titleOf = <T extends object>({columnDef: {header}}: Pick<Column<Features, T>, 'columnDef'>) => (typeof header === 'string' ? header : 'Actions')

/** Where words will be. */
const Grey = <T extends object>({column}: {column: Column<Features, T>}) => {
  const {lead, end, figures, second, third, bar = lead ? 'w-32' : figures ? 'w-10' : 'w-24'} = column.columnDef.meta ?? {}
  const Tag = lead ? 'th' : 'td'
  return (
    <Tag className={classOf(column)}>
      {!end && <Skeleton className={cn('inline-block h-3 max-w-full align-middle', bar)} />}
      {[second, third].map((when, n) => when !== undefined && <span key={n} className={cn('mt-0.5 block', when)}><Skeleton className="inline-block h-3 w-48 max-w-full align-middle" /></span>)}
    </Tag>
  )
}

const classOf = <T extends object>({columnDef: {meta}}: Pick<Column<Features, T>, 'columnDef'>) =>
  cn(meta?.lead && 'w-2/5 max-w-0 min-w-32 text-left font-medium max-lg:w-full sm:min-w-44', meta?.figures && 'text-right tabular-nums', meta?.end && 'w-0 text-right whitespace-nowrap', meta?.className)

/** Drawn again only when what it shows has changed: a log has two thousand. */
const One = memo(function One<T extends object>({row, open, name}: {row: Row<Features, T>; open: boolean; columns: string; name?: (one: T) => string}) {
  const toggle = (event: MouseEvent) => {
    // A link in the row goes where it goes, and marking text to copy it opens nothing.
    if ((event.target as Element).closest('a, button, input') || getSelection()?.type === 'Range') return
    row.toggleExpanded()
  }
  return (
    <tr data-slot="line" data-open={open || undefined} data-opens={name ? '' : undefined} onClick={name ? toggle : undefined}>
      {row.getVisibleCells().map((cell) => {
        const {meta, cell: draw} = cell.column.columnDef
        const Tag = meta?.lead ? 'th' : 'td'
        return (
          <Tag key={cell.id} scope={meta?.lead && 'row'} data-end={meta?.end && ''} className={classOf(cell.column)}>
            {meta?.end && name ? <button type="button" id={`at-${row.id}`} data-slot="opener" tabIndex={-1} aria-label={`Details of ${name(row.original)}`} aria-expanded={open} aria-controls={open ? `under-${row.id}` : undefined} onClick={() => row.toggleExpanded()}><CaretRightIcon aria-hidden data-turn className={open ? 'rotate-90' : undefined} /></button>
              : typeof draw === 'function' ? <Draw with={draw} context={cell.getContext()} /> : String(cell.getValue() ?? '')}
          </Tag>
        )
      })}
    </tr>
  )
}, (a, b) => a.row.original === b.row.original && a.open === b.open && a.columns === b.columns && a.name === b.name) as <T extends object>(props: {row: Row<Features, T>; open: boolean; columns: string; name?: (one: T) => string}) => ReactNode
/** A component of its own, so that a cell may use hooks. */
const Draw = ({with: draw, context}: {with: (context: any) => ReactNode; context: unknown}) => draw(context)

/** Up and down go from row to row, as in any log. */
function walk(event: KeyboardEvent<HTMLElement>) {
  if (!(event.target as Element).matches('[data-slot="opener"]')) return
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-slot="opener"]')]
  const at = all.indexOf(event.target as HTMLElement)
  const to = {ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: all.length - 1}[event.key]
  if (to === undefined) return
  event.preventDefault()
  all[to]?.focus()
}

/** The line between two heads: drag it, or use the arrow keys; twice sets it back. After the column that takes the rest, it is at the left. */
function Edge({title, size, least, most, left, change}: {title: string; size: number; least: number; most: number; left: boolean; change: (size?: number) => void}) {
  const way = left ? -1 : 1
  const set = (next: number) => change(Math.round(Math.min(most, Math.max(least, next))))
  const drag = (event: PointerEvent<HTMLElement>) => {
    event.preventDefault()
    const {currentTarget: line, clientX: start, pointerId} = event
    line.setPointerCapture(pointerId)
    const move = (next: globalThis.PointerEvent) => set(size + (next.clientX - start) * way)
    line.addEventListener('pointermove', move)
    line.addEventListener('lostpointercapture', () => line.removeEventListener('pointermove', move), {once: true})
  }
  const key = (event: KeyboardEvent) => {
    const by = {ArrowLeft: -16, ArrowRight: 16}[event.key]
    if (!by) return
    event.preventDefault()
    set(size + by * way)
  }
  return <span role="separator" tabIndex={0} aria-orientation="vertical" aria-label={`Width of ${title}`} aria-valuenow={size} aria-valuemin={least} aria-valuemax={most} data-slot="edge" data-left={left || undefined} onPointerDown={drag} onKeyDown={key} onDoubleClick={() => change()} />
}

/** Which columns there are. */
function Chooser<T extends object>({table, usual}: {table: {getAllLeafColumns: () => Column<Features, T>[]; setColumnVisibility: (visible: ColumnVisibilityState) => void; setColumnSizing: (sizes: ColumnSizingState) => void}; usual: ColumnVisibilityState}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Columns" title="Columns" />}><SlidersHorizontalIcon /></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {table.getAllLeafColumns().filter(({columnDef: {meta}}) => !meta?.lead && !meta?.end).map((column) => (
          <DropdownMenuCheckboxItem key={column.id} checked={column.getIsVisible()} onCheckedChange={(on) => column.toggleVisibility(on)}><span>{titleOf(column)}</span></DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => { table.setColumnVisibility(usual); table.setColumnSizing({}) }}><span>Reset columns</span></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A table that is still coming. */
export const Blank = <T extends object>(props: Omit<TableProps<T>, 'rows' | 'id'>) => (
  <Frame className="relative"><span role="status" className="sr-only">Loading</span><DataTable id={() => ''} {...props} /></Frame>
)

/** A list of the server's: still coming, not to be had, empty, or there. */
export function Listed<T extends object>({list: {rows, trouble, reload}, none, ...rest}: {list: List<T>; none: ReactNode} & Omit<TableProps<T>, 'rows'>) {
  if (!rows) return trouble ? <Trouble text={trouble} again={reload} /> : <Blank {...rest} />
  return <>
    {trouble && <Stale text={trouble} again={reload} />}
    {rows.length === 0 ? none : <Frame><DataTable rows={rows} {...rest} /></Frame>}
  </>
}
