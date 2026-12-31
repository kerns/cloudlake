import {CogIcon} from '@sanity/icons/Cog'
import type {StructureResolver} from 'sanity/structure'

/** The settings are one document; everything else is a list. */
export const structure: StructureResolver = (S) =>
  S.list().title('Content').items([
    ...['page', 'post', 'lake'].map((type) => S.documentTypeListItem(type)),
    S.divider(),
    ...['author', 'category'].map((type) => S.documentTypeListItem(type)),
    S.divider(),
    S.listItem().id('settings').title('Site settings').icon(CogIcon).child(S.document().schemaType('settings').documentId('settings')),
  ])
