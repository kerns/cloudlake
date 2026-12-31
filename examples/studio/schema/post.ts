import {ComposeIcon} from '@sanity/icons/Compose'
import {defineArrayMember, defineField, defineType} from 'sanity'
import {choice, picture, text} from './parts'

export const post = defineType({
  name: 'post', title: 'Post', type: 'document', icon: ComposeIcon,
  fields: [
    defineField({name: 'title', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'slug', type: 'slug', options: {source: 'title'}}),
    defineField({name: 'summary', type: 'text', rows: 3}),
    defineField({name: 'publishedAt', type: 'datetime'}),
    defineField({name: 'author', type: 'reference', to: [{type: 'author'}]}),
    defineField({name: 'categories', type: 'array', of: [defineArrayMember({type: 'reference', to: [{type: 'category'}]})]}),
    defineField({name: 'lake', type: 'reference', to: [{type: 'lake'}], description: 'The lake this is about. Its page then lists this post.'}),
    choice('layout', 'Layout', [{value: 'standard', title: 'Picture below the title'}, {value: 'cover', title: 'Picture across the page'}]),
    picture('mainImage', 'Main image'),
    text(),
    defineField({name: 'attachment', type: 'file'}),
  ],
  orderings: [{name: 'newest', title: 'Newest first', by: [{field: 'publishedAt', direction: 'desc'}]}],
  preview: {select: {title: 'title', subtitle: 'author.name', media: 'mainImage'}},
})
