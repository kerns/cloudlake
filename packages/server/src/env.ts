import type {Dataset} from './dataset'
import type {Log} from './log'

export interface Env {
  /** One object per project and dataset. */
  DATASET: DurableObjectNamespace<Dataset>
  /** One object per project: what was asked and sent, for a week. */
  LOG: DurableObjectNamespace<Log>
  /** Users, sessions, projects, datasets, roles, tokens, CORS origins. */
  DB: D1Database
  /** Uploaded originals. */
  MEDIA: R2Bucket
  IMAGES: ImagesBinding
  /** Which language model writes for editors, and the key for it, until one is chosen in the dashboard: see ai.ts. Worker secrets; `cloudlake ai` wrote them up to 0.1.3. */
  AI_SETTINGS?: string
  AI_KEY?: string
  /** Workers AI. The command line adds it to every server it puts online; used only when chosen. */
  AI?: {run(model: string, input: Record<string, unknown>): Promise<Record<string, any>>}
  /** The project this Worker serves when the host name does not say. */
  PROJECT_ID: string
  /** Where datasets are kept, see region.ts. Never change it on a server with content. */
  REGION?: string
  /** Written by the command line when it puts a server online. */
  CLOUDLAKE_VERSION?: string
  /** Creates the first administrator, once. After that it locks the API key for AI, so it stays. A Worker secret. */
  SETUP_CODE?: string
}

/** The product's name, wherever a person reads it. Rename it here. */
export const PRODUCT = 'Cloudlake'

export type Role = 'administrator' | 'editor' | 'viewer'

export const ROLES: Record<Role, {title: string; description: string}> = {
  administrator: {title: 'Administrator', description: 'Read and edit everything, and manage users, tokens and datasets'},
  editor: {title: 'Editor', description: 'Read and edit all documents'},
  viewer: {title: 'Viewer', description: 'Read all documents, drafts included'},
}

export const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && Object.hasOwn(ROLES, value)
