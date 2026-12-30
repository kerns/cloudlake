import type {Dataset} from './dataset'
import type {Log} from './log'

export interface Env {
  /** One object per project and dataset. */
  DATASET: DurableObjectNamespace<Dataset>
  /** One object per project: what was asked and sent, for a week. */
  LOG: DurableObjectNamespace<Log>
  /** Users, sessions, projects, datasets, roles, tokens, CORS origins. */
  DB: D1Database
  /** Uploaded originals and exports. */
  MEDIA: R2Bucket
  IMAGES: ImagesBinding
  /** The project this Worker serves when the host name does not say. */
  PROJECT_ID: string
  /** Where datasets are kept, see region.ts. Never change it on a server with content. */
  REGION?: string
  /** Needed once, to create the first administrator. A Worker secret. */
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
