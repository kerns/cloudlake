// How the storage of a dataset changes from one version of Cloudlake to the next.
// Each dataset keeps the number of steps it has had, and takes the missing ones
// when it wakes up. Code that knows fewer steps than that leaves it alone: it
// would read or write it wrongly, and there is no way back from that.

export type Step = (sql: SqlStorage) => void

/** False: a newer version was here, and nothing may be read or written. */
export function takeSteps(storage: DurableObjectStorage, steps: Step[]): boolean {
  const {sql} = storage
  sql.exec('CREATE TABLE IF NOT EXISTS steps (one INTEGER PRIMARY KEY CHECK (one = 1), taken INTEGER NOT NULL)')
  const taken = sql.exec<{taken: number}>('SELECT taken FROM steps').toArray()[0]?.taken ?? 0
  if (taken < steps.length) {
    // All of them or none, and the number with them.
    storage.transactionSync(() => {
      for (const step of steps.slice(taken)) step(sql)
      sql.exec('INSERT OR REPLACE INTO steps VALUES (1, ?)', steps.length)
    })
  }
  return taken <= steps.length
}
