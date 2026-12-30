// The Live Content API: tells websites that content changed, without saying
// what. A site then asks its queries again. Every query answer carries the
// tags that a later message names.
import type {Caller} from './call'
import {send, sse} from './dataset'

/** The Worker's first message on the socket. */
export interface LiveRequest {
  project: string
  dataset: string
  includeDrafts: boolean
  last: string | null
  until: number | null
}

export interface LiveSeat {
  kind: 'live'
  published: string
  /** Set when the reader may know that drafts change. */
  drafts: string | null
  until: number | null
}

const TAG = 'live'
/** The first API version whose answers carry tags. */
const SINCE = 'v2021-03-25'
const known = new Map<string, string>()

/** One tag per dataset and layer: FNV-1a in hex, as Liberty makes them. */
function tag(project: string, dataset: string, layer: 'dataset' | 'drafts'): string {
  const text = `${project}/${dataset}/${layer}`
  let made = known.get(text)
  if (!made) {
    let hash = 0xcbf29ce484222325n
    for (const byte of new TextEncoder().encode(text)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
    made = `s1:${hash.toString(16).padStart(16, '0')}`
    known.set(text, made)
  }
  return made
}

/** The tags of a query's answer: a preview also depends on the drafts. */
export function syncTags({api, project, dataset, perspective}: Caller & {perspective?: string}): string[] | null {
  if (api < SINCE) return null
  const tags = [tag(project, dataset, 'dataset')]
  if (perspective && !['raw', 'published', '["raw"]', '["published"]'].includes(perspective)) tags.push(tag(project, dataset, 'drafts'))
  return tags
}

/** What an answer that a change of `id` made old was tagged with. */
export const tagOf = (project: string, dataset: string, id: string) => tag(project, dataset, id.includes('.') ? 'drafts' : 'dataset')

const isPublished = (id: string) => !id.includes('.')

/** The message for a change of published content or only of drafts, if this reader gets one. */
function message(seat: LiveSeat, seq: number, published: boolean): string {
  // A raw query reads drafts too but has the first tag only, so a preview
  // hears both for either.
  const tags = seat.drafts ? [seat.published, seat.drafts] : published ? [seat.published] : null
  return tags ? sse('message', JSON.stringify({tags}), String(seq)) : ''
}

const head = (sql: SqlStorage) => sql.exec<{n: number}>('SELECT COALESCE(MAX(seq), 0) AS n FROM log').one().n

export const live = {
  open(ctx: DurableObjectState, socket: WebSocket, credential: string) {
    ctx.acceptWebSocket(socket, [TAG, credential])
  },

  is: (ctx: DurableObjectState, socket: WebSocket) => ctx.getTags(socket).includes(TAG),

  start(sql: SqlStorage, socket: WebSocket, {project, dataset, includeDrafts, last, until}: LiveRequest) {
    const seat: LiveSeat = {
      kind: 'live', until, published: tag(project, dataset, 'dataset'),
      drafts: includeDrafts ? tag(project, dataset, 'drafts') : null,
    }
    const newest = head(sql)
    socket.serializeAttachment(seat)
    if (last === null) return send(socket, sse('welcome', '{}', String(newest)))
    const from = /^\d+$/.test(last) ? Number(last) : Infinity
    if (from > newest) return send(socket, sse('restart', '{}', String(newest)))
    // One message stands for everything missed.
    const missed = sql
      .exec<{published: number; seq: number}>(
        "SELECT instr(doc_id, '.') = 0 AS published, MAX(seq) AS seq FROM log_docs WHERE seq > ? GROUP BY 1",
        from,
      )
      .toArray()
    const published = missed.some((row) => row.published === 1)
    const text = missed.length > 0 && message(seat, Math.max(...missed.map((row) => row.seq)), published)
    if (text) send(socket, text)
  },

  /** Tells everybody that `ids` changed in the newest transaction. */
  announce(ctx: DurableObjectState, sql: SqlStorage, ids: string[]) {
    const sockets = ctx.getWebSockets(TAG)
    if (sockets.length === 0) return
    const published = ids.some(isPublished)
    const seq = head(sql)
    for (const socket of sockets) {
      const seat = socket.deserializeAttachment() as LiveSeat | null
      if (!seat) continue
      if (seat.until !== null && seat.until < Date.now()) {
        socket.close(4001, 'Unauthorized')
        continue
      }
      const text = message(seat, seq, published)
      if (text) send(socket, text)
    }
  },
}
