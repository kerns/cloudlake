// Optional hosted services Studio asks for. Reads get the answer of a project
// that does not use them; anything that would have to store something is
// refused, so nothing is lost silently.
import {boom, unsupported} from './errors'

const EMPTY: [RegExp, unknown][] = [
  [/^\/intake\/telemetry-status$/, {status: 'denied'}],
  [/^\/journey\/announcements$/, []],
  [/^\/journey\/(trial|content-releases|scheduled-drafts|tasks|comments)$/, null],
  [/^\/help$/, {}],
  [/^\/projects\/[^/]+\/applications$/, {data: []}],
  [/^\/projects\/[^/]+\/user-applications$/, []],
  // History is kept for ever here; Studio reads the plan's number of days.
  [/^\/subscriptions\/project\/[^/]+$/, {featureTypes: {retention: {features: [{attributes: {maxRetentionDays: null}}]}}}],
  [/^\/geoip\/country$/, {}],
  [/^\/schedules\//, {schedules: []}],
  // Vision looks here for queries its older versions saved for one person. It saves none here itself.
  [/^(\/projects\/[^/]+)?\/users\/me\/preferences\/[^/]+\/items$/, {data: [], nextCursor: null}],
  [/^\/projects\/[^/]+\/datasets\/[^/]+\/embeddings-index\/settings$/, {enabled: false}],
]

const ABSENT: [RegExp, string][] = [
  [/^\/media-libraries\//, 'Media Library'],
  [/^\/canvases\//, 'Canvas'],
  [/^\/dashboards\//, 'Dashboard'],
  [/^\/(knowledge-bases|agent|assist|embeddings-index)\//, 'AI features'],
  [/^\/descriptors\//, 'Schema storage'],
  [/^\/projects\/[^/]+\/user-applications\//, 'Hosted Studios'],
  [/^\/projects\/[^/]+\/datasets\/[^/]+\/settings\/indexing$/, 'Search indexing'],
]

const REFUSED: [RegExp, string][] = [
  [/^\/(graphql|apis\/graphql)\//, 'GraphQL'],
  [/^\/schedules\//, 'Scheduled publishing'],
  [/^\/journey\//, 'Announcements'],
]

/** The answer for an optional service, or none when `path` is not one. */
export function inert(method: string, path: string): Response | undefined {
  if (method === 'POST' && /^\/intake\/(batch|tracing|feedback)$/.test(path)) {
    return new Response(null, {status: 204})
  }
  if (method === 'GET') {
    const empty = EMPTY.find(([pattern]) => pattern.test(path))
    if (empty) return Response.json(empty[1])
  }
  if (method === 'GET' && /^\/agent\/[^/]+\/bundles\/mine\/listen$/.test(path)) {
    // What an AI agent is working on: nothing, and Studio waits to hear so. It
    // asks again in an hour, instead of keeping a connection open.
    return new Response('retry: 3600000\nevent: bundles\ndata: {"bundles":[]}\n\n', {headers: {'content-type': 'text/event-stream; charset=utf-8'}})
  }
  const absent = ABSENT.find(([pattern]) => pattern.test(path))
  if (absent) throw boom(404, `${absent[1]} is not supported by this server`)
  const refused = REFUSED.find(([pattern]) => pattern.test(path))
  if (refused) throw unsupported(refused[1])
  return undefined
}
