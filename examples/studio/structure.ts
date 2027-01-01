import {CogIcon} from '@sanity/icons/Cog'
import type {StructureResolver} from 'sanity/structure'

const FIRST = ['page', 'post', 'lake']
const LAST = ['author', 'category']

/** The settings are one document; everything else is a list. A type you add to the schema gets its list by itself, below the first ones. */
export const structure: StructureResolver = (S) => {
  const yours = S.documentTypeListItems().filter((item) => {
    const type = item.getId() ?? ''
    // The tags of the Media page are managed there.
    return ![...FIRST, ...LAST, 'settings'].includes(type) && !type.startsWith('media.')
  })
  return S.list().title('Content').items([
    ...FIRST.map((type) => S.documentTypeListItem(type)),
    ...yours,
    S.divider(),
    ...LAST.map((type) => S.documentTypeListItem(type)),
    S.divider(),
    S.listItem().id('settings').title('Site settings').icon(CogIcon).child(S.document().schemaType('settings').documentId('settings')),
  ])
}
