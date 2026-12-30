// Which scheduled releases are waiting. The release documents themselves are
// the schedule, so an import or a restored backup keeps its schedules too.

const WAITING = `type = 'system.release' AND json_extract(body, '$.state') = 'scheduled'
  AND json_extract(body, '$.error') IS NULL AND json_extract(body, '$.publishAt') IS NOT NULL`

interface Waiting {
  release: string
  rev: string
  at: number
}

function waiting(sql: SqlStorage): Waiting[] {
  return sql
    .exec<{release: string; rev: string; at: string}>(
      `SELECT substr(id, 12) AS release, rev, json_extract(body, '$.publishAt') AS at FROM documents WHERE ${WAITING}`,
    )
    .toArray()
    .map((row) => ({...row, at: Date.parse(row.at)}))
    .filter(({at}) => !Number.isNaN(at))
    .sort((a, b) => a.at - b.at)
}

/** When the next release is to be published. */
export const nextRelease = (sql: SqlStorage): number | null => waiting(sql)[0]?.at ?? null

/** The releases whose time has come, oldest first. */
export const dueReleases = (sql: SqlStorage, now: number): Waiting[] => waiting(sql).filter(({at}) => at <= now)
