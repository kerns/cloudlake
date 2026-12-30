// A website of three pages, made on request from published content. Visitors
// see what everyone may see; somebody who comes from the Studio sees drafts.
import {toHTML} from '@portabletext/to-html'
import {createClient} from '@sanity/client'
import {stegaClean} from '@sanity/client/stega'
import {createImageUrlBuilder} from '@sanity/image-url'
import {disable, enable, previewOf} from './preview.js'

const LIST = `*[_type == "post" && defined(slug.current)] | order(publishedAt desc)[0...20]{
  _id, title, summary, publishedAt, mainImage, "slug": slug.current, "author": author->name
}`
const NOTE = `*[_type == "post" && slug.current == $slug][0]{
  title, summary, publishedAt, mainImage, body, "author": author->{name, bio},
  "older": *[_type == "post" && defined(slug.current) && publishedAt < ^.publishedAt] | order(publishedAt desc)[0]{title, "slug": slug.current}
}`

const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const date = (text) => new Date(text).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'})

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url)
    const visitor = createClient({
      projectId: env.PROJECT_ID, dataset: env.DATASET, apiVersion: '2025-02-19', useCdn: false,
      // The server's whole address, so the project ID is not put in front of it.
      apiHost: env.API_URL, useProjectHostname: false,
    })
    if (pathname === '/preview/enable') return enable(request, env, visitor)
    if (pathname === '/preview/disable') return disable()
    const preview = await previewOf(request, env)
    if (pathname === '/live') return live(request, env, preview)

    const client = preview
      ? visitor.withConfig({token: env.API_READ_TOKEN, perspective: preview.perspective, stega: {enabled: true, studioUrl: preview.studio}})
      : visitor
    const images = createImageUrlBuilder({projectId: env.PROJECT_ID, dataset: env.DATASET, baseUrl: env.API_URL})
    const page = pageFor(preview)
    const slug = slugOf(pathname)
    // An open page asks again after a change, and must not get the answer from before it.
    const seen = request.headers.get('x-live-event')
    const ask = (query, params = {}) => client.fetch(query, params, /^\d+$/.test(seen ?? '') ? {lastLiveEventId: seen} : {})
    try {
      if (pathname === '/') return page('Soundings', home(await ask(LIST), images))
      const note = slug && (await ask(NOTE, {slug}))
      if (note) return page(`${note.title} | Soundings`, article(note, images), note.summary)
      return page('Not here | Soundings', missing(), undefined, 404)
    } catch (error) {
      console.error(error)
      return page('Soundings', '<section class="plain"><h1>The notes are out of reach</h1><p>The content server did not answer. Try again in a moment.</p></section>', undefined, 502)
    }
  },
}

/** The server's news that content changed, passed on, so that browsers only talk to this site. */
async function live(request, env, preview) {
  const last = request.headers.get('last-event-id')
  const answer = await fetch(`${env.API_URL}/v2025-02-19/data/live/events/${env.DATASET}${preview ? '?includeDrafts=true' : ''}`, {
    signal: request.signal,
    headers: {
      'x-sanity-project-id': env.PROJECT_ID, ...(last && {'last-event-id': last}),
      ...(preview && {authorization: `Bearer ${env.API_READ_TOKEN}`}),
    },
  })
  return new Response(answer.body, {
    status: answer.status,
    headers: {'content-type': answer.headers.get('content-type') ?? 'text/plain', 'cache-control': 'no-cache, no-transform'},
  })
}

function slugOf(pathname) {
  try {
    return decodeURIComponent(/^\/notes\/([^/]+)$/.exec(pathname)?.[1] ?? '')
  } catch {
    return '' // An address that is not one, such as /notes/%
  }
}

const day = (text) => (text ? `<time datetime="${escape(text)}">${date(text)}</time>` : '')

/** A picture in several widths. The crop and hotspot set in the Studio decide what stays. */
function picture(images, image, {ratio, sizes, eager = false}) {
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

function home([latest, ...earlier], images) {
  if (!latest) return '<section class="plain"><h1>No notes yet</h1><p>Publish a post in the Studio, and it shows here within ten seconds.</p></section>'
  return `<section class="latest">
  <div class="words">
    <h1><a href="/notes/${escape(latest.slug)}">${escape(latest.title)}</a></h1>
    <p class="standfirst">${escape(latest.summary)}</p>
    <p class="by">${byline(latest)}</p>
    <a class="button main" href="/notes/${escape(latest.slug)}">Read the note</a>
  </div>
  <a class="chart" href="/notes/${escape(latest.slug)}" tabindex="-1" aria-hidden="true">${picture(images, {...latest.mainImage, alt: ''}, {sizes: '(max-width: 48rem) 100vw, 40rem', eager: true})}</a>
</section>
${earlier.length ? `<section class="earlier"><h2>Earlier notes</h2><ol>${earlier.map((note) => `<li class="card">
  ${picture(images, {...note.mainImage, alt: ''}, {ratio: 1.5, sizes: '(max-width: 40rem) 100vw, 21rem'})}
  <h3><a href="/notes/${escape(note.slug)}">${escape(note.title)}</a></h3>
  <p>${escape(note.summary)}</p>
  ${day(note.publishedAt)}
</li>`).join('')}</ol></section>` : ''}`
}

const byline = ({author, publishedAt}) => {
  const name = author?.name ?? author
  return `${name ? `${escape(name)}, ` : ''}${day(publishedAt)}`
}

function article(note, images) {
  const body = toHTML(note.body ?? [], {
    components: {types: {image: ({value}) => `<figure>${picture(images, value, {sizes: '(max-width: 48rem) 100vw, 42rem'})}</figure>`}},
  })
  return `<article>
  <header><h1>${escape(note.title)}</h1><p class="standfirst">${escape(note.summary)}</p><p class="by">${byline(note)}</p></header>
  ${note.mainImage?.asset ? `<figure class="wide">${picture(images, note.mainImage, {sizes: '(max-width: 60rem) 100vw, 56rem', eager: true})}${note.mainImage.alt ? `<figcaption aria-hidden="true">${escape(note.mainImage.alt)}</figcaption>` : ''}</figure>` : ''}
  <div class="text">${body}${note.author?.bio ? `<p class="writer">${escape(note.author.bio)}</p>` : ''}</div>
</article>
<nav class="onward" aria-label="More notes"><div>${note.older ? `<span>Earlier</span> <a href="/notes/${escape(note.older.slug)}">${escape(note.older.title)}</a>` : '<a href="/">All notes</a>'}</div></nav>`
}

const missing = () => '<section class="plain"><h1>No bottom here</h1><p>There is no note at this address.</p><a class="button main" href="/">See all notes</a></section>'

const pageFor = (preview) => (title, body, description = 'Field notes and depth charts from small lakes', status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(stegaClean(title))}</title><meta name="description" content="${escape(stegaClean(description))}"><link rel="icon" href="data:,">
<link rel="license" href="/cloudlake-notices.txt"><link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/site.css">
${preview ? '<link rel="stylesheet" href="/preview.css">\n' : ''}<script type="module" src="/${preview ? 'preview' : 'live'}.js"></script></head>
<body><header class="mast"><div><a href="/">Soundings</a><p>Field notes and depth charts from small lakes</p></div></header>
<main>${body}</main>
<footer><div><p>Soundings is a sample website. Its lakes and writers are made up. The content comes from Cloudlake and is edited in Sanity Studio.</p></div></footer>
${preview ? '<aside class="draft" aria-label="Preview" hidden><p>You are seeing drafts.</p><a class="button" href="/preview/disable">Show the published site</a></aside>' : ''}</body></html>`,
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff',
        // Browsers ask again each time, so a published change shows at once.
        'cache-control': preview ? 'private, no-store' : 'public, max-age=0, must-revalidate', vary: 'Cookie',
        // Drafts may be shown in the frame of the Studio they were opened from, and in no other.
        ...(preview && {'content-security-policy': `frame-ancestors 'self' ${preview.studio}`}),
      },
    },
  )
