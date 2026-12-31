// What a page can be made of. Each has its own look on the website, see
// src/sections.js there.
import {BlockquoteIcon} from '@sanity/icons/Blockquote'
import {DropIcon} from '@sanity/icons/Drop'
import {ImageIcon} from '@sanity/icons/Image'
import {ImagesIcon} from '@sanity/icons/Images'
import {SplitVerticalIcon} from '@sanity/icons/SplitVertical'
import {StackIcon} from '@sanity/icons/Stack'
import {defineArrayMember, defineField, defineType} from 'sanity'
import {STYLES, choice, gallery, isAddress, picture} from './parts'

const hero = defineType({
  name: 'hero', title: 'Opening', type: 'object', icon: ImageIcon,
  fields: [
    defineField({name: 'heading', type: 'string', validation: (rule) => rule.required()}),
    defineField({name: 'text', type: 'text', rows: 3}),
    choice('layout', 'Layout', [{value: 'cover', title: 'Picture across the page'}, {value: 'split', title: 'Text beside the picture'}]),
    picture('image'),
    defineField({name: 'linkText', title: 'Button', type: 'string'}),
    defineField({name: 'linkPath', title: 'Button leads to', type: 'string', description: 'Such as /lakes', validation: (rule) => rule.custom(isAddress)}),
  ],
  preview: {select: {title: 'heading', media: 'image'}, prepare: ({title, media}) => ({title, media, subtitle: 'Opening'})},
})

const stories = defineType({
  name: 'stories', title: 'Posts', type: 'object', icon: StackIcon,
  fields: [
    defineField({name: 'heading', type: 'string'}),
    choice('show', 'Show', [{value: 'latest', title: 'The latest'}, {value: 'category', title: 'One category'}, {value: 'chosen', title: 'Chosen by hand'}]),
    defineField({name: 'category', type: 'reference', to: [{type: 'category'}], hidden: ({parent}) => parent?.show !== 'category'}),
    defineField({name: 'chosen', title: 'Posts', type: 'array', of: [defineArrayMember({type: 'reference', to: [{type: 'post'}]})], hidden: ({parent}) => parent?.show !== 'chosen'}),
    defineField({name: 'count', title: 'How many', type: 'number', initialValue: 3, hidden: ({parent}) => parent?.show === 'chosen', validation: (rule) => rule.min(1).max(20).integer()}),
    choice('layout', 'Layout', [{value: 'grid', title: 'Cards'}, {value: 'lead', title: 'First one large'}, {value: 'list', title: 'List'}]),
  ],
  preview: {select: {title: 'heading', layout: 'layout'}, prepare: ({title}) => ({title: title || 'Posts', subtitle: 'Posts'})},
})

const lakes = defineType({
  name: 'lakes', title: 'Lakes', type: 'object', icon: DropIcon,
  fields: [
    defineField({name: 'heading', type: 'string'}),
    defineField({name: 'text', type: 'text', rows: 2}),
    defineField({name: 'count', title: 'How many', type: 'number', description: 'The deepest come first. Leave it empty for all.', validation: (rule) => rule.min(1).integer()}),
  ],
  preview: {select: {title: 'heading'}, prepare: ({title}) => ({title: title || 'Lakes', subtitle: 'Lakes'})},
})

const textImage = defineType({
  name: 'textImage', title: 'Text and picture', type: 'object', icon: SplitVerticalIcon,
  fields: [
    defineField({name: 'heading', type: 'string'}),
    defineField({name: 'body', type: 'array', of: [defineArrayMember({type: 'block', styles: STYLES})]}),
    picture('image'),
    choice('side', 'Picture', [{value: 'right', title: 'At the right'}, {value: 'left', title: 'At the left'}]),
  ],
  preview: {select: {title: 'heading', media: 'image'}, prepare: ({title, media}) => ({title: title || 'Text and picture', media, subtitle: 'Text and picture'})},
})

const galleryType = defineType({
  name: 'gallery', title: 'Gallery', type: 'object', icon: ImagesIcon,
  fields: [defineField({name: 'heading', type: 'string'}), gallery()],
  preview: {select: {title: 'heading', media: 'images.0'}, prepare: ({title, media}) => ({title: title || 'Gallery', media, subtitle: 'Gallery'})},
})

const quote = defineType({
  name: 'quote', title: 'Quote', type: 'object', icon: BlockquoteIcon,
  fields: [
    defineField({name: 'text', type: 'text', rows: 3, validation: (rule) => rule.required()}),
    defineField({name: 'source', type: 'string'}),
  ],
  preview: {select: {title: 'text', subtitle: 'source'}},
})

export const sections = [hero, stories, lakes, textImage, galleryType, quote]
