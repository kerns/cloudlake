import type {WorkspaceOptions} from 'sanity'
export function cloudlake(options: {
  url?: string
  links?: boolean
  /** Shown in production builds that use cloudlakeTasks, when it knows the version of Studio. */
  tasks?: boolean
}): Partial<Pick<WorkspaceOptions, 'projectId' | 'apiHost' | 'unstable_clientFactory' | 'tasks'>>
