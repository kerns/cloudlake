import {DropIcon} from '@sanity/icons/Drop'
import {defineField, defineType} from 'sanity'
import {picture, text} from './parts'

export const lake = defineType({
  name: 'lake', title: 'Lake', type: 'document', icon: DropIcon,
  fields: [
    defineField({name: 'name', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'slug', type: 'slug', options: {source: 'name'}, validation: (rule) => rule.required()}),
    defineField({name: 'summary', type: 'text', rows: 2}),
    defineField({name: 'depth', title: 'Greatest depth', type: 'number', description: 'In metres', validation: (rule) => rule.positive()}),
    defineField({name: 'area', type: 'number', description: 'In hectares', validation: (rule) => rule.positive()}),
    defineField({name: 'elevation', type: 'number', description: 'In metres above the sea'}),
    defineField({name: 'surveyed', title: 'Last measured', type: 'date'}),
    picture('photo'),
    picture('chart', 'Depth chart'),
    text('description'),
  ],
  orderings: [{name: 'deepest', title: 'Deepest first', by: [{field: 'depth', direction: 'desc'}]}],
  preview: {
    select: {title: 'name', depth: 'depth', media: 'photo'},
    prepare: ({title, depth, media}) => ({title, media, subtitle: depth ? `${depth} m deep` : undefined}),
  },
})
