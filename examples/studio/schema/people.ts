import {TagIcon} from '@sanity/icons/Tag'
import {UserIcon} from '@sanity/icons/User'
import {defineField, defineType} from 'sanity'
import {picture} from './parts'

export const author = defineType({
  name: 'author', title: 'Author', type: 'document', icon: UserIcon,
  fields: [
    defineField({name: 'name', type: 'string', validation: (rule) => rule.required()}),
    picture('portrait'),
    defineField({name: 'bio', type: 'text', rows: 4}),
  ],
  preview: {select: {title: 'name', media: 'portrait'}},
})

export const category = defineType({
  name: 'category', title: 'Category', type: 'document', icon: TagIcon,
  fields: [
    defineField({name: 'title', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'description', type: 'text', rows: 3}),
  ],
})
