import {DocumentIcon} from '@sanity/icons/Document'
import {defineArrayMember, defineField, defineType} from 'sanity'
import {sections} from './sections'

/** Made of sections, in any order. The one with the slug "home" is the start page. */
export const page = defineType({
  name: 'page', title: 'Page', type: 'document', icon: DocumentIcon,
  fields: [
    defineField({name: 'title', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'slug', type: 'slug', options: {source: 'title'}, description: 'The page with the slug "home" is the start page.', validation: (rule) => rule.required()}),
    defineField({name: 'summary', type: 'text', rows: 2, description: 'For search engines and shared links.'}),
    defineField({
      name: 'sections', type: 'array',
      of: sections.map(({name}) => defineArrayMember({type: name})),
      options: {insertMenu: {views: [{name: 'list'}]}},
    }),
  ],
  preview: {select: {title: 'title', slug: 'slug.current'}, prepare: ({title, slug}) => ({title, subtitle: slug === 'home' ? '/' : `/${slug ?? ''}`})},
})
