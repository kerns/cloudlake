import {boom} from './errors'
import type {Env, Role} from './env'
import type {Line} from './log'
import {datasetStub} from './region'
import {
  type DatasetRow, type Identity, type Project, findProject, onlyProject, identify, findDataset,
} from './directory'

/** What the engine is told about a caller: see engine/src/query.rs. */
export interface Caller {
  api: string
  identity: string | null
  publicOnly: boolean
  noAccess: boolean
  project: string
  dataset: string
}

const RANK: Record<Role, number> = {viewer: 1, editor: 2, administrator: 3}

/** One API request and what is known about it. */
export class Call {
  params: Record<string, string> = {}
  #who: Promise<Identity | undefined> | undefined

  constructor(
    readonly request: Request,
    readonly env: Env,
    readonly ctx: ExecutionContext,
    readonly url: URL,
    /** `v1`, `vX` or `vYYYY-MM-DD`. */
    readonly api: string,
    readonly project: Project,
    /** What the log will say about this request. */
    readonly line: Line,
  ) {}

  get query() {
    return this.url.searchParams
  }

  flag(name: string): boolean {
    return this.query.get(name) === 'true'
  }

  get isRead() {
    return this.request.method === 'GET' || this.request.method === 'HEAD'
  }

  /** The caller; none when no credential was sent. A bad one is a 401. */
  who(): Promise<Identity | undefined> {
    this.#who ??= this.#identify()
    return this.#who
  }

  async #identify() {
    const header = this.request.headers.get('authorization')
    if (!header) return undefined
    const credential = /^Bearer\s+(\S+)$/i.exec(header)?.[1]
    // Reads may reuse a check a few seconds old; writes never do.
    const found = credential && (await identify(this.env, this.project.id, credential))
    if (!found) throw boom(401, 'Session not found', {errorCode: 'SIO-401-ANF'})
    this.line.who = {type: found.kind, id: found.id, name: found.name}
    return found
  }

  /** The caller, who needs at least `role` in the project. */
  async need(role: Role): Promise<Identity & {role: Role}> {
    const who = await this.who()
    if (!who) throw boom(401, 'You must be signed in', {errorCode: 'SIO-401-ANF'})
    if (!who.role || RANK[who.role] < RANK[role]) {
      throw boom(403, `This needs the ${role} role in project ${this.project.id}`)
    }
    return who as Identity & {role: Role}
  }

  async dataset(name = this.params.dataset!): Promise<DatasetRow> {
    const found = await findDataset(this.env, this.project.id, name, !this.isRead)
    if (found) return found
    throw boom(404, `Dataset "${name}" not found for project ID "${this.project.id}"`)
  }

  /** What the caller may read in `dataset`. */
  async reader(dataset: DatasetRow): Promise<Caller> {
    const who = await this.who()
    const member = Boolean(who?.role)
    return {
      api: this.api,
      identity: who?.id ?? null,
      publicOnly: !member,
      noAccess: !member && dataset.acl_mode === 'private',
      project: this.project.id,
      dataset: dataset.name,
    }
  }

  /** Asks the dataset's Durable Object. Its answer is the HTTP answer. */
  ask(dataset: DatasetRow, path: string, body: unknown): Promise<Response> {
    return askDataset(this.env, dataset, path, body)
  }
}

export function askDataset(env: Env, dataset: Pick<DatasetRow, 'object'>, path: string, body: unknown) {
  const stub = datasetStub(env, dataset.object)
  return stub.fetch(`https://dataset${path}`, {method: 'POST', body: JSON.stringify(body)})
}

/** The project a request is about: header, path, host name, or the default. */
export async function projectOf(env: Env, request: Request, url: URL, path: string): Promise<Project> {
  const named = request.headers.get('x-sanity-project-id') ?? /^\/(?:images|files|projects|hooks\/projects)\/([^/]+)/.exec(path)?.[1]
  if (named) {
    const project = await findProject(env, named)
    if (project) return project
    // At cms.example.com, Studio and the client take "cms" for the project ID.
    const own = named === url.hostname.split('.')[0] ? (await findProject(env, env.PROJECT_ID)) ?? (await onlyProject(env)) : null
    if (own) return own
    throw boom(404, `Project "${named}" not found`, {errorCode: 'SIO-404-PNF'})
  }
  const label = url.hostname.split('.')[0]!
  const project =
    (/^[a-z0-9][a-z0-9-]*$/.test(label) ? await findProject(env, label) : null) ??
    (await findProject(env, env.PROJECT_ID)) ??
    (await onlyProject(env))
  if (project) return project
  throw boom(404, 'This server has not been set up yet. Open /setup to create the first administrator.', {
    errorCode: 'SIO-404-PNF',
  })
}
