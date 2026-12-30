// Deterministic, realistic documents: posts with Portable Text bodies,
// authors, categories and pages.
const WORDS = `the of and to in for with on at from harbour island ferry winter light window kitchen letter garden stone river north
morning market bridge coffee paper engine signal thread copper lantern quiet storm harvest orchard railway station village
bakery library teacher sailor painter notebook compass weather gravel birch heron tide anchor canvas timber chapel meadow
across between under after before during while where when should could would might always never often almost nearly`.split(/\s+/)

export function random(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

const pad = (n) => String(n).padStart(6, '0')

export function* documents(count, seed = 1) {
  const next = random(seed)
  const int = (n) => Math.floor(next() * n)
  const words = (n) => Array.from({length: n}, () => WORDS[int(WORDS.length)]).join(' ')
  const title = (n) => { const w = words(n); return w[0].toUpperCase() + w.slice(1) }
  const key = () => int(2 ** 31).toString(16).padStart(12, '0')
  const authors = Math.max(1, Math.round(count * 0.1))
  const categories = Math.max(1, Math.round(count * 0.02))
  const pages = Math.round(count * 0.08)
  const posts = count - authors - categories - pages
  const paragraph = (n, style = 'normal') => ({
    _type: 'block', _key: key(), style, markDefs: [],
    children: [
      {_type: 'span', _key: key(), marks: [], text: words(n)},
      {_type: 'span', _key: key(), marks: ['strong'], text: ` ${words(4)} `},
      {_type: 'span', _key: key(), marks: [], text: words(n)},
    ],
  })
  const body = (paragraphs) => Array.from({length: paragraphs}, (_, i) => paragraph(i % 4 === 0 ? 5 : 22, i % 4 === 0 ? 'h2' : 'normal'))
  for (let i = 0; i < authors; i++)
    yield {_id: `author-${pad(i)}`, _type: 'author', name: title(2), slug: {_type: 'slug', current: `author-${i}`}, bio: body(11)}
  for (let i = 0; i < categories; i++)
    yield {_id: `category-${pad(i)}`, _type: 'category', title: title(2), slug: {_type: 'slug', current: `category-${i}`}, description: words(700)}
  for (let i = 0; i < posts; i++)
    yield {
      _id: `post-${pad(i)}`, _type: 'post', title: title(6), slug: {_type: 'slug', current: `post-${i}`},
      publishedAt: new Date(Date.UTC(2020, 0, 1) + int(6 * 365 * 86400) * 1000).toISOString(),
      featured: next() < 0.1, readingMinutes: 1 + int(15), rating: Math.round(next() * 500) / 100,
      author: {_type: 'reference', _ref: `author-${pad(int(authors))}`},
      categories: Array.from({length: 1 + int(3)}, () => ({_type: 'reference', _key: key(), _ref: `category-${pad(int(categories))}`})),
      seo: {_type: 'seo', title: title(5), description: words(20)}, body: body(10),
    }
  for (let i = 0; i < pages; i++)
    yield {_id: `page-${pad(i)}`, _type: 'page', title: title(4), slug: {_type: 'slug', current: `page-${i}`}, body: body(11)}
}
