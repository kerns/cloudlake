// Loads the WebAssembly engine once per isolate and points it at the storage
// of whichever Durable Object is calling. Every engine call is synchronous, so
// two objects in one isolate never overlap.
import * as wasm from './engine.js'
import module from './engine.wasm'
import {HttpError} from '../errors'

const BATCH_BYTES = 256 * 1024
const encoder = new TextEncoder()

interface OpenCursor {
  rows: Iterator<SqlStorageValue[]>
  close(): void
}

/** What the engine calls back into: see engine/src/host.rs. */
class Bridge {
  sql: SqlStorage | undefined
  #cursors = new Map<number, OpenCursor>()
  #next = 1
  #buffer = new Uint8Array(BATCH_BYTES * 2)
  #view = new DataView(this.#buffer.buffer)

  open = (sql: string, binds: (string | number | null)[]): number => {
    if (!this.sql) throw new Error('the engine was called without a storage')
    const cursor = this.sql.exec(sql, ...binds)
    const id = this.#next++
    this.#cursors.set(id, {rows: cursor.raw() as Iterator<SqlStorageValue[]>, close() {}})
    return id
  }

  next = (id: number): Uint8Array | undefined => {
    const cursor = this.#cursors.get(id)
    if (!cursor) return undefined
    let at = 0
    while (at < BATCH_BYTES) {
      const step = cursor.rows.next()
      if (step.done) {
        this.#cursors.delete(id)
        break
      }
      for (const value of step.value) at = this.#write(at, value)
    }
    return at === 0 ? undefined : this.#buffer.subarray(0, at)
  }

  close = (id: number): void => {
    this.#cursors.delete(id)
  }

  uuid = (): string => crypto.randomUUID()

  /** Forgets cursors a failed call left open. */
  reset() {
    this.#cursors.clear()
  }

  #write(at: number, value: SqlStorageValue): number {
    if (value === null) {
      this.#room(at + 1)
      this.#buffer[at] = 0
      return at + 1
    }
    if (typeof value === 'number') {
      this.#room(at + 9)
      this.#buffer[at] = 1
      this.#view.setFloat64(at + 1, value, true)
      return at + 9
    }
    const isText = typeof value === 'string'
    const most = isText ? value.length * 3 : value.byteLength
    this.#room(at + 5 + most)
    this.#buffer[at] = 2
    let length: number
    if (isText) {
      length = encoder.encodeInto(value, this.#buffer.subarray(at + 5)).written
    } else {
      this.#buffer.set(new Uint8Array(value), at + 5)
      length = value.byteLength
    }
    this.#view.setUint32(at + 1, length, true)
    return at + 5 + length
  }

  #room(bytes: number) {
    if (bytes <= this.#buffer.length) return
    const grown = new Uint8Array(Math.max(bytes, this.#buffer.length * 2))
    grown.set(this.#buffer)
    this.#buffer = grown
    this.#view = new DataView(grown.buffer)
  }
}

const bridge = new Bridge()
;(globalThis as {__cloudlake?: Bridge}).__cloudlake = bridge
let started = false

/** Runs `call` with the engine reading and writing `sql`. */
export function withEngine<T>(sql: SqlStorage, call: (engine: typeof wasm) => T): T {
  if (!started) {
    wasm.initSync({module})
    started = true
  }
  const outer = bridge.sql
  bridge.sql = sql
  try {
    return call(wasm)
  } catch (error) {
    bridge.reset()
    if (typeof error === 'string') {
      const {status, body} = JSON.parse(error) as {status: number; body: unknown}
      throw new HttpError(status, body)
    }
    if (error instanceof WebAssembly.RuntimeError) {
      // A trap leaves the instance unusable: start a fresh one.
      wasm.__wbg_reset_state()
      console.error('engine trap', error.stack)
      throw new HttpError(500, {
        error: {type: 'internalServerError', description: 'The query engine stopped unexpectedly'},
      })
    }
    throw error
  } finally {
    bridge.sql = outer
  }
}
