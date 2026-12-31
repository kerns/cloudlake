// How each section of a page looks. The names are those of the Studio's
// schema/sections.ts; one that is not here shows nothing.
import {stegaClean} from '@sanity/client/stega'
import {address, date, escape, facts, noteUrl, picture, rich} from './parts.js'

/** What the start page asks of each section, beyond what is in it. */
export const NOTE = `_id, title, summary, publishedAt, mainImage, "slug": slug.current, "author": author->name, "lake": lake->name`
const LAKE = `_id, name, summary, depth, area, photo, chart, "slug": slug.current`
export const SECTIONS = `sections[]{
  ...,
  _type == "stories" => {"notes": select(
    show == "chosen" => chosen[]->{${NOTE}},
    show == "category" => *[_type == "post" && defined(slug.current) && ^.category._ref in categories[]._ref] | order(publishedAt desc)[0...20]{${NOTE}},
    *[_type == "post" && defined(slug.current)] | order(publishedAt desc)[0...20]{${NOTE}}
  )},
  _type == "lakes" => {"lakes": *[_type == "lake" && defined(slug.current)] | order(depth desc)[0...50]{${LAKE}}}
}`

const heading = (text) => (text ? `<h2>${escape(text)}</h2>` : '')

/** Every page needs one `h1`: the first section that opens it has it. */
function hero({heading: title, text, image, linkText, linkPath, layout}, {images, first}) {
  const h = first ? 'h1' : 'h2'
  const across = stegaClean(layout) !== 'split'
  const words = `<div class="words"><${h}>${escape(title)}</${h}>${text ? `<p class="standfirst">${escape(text)}</p>` : ''}${linkText && address(linkPath) ? `<a class="button main" href="${address(linkPath)}">${escape(linkText)}</a>` : ''}</div>`
  const shown = picture(images, image, {ratio: across ? 2.2 : 1.35, sizes: across ? '100vw' : '(max-width: 48rem) 100vw, 40rem', eager: first})
  return `<section class="hero ${across ? 'cover' : 'split'}${shown ? '' : ' bare'}">${shown}${words}</section>`
}

/** `h`: the heading of each, one below that of the section, or `h2` where the section has none. `large`: this one is as wide as half the page. */
const card = (note, images, h, large) => `<li class="card">
  ${picture(images, {...note.mainImage, alt: ''}, {ratio: 1.5, sizes: large ? '(max-width: 60rem) 100vw, 40rem' : '(max-width: 40rem) 100vw, 24rem'})}
  <${h}><a href="${noteUrl(note)}">${escape(note.title)}</a></${h}>
  ${note.summary ? `<p>${escape(note.summary)}</p>` : ''}
  <p class="by">${[note.lake && escape(note.lake), date(note.publishedAt)].filter(Boolean).join('<span aria-hidden="true"> · </span>')}</p>
</li>`

const line = (note, images, h) => `<li class="line">
  ${date(note.publishedAt)}
  <div><${h}><a href="${noteUrl(note)}">${escape(note.title)}</a></${h}>${note.summary ? `<p>${escape(note.summary)}</p>` : ''}</div>
  ${picture(images, {...note.mainImage, alt: ''}, {ratio: 1.5, sizes: '9rem'})}
</li>`

export function stories({heading: title, notes, count, show, layout}, {images}) {
  const list = (notes ?? []).filter((note) => note?.slug).slice(0, stegaClean(show) === 'chosen' ? 50 : count || 3)
  if (!list.length) return ''
  const look = stegaClean(layout) || 'grid'
  return `<section class="stories">${heading(title)}<ol class="${look === 'list' ? 'lines' : look === 'lead' ? 'cards lead' : 'cards'}">${list.map((note, n) => (look === 'list' ? line : card)(note, images, title ? 'h3' : 'h2', look === 'lead' && n === 0)).join('')}</ol></section>`
}

export const lakes = ({heading: title, text, lakes: all, count}, {images}) => (all?.length ? `<section class="lakes">
  ${title || text ? `<header>${heading(title)}${text ? `<p>${escape(text)}</p>` : ''}</header>` : ''}
  <ul class="cards">${all.slice(0, count || 50).map((lake) => `<li class="card lake${lake.chart?.asset ? ' charted' : ''}">
    ${lake.chart?.asset ? picture(images, {...lake.chart, alt: ''}, {sizes: '(max-width: 40rem) 100vw, 24rem'}) : picture(images, {...lake.photo, alt: ''}, {ratio: 1.43, sizes: '(max-width: 40rem) 100vw, 24rem'})}
    <${title ? 'h3' : 'h2'}><a href="/lakes/${escape(lake.slug)}">${escape(lake.name)}</a></${title ? 'h3' : 'h2'}>
    ${facts([['Depth', lake.depth, 'm'], ['Area', lake.area, 'ha']])}
  </li>`).join('')}</ul></section>` : '')

const textImage = ({heading: title, body, image, side}, {images}) => (title || body?.length || image?.asset ? `<section class="beside${stegaClean(side) === 'left' ? ' left' : ''}${image?.asset ? '' : ' alone'}">
  ${title || body?.length ? `<div class="text">${heading(title)}${rich(body, images)}</div>` : ''}
  ${image?.asset ? `<figure>${picture(images, image, {ratio: 1.25, sizes: '(max-width: 48rem) 100vw, 36rem'})}${image.caption ? `<figcaption>${escape(image.caption)}</figcaption>` : ''}</figure>` : ''}
</section>` : '')

const WIDTHS = ['60rem', '36rem', '24rem', '36rem']
export const gallery = ({heading: title, images: all}, {images}) => (all?.length ? `<section class="gallery">${heading(title)}<div class="of${Math.min(all.length, 4)}">${all.map((one) => `<figure>
  ${picture(images, one, {ratio: 1.5, sizes: `(max-width: 48rem) 100vw, ${WIDTHS[Math.min(all.length, 4) - 1]}`})}${one.caption ? `<figcaption>${escape(one.caption)}</figcaption>` : ''}
</figure>`).join('')}</div></section>` : '')

const quote = ({text, source}) => `<section class="quote"><blockquote><p>${escape(text)}</p></blockquote>${source ? `<p class="by">${escape(source)}</p>` : ''}</section>`

const LOOKS = {hero, stories, lakes, textImage, gallery, quote}
export const draw = (sections, images) => (sections ?? []).map((one, n) => LOOKS[one._type]?.(one, {images, first: n === 0}) ?? '').join('\n')
