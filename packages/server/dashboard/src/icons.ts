import {createLucideIcon} from 'lucide-react'

/** The plain bin. Lucide 1.96 gives `Trash` the two lines that only `Trash2` had; these are its own paths from before. */
export const Trash = createLucideIcon('trash-plain', [
  ['path', {d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', key: 'body'}],
  ['path', {d: 'M3 6h18', key: 'lid'}],
  ['path', {d: 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', key: 'handle'}],
])
