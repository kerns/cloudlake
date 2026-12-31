// What several pages use.
import {toHTML} from '@portabletext/to-html'
import {stegaClean} from '@sanity/client/stega'
import {gallery} from './sections.js'

export const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export const date = (text) => (text ? `<time datetime="${escape(text)}">${new Date(text).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'})}</time>` : '')
/** Where a link from the content leads: a page here, another website, or an email. Anything else, such as `javascript:`, is no link. */
export const address = (path) => (/^(\/(?![/\\])|https:\/\/|mailto:)/i.test(stegaClean(path) ?? '') ? escape(stegaClean(path)) : '')
export const noteUrl = ({slug}) => `/notes/${escape(slug)}`

/** Numbers with their names, and dates. Those nobody filled in are left out. */
export function facts(all) {
  const known = all.filter(([, value]) => value !== undefined && value !== null && value !== '')
  return known.length ? `<dl class="facts">${known.map(([name, value, unit]) => `<div><dt>${name}</dt><dd>${unit === 'date' ? date(value) : escape(typeof value === 'number' ? value.toLocaleString('en-GB') : value)}${unit && unit !== 'date' ? ` ${unit}` : ''}</dd></div>`).join('')}</dl>` : ''
}

/** A picture in several widths. The crop and hotspot set in the Studio decide what stays. */
export function picture(images, image, {ratio, sizes, eager = false}) {
  if (!image?.asset) return ''
  const at = (width) => {
    const url = images.image(image).width(width).auto('format').quality(75)
    return (ratio ? url.height(Math.round(width / ratio)).fit('crop') : url).url()
  }
  const [, w, h] = /-(\d+)x(\d+)-/.exec(image.asset._ref) ?? [undefined, 3, 2]
  const height = Math.round(1200 / (ratio ?? w / h))
  return `<img src="${escape(at(1200))}" srcset="${[480, 800, 1200, 1800].map((width) => `${escape(at(width))} ${width}w`).join(', ')}"
    sizes="${sizes}" width="1200" height="${height}" alt="${escape(image.alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'}>`
}

/** Headings below the title of the page. One without words is not shown. */
const heading = (tag) => ({children}) => (children ? `<${tag}>${children}</${tag}>` : '')

/** The text of a note, with the pictures in it. */
export const rich = (body, images) => toHTML(body ?? [], {
  components: {
    block: {h1: heading('h2'), h2: heading('h2'), h3: heading('h3'), h4: heading('h4'), h5: heading('h5'), h6: heading('h6')},
    types: {
      image: ({value}) => (value.asset ? `<figure${value.wide ? ' class="wide"' : ''}>${picture(images, value, {sizes: '(max-width: 48rem) 100vw, 60rem'})}${value.caption ? `<figcaption>${escape(value.caption)}</figcaption>` : ''}</figure>` : ''),
      gallery: ({value}) => gallery(value, {images}),
    },
  },
})
