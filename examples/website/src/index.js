// A website made on request from published content. Visitors see what everyone
// may see; somebody who comes from the Studio sees drafts. Pages are made of
// sections (sections.js); notes and lakes have a look of their own, here.
import {createClient} from '@sanity/client'
import {stegaClean} from '@sanity/client/stega'
import {createImageUrlBuilder} from '@sanity/image-url'
import {address, date, escape, facts, noteUrl, picture, rich} from './parts.js'
import {disable, enable, previewOf} from './preview.js'
import {NOTE, SECTIONS, draw, lakes, stories} from './sections.js'

const SITE = `"site": *[_id == "settings"][0]{title, tagline, menu, footer}`
const PAGE = `{${SITE}, "page": *[_type == "page" && slug.current == $slug][0]{title, summary, ${SECTIONS}}}`
const NOTES = `{${SITE}, "notes": *[_type == "post" && defined(slug.current)] | order(publishedAt desc)[0...100]{${NOTE}}}`
const ONE_NOTE = `{${SITE}, "note": *[_type == "post" && slug.current == $slug][0]{
  title, summary, publishedAt, mainImage, body, layout, "author": author->{name, bio}, "lake": lake->{name, "slug": slug.current},
  "older": *[_type == "post" && defined(slug.current) && publishedAt < ^.publishedAt] | order(publishedAt desc)[0]{title, "slug": slug.current}
}}`
const LAKES = `{${SITE}, "lakes": *[_type == "lake" && defined(slug.current)] | order(depth desc)[0...100]{name, summary, depth, area, photo, chart, "slug": slug.current}}`
const ONE_LAKE = `{${SITE}, "lake": *[_type == "lake" && slug.current == $slug][0]{
  name, summary, depth, area, elevation, surveyed, photo, chart, description,
  "notes": *[_type == "post" && defined(slug.current) && lake._ref == ^._id] | order(publishedAt desc)[0...20]{${NOTE}}
}}`

export default {
  async fetch(request, env) {
    const {pathname, search: asked, searchParams, hostname, protocol, href} = new URL(request.url)
    // Only Cloudflare sets this header, so not on your own computer.
    if (protocol === 'http:' && request.headers.get('x-forwarded-proto') === 'http') return new Response(null, {status: 308, headers: {location: href.replace('http:', 'https:')}})
    // Each page has one address, without a slash at the end.
    if (/[^/]\/+$/.test(pathname)) return new Response(null, {status: 308, headers: {location: pathname.replace(/^\/+/, '/').replace(/\/+$/, '') + asked}})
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
    // An open page asks again after a change, and must not get the answer from before it.
    const seen = request.headers.get('x-live-event')
    const ask = (query, params = {}) => client.fetch(query, params, /^\d+$/.test(seen ?? '') ? {lastLiveEventId: seen} : {})
    const show = pageFor(preview, pathname)
    try {
      const [, folder, slug] = /^\/(notes|lakes)\/([^/]+)$/.exec(pathname) ?? []
      if (folder === 'notes') {
        const {site, note} = await ask(ONE_NOTE, {slug: plain(slug)})
        return note ? show(site, note.title, article(note, images), {description: note.summary}) : missing(show, site)
      }
      if (folder === 'lakes') {
        const {site, lake} = await ask(ONE_LAKE, {slug: plain(slug)})
        return lake ? show(site, lake.name, lakePage(lake, images), {description: lake.summary}) : missing(show, site)
      }
      if (pathname === '/notes') {
        const {site, notes} = await ask(NOTES)
        return show(site, 'Notes', `<section class="head"><h1>Notes</h1></section>${notes.length ? stories({notes, count: 100, layout: 'list'}, {images}) : NONE()}`)
      }
      if (pathname === '/lakes') {
        const {site, lakes: all} = await ask(LAKES)
        return show(site, 'Lakes', `<section class="head"><h1>Lakes</h1></section>${lakes({lakes: all}, {images}) || NONE('No lakes yet', 'a lake')}`)
      }
      if (pathname === '/search') {
        const {site} = await ask(`{${SITE}}`)
        return show(site, 'Search', search(env, searchParams.get('q') ?? ''))
      }
      const at = pathname === '/' ? 'home' : plain(/^\/([^/]+)$/.exec(pathname)?.[1])
      const {site, page} = await ask(PAGE, {slug: at})
      if (page && !(at === 'home' && pathname !== '/')) {
        const body = draw(page.sections, images)
        // Without an opening, the title is the headline.
        return show(site, at === 'home' ? undefined : page.title, (body.includes('<h1') ? '' : `<section class="head"><h1>${escape(page.title)}</h1></section>`) + body, {description: page.summary})
      }
      if (pathname !== '/') return missing(show, site)
      // No start page yet: the notes are one.
      const {notes} = await ask(NOTES)
      return show(site, undefined, notes.length ? `<section class="head"><h1>${escape(site?.title ?? 'Notes')}</h1></section>${stories({notes, count: 20, layout: 'lead'}, {images})}` : NONE('No notes yet', 'a post', 'h1'))
    } catch (error) {
      // What the content server says is enough to find a mistake in a query. Other mistakes are in this code.
      console.error(error.statusCode ? error.message : error)
      const here = hostname === 'localhost' || hostname === '127.0.0.1'
      return show(undefined, undefined, `<section class="plain"><h1>This page could not be made</h1>${here ? `<pre>${escape(error.message)}</pre>` : '<p>Try again in a moment.</p>'}</section>`, {status: 502})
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

function plain(slug = '') {
  try {
    return decodeURIComponent(slug)
  } catch {
    return '' // An address that is not one, such as /notes/%
  }
}

const byline = ({author, publishedAt, lake}) => [author?.name && escape(author.name), lake?.slug && `<a href="/lakes/${escape(lake.slug)}">${escape(lake.name)}</a>`, date(publishedAt)].filter(Boolean).join('<span aria-hidden="true"> · </span>')

function article(note, images) {
  const cover = stegaClean(note.layout) === 'cover'
  const {mainImage} = note
  const caption = mainImage?.caption
  const main = mainImage?.asset ? `<figure class="${cover ? 'across' : 'wide'}">${picture(images, mainImage, {ratio: cover ? 2.2 : undefined, sizes: cover ? '100vw' : '(max-width: 60rem) 100vw, 56rem', eager: true})}${caption ? `<figcaption>${escape(caption)}</figcaption>` : ''}</figure>` : ''
  const head = `<header><h1>${escape(note.title)}</h1>${note.summary ? `<p class="standfirst">${escape(note.summary)}</p>` : ''}<p class="by">${byline(note)}</p></header>`
  return `<article>${cover ? main + head : head + main}
  <div class="text">${rich(note.body, images)}${note.author?.bio ? `<p class="writer">${escape(note.author.bio)}</p>` : ''}</div>
</article>
<nav class="onward" aria-label="More notes"><div>${note.older ? `<span>Earlier</span> <a href="${noteUrl(note.older)}">${escape(note.older.title)}</a>` : '<a href="/notes">All notes</a>'}</div></nav>`
}

function lakePage(lake, images) {
  const {name, summary, depth, area, elevation, surveyed, photo, chart, description, notes} = lake
  return `<article class="one-lake">
  <header><h1>${escape(name)}</h1>${summary ? `<p class="standfirst">${escape(summary)}</p>` : ''}</header>
  <div class="measured">
    ${chart?.asset ? `<figure>${picture(images, chart, {sizes: '(max-width: 48rem) 100vw, 44rem', eager: true})}</figure>` : ''}
    ${facts([['Greatest depth', depth, 'm'], ['Area', area, 'ha'], ['Above the sea', elevation, 'm'], ['Last measured', surveyed, 'date']])}
  </div>
  ${description?.length ? `<div class="text">${rich(description, images)}</div>` : ''}
  ${photo?.asset ? `<figure class="wide">${picture(images, photo, {sizes: '(max-width: 60rem) 100vw, 56rem'})}${photo.caption ? `<figcaption>${escape(photo.caption)}</figcaption>` : ''}</figure>` : ''}
</article>
${stories({heading: `Notes from ${name}`, notes, count: 20, layout: 'grid'}, {images})}`
}

/** The browser asks the server itself here, see browser/search.js. That needs this site on its list of CORS origins. */
const search = (env, asked) => `<section class="search">
  <h1>Search</h1>
  <form action="/search" role="search" data-api="${escape(env.API_URL)}" data-dataset="${escape(env.DATASET)}"><label for="q">Search in notes and lakes</label><div><input id="q" name="q" type="search" value="${escape(asked)}" autocomplete="off" maxlength="80"><button class="button main">Search</button></div></form>
  <div id="found" role="status"></div>
</section>`

const NONE = (title = 'No notes yet', what = 'a post', h = 'h2') => `<section class="plain"><${h}>${title}</${h}><p>Publish ${what} in the Studio, and it shows here within ten seconds.</p></section>`
const missing = (show, site) => show(site, 'Not here', '<section class="plain"><h1>No bottom here</h1><p>There is no page at this address.</p><a class="button main" href="/">Go to the start page</a></section>', {status: 404})

const GLASS = '<svg aria-hidden="true" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="9" cy="9" r="5.5"/><path d="m13.2 13.2 3.8 3.8"/></svg>'

const pageFor = (preview, pathname) => (site, title, body, {description, status = 200} = {}) => {
  const name = site?.title ?? 'Soundings'
  const menu = (site?.menu ?? []).filter(({label, path}) => label && address(path))
  const here = (path) => (pathname === path || pathname.startsWith(`${path}/`) ? ' aria-current="page"' : '')
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(stegaClean(title ? `${title} | ${name}` : name))}</title><meta name="description" content="${escape(stegaClean(description ?? site?.tagline ?? ''))}"><link rel="icon" href="data:,">
<link rel="license" href="/cloudlake-notices.txt"><link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/site.css">
${preview ? '<link rel="stylesheet" href="/preview.css">\n' : ''}<script type="module" src="/${preview ? 'preview' : 'live'}.js"></script>${pathname === '/search' ? '<script type="module" src="/search.js"></script>' : ''}</head>
<body><header class="mast"><div><a class="name" href="/">${escape(name)}</a><nav aria-label="Main">${menu.map(({label, path}) => `<a href="${address(path)}"${here(stegaClean(path))}>${escape(label)}</a>`).join('')}<a class="glass" href="/search" aria-label="Search"${here('/search')}>${GLASS}</a></nav></div></header>
<main>${body}</main>
<footer><div><p>${escape(site?.footer ?? '')}</p></div></footer>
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
}
