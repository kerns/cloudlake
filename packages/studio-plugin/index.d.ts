import type {WorkspaceOptions} from 'sanity'
export function cloudlake(options: {
  url?: string
  links?: boolean
  /** Enable only with cloudlakeTasks in a production build. */
  tasks?: boolean
}): Partial<Pick<WorkspaceOptions, 'projectId' | 'apiHost' | 'unstable_clientFactory' | 'tasks'>>
