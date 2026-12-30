// The engine by itself, inside a local Durable Object, driven by
// tests/engine/*.mjs. Never deployed.
import {DurableObject} from 'cloudflare:workers'
import {withEngine} from '../../packages/server/src/engine'
import {HttpError} from '../../packages/server/src/errors'

interface Env {
  LAB: DurableObjectNamespace<Lab>
}

export class Lab extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const sql = this.ctx.storage.sql
    const body = request.method === 'POST' ? await request.text() : ''
    try {
      switch (url.pathname) {
        case '/reset':
          await this.ctx.storage.deleteAll()
          return new Response('ok')
        case '/migrate':
          withEngine(sql, (e) => e.migrate())
          return new Response('ok')
        case '/noop':
          return new Response('ok')
        case '/commit':
          return new Response(
            this.ctx.storage.transactionSync(() => withEngine(sql, (e) => e.commit(body))),
          )
        case '/deliver':
          return new Response(withEngine(sql, (e) => e.deliver(body)))
        case '/query':
          return new Response(
            withEngine(sql, (e) => {
              const out = e.query(body)
              return concat('{', out, '}')
            }),
          )
        case '/raw-load': {
          // Suite datasets: stored as given, without mutation rules.
          withEngine(sql, (e) => e.migrate())
          this.ctx.storage.transactionSync(() => {
            if (!url.searchParams.has('append'))
              for (const table of ['documents', 'refs']) sql.exec(`DELETE FROM ${table}`)
            let n = 0
            for (const line of body.split('\n')) {
              if (!line) continue
              const doc = JSON.parse(line)
              const id = String(doc._id ?? `none-${n++}`)
              const [, base] = /^(?:drafts\.|versions\.[^.]+\.)?(.*)$/.exec(id)!
              const variant = id.startsWith('drafts.')
                ? 'drafts'
                : id.startsWith('versions.')
                  ? id.split('.')[1]
                  : ''
              const {rid} = sql
                .exec<{rid: number}>(
                  `INSERT INTO documents (id, base, variant, type, rev, created_at, updated_at, updated_us, pub, gone, body)
                   VALUES (?,?,?,?,?,?,?,0,?,0,?) RETURNING rid`,
                  id, base!, variant!, String(doc._type ?? ''), String(doc._rev ?? ''),
                  String(doc._createdAt ?? ''), String(doc._updatedAt ?? ''),
                  id.includes('.') ? 0 : 1, line,
                )
                .one()
              const refs = new Set<string>()
              JSON.stringify(doc, (k, v) => (k === '_ref' && typeof v === 'string' && refs.add(v), v))
              for (const ref of refs) sql.exec('INSERT INTO refs VALUES (?,?,0)', rid, ref)
            }
          })
          return new Response('ok')
        }
        case '/usage':
          return Response.json(withEngine(sql, (e) => [...e.usage()]))
        case '/peak':
          withEngine(sql, (e) => e.usage())
          return new Response('ok')
        case '/size':
          return Response.json({bytes: sql.databaseSize})
        case '/plan':
          return Response.json(sql.exec(`EXPLAIN QUERY PLAN ${body}`).toArray())
        case '/sql':
          return Response.json(sql.exec(body).toArray())
        default:
          return new Response('not found', {status: 404})
      }
    } catch (error) {
      if (error instanceof HttpError) return Response.json(error.body, {status: error.status})
      return new Response(String((error as Error)?.stack ?? error), {status: 500})
    }
  }
}

function concat(before: string, middle: Uint8Array, after: string) {
  const e = new TextEncoder()
  const [a, b] = [e.encode(before), e.encode(after)]
  const out = new Uint8Array(a.length + middle.length + b.length)
  out.set(a)
  out.set(middle, a.length)
  out.set(b, a.length + middle.length)
  return out
}

export default {
  fetch(request, env) {
    const name = new URL(request.url).searchParams.get('do') ?? 'main'
    return env.LAB.get(env.LAB.idFromName(name)).fetch(request)
  },
} satisfies ExportedHandler<Env>
