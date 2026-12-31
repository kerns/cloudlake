// The one place where the visitor's browser asks the content server itself.
// The browser only shows the answer when the server lists this website under
// CORS origins; the dashboard has that list.
const form = document.querySelector('form[role=search]')
const found = document.getElementById('found')
const {api, dataset} = form.dataset
const QUERY = `*[_type in ["post", "lake"] && defined(slug.current) && (title match $words || name match $words || summary match $words || pt::text(body) match $words || pt::text(description) match $words)] | order(_type desc, publishedAt desc)[0...20]{_id, _type, "title": coalesce(title, name), summary, "slug": slug.current}`
const make = (tag, props = {}, ...inside) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...inside)
  return node
}

let round = 0
async function look() {
  const now = ++round
  const words = form.q.value.trim()
  history.replaceState(null, '', words ? `/search?q=${encodeURIComponent(words)}` : '/search')
  if (!words) return found.replaceChildren()
  const query = new URLSearchParams({query: QUERY, $words: JSON.stringify(words.split(/\s+/).map((word) => `${word}*`)), perspective: 'published'})
  let answer
  try {
    answer = await fetch(`${api}/v2025-02-19/data/query/${dataset}?${query}`)
  } catch {
    // The browser does not say why: the server is away, or this website is not on the list.
    if (now !== round) return
    const add = make('a', {className: 'button', href: `${api}/admin#/cors?add=${encodeURIComponent(location.origin)}`, target: '_blank', rel: 'noopener'}, 'Open CORS origins')
    return found.replaceChildren(make('p', {}, `The browser could not read an answer from ${new URL(api).host}. Search works when that server is up and ${location.origin} is one of its CORS origins.`), add)
  }
  const json = await answer.json().catch(() => ({}))
  if (now !== round) return
  if (!answer.ok) return found.replaceChildren(make('p', {}, 'The search did not work. Try again in a moment.'))
  const list = json.result
  if (!list.length) return found.replaceChildren(make('p', {}, `Nothing found for “${words}”.`))
  found.replaceChildren(make('ul', {}, ...list.map((one) => make('li', {},
    make('h2', {}, make('a', {href: `/${one._type === 'post' ? 'notes' : 'lakes'}/${encodeURIComponent(one.slug)}`}, one.title)),
    ...(one.summary ? [make('p', {}, one.summary)] : []),
  ))))
}

let timer
form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 200) })
form.addEventListener('submit', (event) => { event.preventDefault(); clearTimeout(timer); void look() })
if (form.q.value) void look()
else form.q.focus()
