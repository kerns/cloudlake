import {createClient} from '@sanity/client'

// CORS errors appear before Studio mounts a layout. Listen only for activation
// of the known project links, including middle-click, never for arbitrary URLs.
const bound = new Map()
function projectLinks(origin, projectId) {
  if (typeof document === 'undefined' || bound.has(origin)) return
  const lead = (event) => {
    const link = event.target instanceof Element && event.target.closest('a[href]')
    if (!link || !['https://sanity.io', 'https://www.sanity.io'].includes(link.origin)) return
    const match = /^\/manage\/project\/([^/]+)(?:\/(members|datasets|api))?\/?$/.exec(link.pathname)
    if (!match || match[1] !== projectId) return
    const params = new URLSearchParams(link.search)
    let page = {members: 'people', datasets: 'datasets', api: 'cors'}[match[2]] ?? ''
    if (page === 'cors' && params.get('cors') === 'add') {
      // Only prefill the current origin. An administrator still has to approve it.
      if (params.get('origin') !== location.origin) return
      page += '?' + new URLSearchParams({add: location.origin, credentials: '1'})
    }
    link.href = origin + '/admin#/' + page
  }
  for (const type of ['click', 'auxclick']) document.addEventListener(type, lead, true)
  bound.set(origin, lead)
}

/** Spread after the existing projectId in defineConfig. */
export function cloudlake({url, links = true, tasks = false}) {
  if (!url) return {}
  const target = new URL(url)
  const {origin, hostname} = target
  const [projectId, ...rest] = hostname.split('.')
  if (target.protocol !== 'https:' || !rest.length || target.href !== origin + '/') {
    throw new Error('Use the HTTPS origin of your Cloudlake, e.g. https://cms.example.com')
  }
  if (links) projectLinks(origin, projectId)
  target.hostname = rest.join('.')
  return {
    projectId,
    apiHost: target.origin,
    unstable_clientFactory: (options) => createClient({...options, apiHost: origin, useProjectHostname: false, useCdn: false}),
    // cloudlakeTasks() says whether they work in the version of Studio that is being built.
    tasks: {enabled: tasks && typeof __CLOUDLAKE_TASKS__ !== 'undefined' && __CLOUDLAKE_TASKS__},
  }
}
