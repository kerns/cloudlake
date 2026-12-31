import {CogIcon} from '@sanity/icons/Cog'
import {defineArrayMember, defineField, defineType} from 'sanity'
import {isAddress} from './parts'

/** There is one of these, see structure.ts. */
export const settings = defineType({
  name: 'settings', title: 'Site settings', type: 'document', icon: CogIcon,
  fields: [
    defineField({name: 'title', type: 'string', description: 'The name of the website, at the top of every page.', validation: (rule) => rule.required()}),
    defineField({name: 'tagline', type: 'string'}),
    defineField({
      name: 'menu', type: 'array', description: 'The links at the top of every page.',
      of: [defineArrayMember({
        type: 'object', name: 'item',
        fields: [
          defineField({name: 'label', type: 'string', validation: (rule) => rule.required()}),
          defineField({name: 'path', type: 'string', description: 'Such as /lakes or /about', validation: (rule) => rule.required().custom(isAddress)}),
        ],
        preview: {select: {title: 'label', subtitle: 'path'}},
      })],
    }),
    defineField({name: 'footer', type: 'text', rows: 3}),
  ],
  preview: {prepare: () => ({title: 'Site settings'})},
})
