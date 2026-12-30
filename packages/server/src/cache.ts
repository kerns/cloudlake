/**
 * Remembers answers for a few seconds, in this isolate only.
 *
 * It holds finished answers, never promises. A promise belongs to the request
 * that made it: when a browser cancels that request, everybody else waiting
 * for the promise would wait for ever or fail.
 */
/**
 * How long a server may go on using a dataset's version before asking again:
 * the longest an anonymous reader can wait for a published change. next-sanity
 * waits 3 seconds after a webhook before it reads, so this has to be less.
 */
export const VERSION_MS = 2_000

export class ShortCache<T> {
  #entries = new Map<string, {value: T; until: number}>()

  constructor(
    readonly ms: number,
    readonly max = 1_000,
  ) {}

  async get(key: string, load: () => Promise<T>): Promise<T> {
    // From before asking, so that an answer is never older than `ms`.
    const now = Date.now()
    const known = this.#entries.get(key)
    if (known && known.until > now) return known.value
    const value = await load()
    if (this.#entries.size >= this.max) this.#entries.clear()
    this.#entries.set(key, {value, until: now + this.ms})
    return value
  }

  forget(key?: string) {
    if (key === undefined) this.#entries.clear()
    else this.#entries.delete(key)
  }
}
