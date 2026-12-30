// The edit log as /data/history shows it.
import {withEngine} from './engine'
import {boom} from './errors'

const JSON_HEADERS = {'content-type': 'application/json; charset=utf-8'}
const DELETED = null

const list = (ids: string[]) => JSON.stringify(ids)
const micros = (time: string, name: string): number => {
  const ms = Date.parse(time)
  if (Number.isNaN(ms)) throw boom(400, `${name}: "${time}" is not a time`)
  // Digits after the milliseconds count too.
  const finer = /\.\d{3}(\d{1,3})/.exec(time)?.[1] ?? ''
  return ms * 1000 + Number(finer.padEnd(3, '0'))
}
const isoTime = (us: number) =>
  new Date(Math.floor(us / 1000)).toISOString().replace('Z', `${String(us % 1000).padStart(3, '0')}Z`)

/** The numbers of the last transaction before a document's deletion, or its newest. */
function lastRevision(sql: SqlStorage, id: string): string | undefined {
  return sql
    .exec<{rev: string}>(
      'SELECT rev FROM log_docs WHERE doc_id = ? AND rev IS NOT NULL ORDER BY seq DESC, at DESC LIMIT 1',
      id,
    )
    .toArray()[0]?.rev
}

export interface DocumentsAt {
  ids: string[]
  revision?: string
  time?: string
  last: boolean
}

export function documentsAt(sql: SqlStorage, {ids, revision, time, last}: DocumentsAt): Response {
  const at = (point: object) => withEngine(sql, (engine) => engine.document_at(JSON.stringify(point)))
  let documents: string
  if (last) {
    const found = ids.flatMap((id) => {
      const rev = lastRevision(sql, id)
      return rev === undefined ? [] : [at({ids: [id], revision: rev}).slice(1, -1)]
    })
    documents = `[${found.filter(Boolean).join(',')}]`
  } else {
    documents = at({ids, ...(revision ? {revision} : {timeUs: micros(time!, 'time')})})
  }
  return new Response(`{"documents":${documents}}`, {headers: JSON_HEADERS})
}

export interface TransactionsRequest {
  ids: string[] | null
  authors: string[] | null
  from: string | null
  to: string | null
  fromTime: string | null
  toTime: string | null
  reverse: boolean
  limit: number
  mutations: boolean
  effects: boolean
  /** Only the documents asked for, not everything else the transaction changed. */
  identifiedOnly: boolean
}

export function transactions(sql: SqlStorage, request: TransactionsRequest): Response {
  const seqOf = (txid: string | null, name: string): number | null => {
    if (!txid) return null
    const row = sql.exec<{seq: number}>('SELECT seq FROM log WHERE txid = ?', txid).toArray()[0]
    if (!row) throw boom(400, `${name}: transaction "${txid}" not found`)
    return row.seq
  }
  const where = ['1']
  const binds: (string | number)[] = []
  const add = (clause: string, value: string | number | null) => {
    if (value === null) return
    where.push(clause)
    binds.push(value)
  }
  add('l.seq >= ?', seqOf(request.from, 'fromTransaction'))
  add('l.seq <= ?', seqOf(request.to, 'toTransaction'))
  add('l.time_us >= ?', request.fromTime && micros(request.fromTime, 'fromTime'))
  add('l.time_us <= ?', request.toTime && micros(request.toTime, 'toTime'))
  add('l.author IN (SELECT value FROM json_each(?))', request.authors && list(request.authors))
  add(
    'l.seq IN (SELECT seq FROM log_docs WHERE doc_id IN (SELECT value FROM json_each(?)))',
    request.ids && list(request.ids),
  )
  const order = request.reverse ? 'DESC' : 'ASC'
  const page = sql
    .exec<{seq: number; txid: string; author: string; time_us: number}>(
      `SELECT l.seq, l.txid, l.author, l.time_us FROM log l WHERE ${where.join(' AND ')}
       ORDER BY l.seq ${order} LIMIT ?`,
      ...binds,
      request.limit,
    )
    .toArray()
  const wanted = request.identifiedOnly && request.ids ? new Set(request.ids) : null
  let at = 0
  const encoder = new TextEncoder()
  const line = (row: (typeof page)[number]): string => {
    const docs = sql
      .exec<{doc_id: string; apply: string; revert: string}>(
        'SELECT doc_id, apply, revert FROM log_docs WHERE seq = ? ORDER BY at',
        row.seq,
      )
      .toArray()
      .filter((doc) => !wanted || wanted.has(doc.doc_id))
    const fields = [
      `"id":${JSON.stringify(row.txid)}`,
      `"timestamp":"${isoTime(row.time_us)}"`,
      `"author":${JSON.stringify(row.author)}`,
      `"documentIDs":${list(docs.map((doc) => doc.doc_id))}`,
    ]
    if (request.mutations) {
      let mutations = withEngine(sql, (engine) => engine.mutations_of(row.seq))
      if (wanted) {
        const all = JSON.parse(mutations) as Record<string, {_id?: string; id?: string}>[]
        mutations = JSON.stringify(
          all.filter((one) => Object.values(one).some((body) => wanted.has((body._id ?? body.id)!))),
        )
      }
      fields.push(`"mutations":${mutations}`)
    }
    if (request.effects) {
      const effects = docs.map(
        (doc) => `${JSON.stringify(doc.doc_id)}:{"apply":${doc.apply},"revert":${doc.revert}}`,
      )
      fields.push(`"effects":{${effects.join(',')}}`)
    }
    return `{${fields.join(',')}}\n`
  }
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const rows = page.slice(at, at + 50)
      at += rows.length
      if (rows.length === 0) return controller.close()
      controller.enqueue(encoder.encode(rows.map(line).join('')))
    },
  })
  return new Response(stream, {headers: {'content-type': 'application/x-ndjson'}})
}

// --- Document events

interface Write {
  seq: number
  id: string
  prev: string | null
  rev: string | null
  txid: string
  author: string
  time: number
}

type Event = Record<string, unknown>
const isDraft = (id: string) => id.startsWith('drafts.')
const draftFirst = <T>(items: T[], id: (item: T) => string) => items.find((item) => isDraft(id(item))) ?? items[0]
const release = (id: string) => (id.startsWith('versions.') ? {releaseId: id.split('.')[1]} : {})

/**
 * What happened to `id` in one transaction, given which drafts and versions
 * existed after it. The rules are Liberty's (`history/events/derive.rs`, MIT).
 */
export function eventOf(
  id: string, published: string, writes: Write[], alive: Map<string, string>, publishedAlive: boolean,
): Event | undefined {
  const own = writes.find((write) => write.id === id)
  const main = writes.find((write) => write.id === published)
  const removed = writes.filter((write) => write.id !== published && write.rev === DELETED)
  const consumed = draftFirst(removed, (write) => write.id)
  const [{txid}] = writes as [Write]
  let family: Event | undefined
  if (main) {
    if (main.rev === DELETED) {
      const rest = draftFirst([...alive], ([one]) => one)
      family = rest
        ? {type: 'unpublishDocument', versionId: rest[0], versionRevisionId: rest[1], ...release(rest[0])}
        : {type: 'deleteDocumentGroup'}
    } else if (consumed) {
      family = {
        type: 'publishDocumentVersion', revisionId: txid, versionId: consumed.id, ...release(consumed.id),
        ...(isDraft(consumed.id) && {versionRevisionId: consumed.prev}),
        publishCause: isDraft(consumed.id) ? 'document.publish' : txid.startsWith('sched:') ? 'release.schedule' : 'release.publish',
      }
    } else {
      family = {type: main.prev === null ? 'createLiveDocument' : 'updateLiveDocument', revisionId: txid}
    }
  } else if (removed.length > 0 && alive.size === 0 && !publishedAlive) {
    family = {type: 'deleteDocumentGroup'}
  }
  if (id === published) return family
  if (family && (family.versionId === id || (family.type === 'deleteDocumentGroup' && own))) return family
  if (!own) return undefined
  if (own.rev === DELETED) {
    return {type: 'deleteDocumentVersion', versionId: id, versionRevisionId: own.prev, ...release(id)}
  }
  if (own.prev === null) {
    return {type: 'createDocumentVersion', versionId: id, versionRevisionId: txid, ...release(id)}
  }
  return undefined
}

export interface EventsRequest {
  id: string
  limit: number
  cursor: number | null
}

export function documentEvents(sql: SqlStorage, {id, limit, cursor}: EventsRequest): Response {
  const published = id.replace(/^(drafts\.|versions\.[^.]+\.)/, '')
  const family = list([
    ...new Set([
      published,
      `drafts.${published}`,
      id,
      ...sql
        .exec<{doc_id: string}>(
          `SELECT DISTINCT doc_id FROM log_docs WHERE doc_id >= 'versions.' AND doc_id < 'versions/'
           AND substr(doc_id, -length(?1) - 1) = '.' || ?1`,
          published,
        )
        .toArray()
        .map((row) => row.doc_id),
    ]),
  ])
  // What exists just before the page starts, then backwards from there.
  const alive = new Map<string, string>()
  let publishedAlive = false
  for (const row of sql.exec<{doc_id: string; rev: string | null}>(
    `SELECT d.doc_id, d.rev FROM json_each(?1) f JOIN log_docs d ON d.doc_id = f.value
     WHERE d.rowid = (SELECT x.rowid FROM log_docs x WHERE x.doc_id = f.value AND (?2 IS NULL OR x.seq < ?2)
                      ORDER BY x.seq DESC, x.at DESC LIMIT 1)`,
    family,
    cursor,
  )) {
    if (row.rev === DELETED) continue
    if (row.doc_id === published) publishedAlive = true
    else alive.set(row.doc_id, row.rev)
  }
  const rows = sql.exec<Write & Record<string, SqlStorageValue>>(
    `SELECT d.seq, d.doc_id AS id, d.prev_rev AS prev, d.rev, l.txid, l.author, l.time_us AS time
     FROM log_docs d JOIN log l ON l.seq = d.seq
     WHERE d.doc_id IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR d.seq < ?2)
     ORDER BY d.seq DESC, d.at ASC`,
    family,
    cursor,
  )
  const events: Event[] = []
  let next = ''
  let txn: Write[] = []
  const finish = () => {
    const [first] = txn
    if (!first) return
    const event = eventOf(id, published, txn, alive, publishedAlive)
    if (event) {
      const {type, ...rest} = event
      events.push({type, timestamp: isoTime(first.time), author: first.author, documentId: published, ...rest})
    }
    for (const write of txn) {
      if (write.id === published) publishedAlive = write.prev !== null
      else if (write.prev === null) alive.delete(write.id)
      else alive.set(write.id, write.prev)
    }
    txn = []
  }
  for (const row of rows) {
    if (txn[0] && txn[0].seq !== row.seq) {
      const {seq} = txn[0]
      finish()
      if (events.length >= limit) {
        next = String(seq)
        break
      }
    }
    txn.push({...row})
  }
  if (!next) finish()
  return Response.json({events: events.length > 0 ? {[id]: events} : {}, nextCursor: next})
}

// --- Release events

export interface ReleaseEventsRequest {
  release: string
  limit: number
  cursor: string | null
}

const STATES: Record<string, string> = {
  scheduled: 'scheduleRelease', published: 'publishRelease', archived: 'archiveRelease',
}

/** What one transaction did to a release document, read from its mutations. */
function releaseStep(mutations: string, id: string): Event | undefined {
  for (const mutation of JSON.parse(mutations) as Record<string, any>[]) {
    if (mutation.create?._id === id || mutation.createOrReplace?._id === id) return {type: 'createRelease'}
    const {patch} = mutation
    if (patch?.id !== id || !patch.set?.state) continue
    const {state, publishAt} = patch.set as {state: string; publishAt?: string}
    if (state === 'scheduled') return {type: 'scheduleRelease', publishAt}
    // Back to active: from the archive, or from a schedule.
    return {type: STATES[state] ?? (patch.unset?.includes('publishAt') ? 'unscheduleRelease' : 'unarchiveRelease')}
  }
  return undefined
}

/** Newest first, as Liberty orders them; the cursor is `<seq>:<document id>`. */
export function releaseEvents(sql: SqlStorage, {release, limit, cursor}: ReleaseEventsRequest): Response {
  const own = `_.releases.${release}`
  const from = /^(\d+):(.+)$/.exec(cursor ?? '')
  if (cursor && !from) throw boom(400, 'nextCursor is not valid')
  const rows = sql.exec<Write & Record<string, SqlStorageValue>>(
    `SELECT d.seq, d.doc_id AS id, d.prev_rev AS prev, d.rev, l.txid, l.author, l.time_us AS time
     FROM log_docs d JOIN log l ON l.seq = d.seq
     WHERE (d.doc_id = ?1 OR (d.doc_id > ?2 AND d.doc_id < ?3 AND (d.prev_rev IS NULL OR d.rev IS NULL)))
     AND (?4 IS NULL OR d.seq < ?4 OR (d.seq = ?4 AND d.doc_id < ?5))
     ORDER BY d.seq DESC, d.doc_id DESC`,
    own, `versions.${release}.`, `versions.${release}/`, from ? Number(from[1]) : null, from?.[2] ?? null,
  )
  const steps = new Map<number, Event | undefined>()
  const stepOf = (seq: number) => {
    if (!steps.has(seq)) steps.set(seq, releaseStep(withEngine(sql, (engine) => engine.mutations_of(seq)), own))
    return steps.get(seq)
  }
  const events: Event[] = []
  let last = ''
  let next = ''
  for (const row of rows) {
    const step = stepOf(row.seq)
    let event: Event | undefined
    if (row.id === own) {
      event = row.rev === DELETED ? undefined : step
    } else if (!step || step.type === 'createRelease') {
      // Publishing, archiving and unarchiving move the documents themselves.
      const [document] = JSON.parse(
        withEngine(sql, (engine) => engine.document_at(JSON.stringify({ids: [row.id], revision: row.rev ?? row.prev}))),
      ) as {_type?: string}[]
      event = {
        type: row.rev === DELETED ? 'discardDocumentFromRelease' : 'addDocumentToRelease',
        documentId: row.id.slice(`versions.${release}.`.length), documentType: document?._type ?? '', versionId: row.id,
        ...(row.rev !== DELETED && {revisionId: row.txid}), versionRevisionId: row.rev ?? row.prev,
      }
    }
    if (!event) continue
    if (events.length >= limit) {
      next = last
      break
    }
    last = `${row.seq}:${row.id}`
    const {type, ...rest} = event
    events.push({type, timestamp: isoTime(row.time), author: row.author, releaseName: release, ...rest})
  }
  return Response.json({events, nextCursor: next})
}
