import {defineArrayMember, defineField} from 'sanity'

/** Every picture says what is on it, for people who cannot see it. */
export const picture = (name: string, title?: string, more: {description?: string; group?: string} = {}) =>
  defineField({
    name, title, type: 'image', options: {hotspot: true}, ...more,
    fields: [
      defineField({name: 'alt', title: 'Alternative text', type: 'string', description: 'What is on the picture, for people who cannot see it.'}),
      defineField({name: 'caption', type: 'string'}),
    ],
  })

/** The title of the page is its only first heading. */
export const STYLES = [{title: 'Normal', value: 'normal'}, {title: 'Heading', value: 'h2'}, {title: 'Small heading', value: 'h3'}, {title: 'Quote', value: 'blockquote'}]

const pictures = {
  type: 'image' as const, options: {hotspot: true},
  fields: [
    defineField({name: 'alt', title: 'Alternative text', type: 'string'}),
    defineField({name: 'caption', type: 'string'}),
  ],
}

export const gallery = (more: object = {}) => defineField({
  name: 'images', title: 'Pictures', type: 'array', options: {layout: 'grid'}, of: [defineArrayMember(pictures)], ...more,
})

/** The text of a story: paragraphs, and pictures between them. */
export const text = (name = 'body', more: object = {}) => defineField({
  name, type: 'array', of: [
    defineArrayMember({type: 'block', styles: STYLES}),
    defineArrayMember({
      ...pictures,
      fields: [...pictures.fields, defineField({name: 'wide', title: 'Wider than the text', type: 'boolean', initialValue: false})],
    }),
    defineArrayMember({type: 'gallery'}),
  ], ...more,
})

/** Where a link may lead. The website shows no other. */
export const isAddress = (path?: string) => !path || /^(\/(?![/\\])|https:\/\/|mailto:)/i.test(path) || 'Start with / for a page of this website, or with https:// or mailto:'

/** For choices that are only a few words. */
export const choice = (name: string, title: string, list: {value: string; title: string}[], more: object = {}) =>
  defineField({name, title, type: 'string', options: {list, layout: 'radio', direction: 'horizontal'}, initialValue: list[0]!.value, ...more})
