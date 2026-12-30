// A made-up dataset with everything an export has to carry: references both
// ways, drafts, pictures with crop and hotspot, files, odd text and numbers.
import {png} from './png.mjs'

const WORDS = 'lake bed stone reed heron ice wind shore boat rope lamp mast tide cloud rain oak moss path'.split(' ')
export function random(seed) {
  let state = seed
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647
  return {next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)]}
}

export function generate({posts = 120, seed = 7} = {}) {
  const r = random(seed)
  const sentence = (n) => Array.from({length: n}, () => r.pick(WORDS)).join(' ')
  const at = (n) => new Date(Date.UTC(2024, 0, 1) + n * 3_600_000).toISOString().replace('.000Z', 'Z')
  const pictures = Array.from({length: 6}, (_, n) => ({
    kind: 'images', filename: `picture ${n}.png`, bytes: png(60 + n, 40, (x, y) => [x * 4, y * 6, n * 40]),
    meta: {altText: `Picture ${n}: ${sentence(3)}`, label: `label-${n}`},
  }))
  const files = Array.from({length: 3}, (_, n) => ({
    kind: 'files', filename: `Fil æøå ${n}.txt`, bytes: new TextEncoder().encode(`${n} ${sentence(40)}`), meta: {title: `File ${n}`},
  }))
  // `ids` are the asset documents, in the order of [...pictures, ...files].
  const documents = (ids) => {
    const authors = Array.from({length: 10}, (_, n) => ({
      _id: `author-${n}`, _type: 'author', _createdAt: at(n), _updatedAt: at(n + 1), name: `Author ${n}`,
      // In a circle: whoever is written first refers to someone not there yet.
      mentor: {_type: 'reference', _ref: `author-${(n + 1) % 10}`},
      portrait: {_type: 'image', asset: {_type: 'reference', _ref: ids[n % 6]}, hotspot: {_type: 'sanity.imageHotspot', x: 0.25, y: 0.75, width: 0.5, height: 0.5}},
    }))
    const all = Array.from({length: posts}, (_, n) => {
      const post = {
        _id: `post-${n}`, _type: 'post', _createdAt: at(n), _updatedAt: at(n * 2 + 5), title: `${sentence(4)} – “æøå” 🦆 ${n}`,
        slug: {_type: 'slug', current: `post-${n}`}, rating: r.pick([0, -1.5, 1e21, 0.1, 12345678901234, 1e-7]), featured: r.next() > 0.5,
        nothing: null, empty: {}, none: [], tags: Array.from({length: r.int(4)}, () => r.pick(WORDS)),
        author: {_type: 'reference', _ref: `author-${r.int(10)}`},
        related: Array.from({length: r.int(3)}, (_, k) => ({_key: `r${k}`, _type: 'reference', _ref: `post-${r.int(posts)}`, _weak: true})),
        body: Array.from({length: 1 + r.int(3)}, (_, k) => ({
          _key: `b${k}`, _type: 'block', style: 'normal', markDefs: [{_key: 'm', _type: 'link', href: 'https://example.com/?a=1&b=2'}],
          children: [{_key: 's', _type: 'span', marks: ['m', 'strong'], text: `${sentence(12)}\n\t"quoted" \\   end`}],
        })),
      }
      if (n % 3 === 0) {
        post.mainImage = {
          _type: 'image', alt: sentence(3), asset: {_type: 'reference', _ref: ids[n % 6]},
          crop: {_type: 'sanity.imageCrop', top: 0.1, bottom: 0.1, left: 0, right: 0.2},
        }
      }
      if (n % 10 === 0) post.gallery = [0, 1].map((k) => ({_key: `g${k}`, _type: 'image', asset: {_type: 'reference', _ref: ids[(n + k) % 5]}}))
      if (n % 7 === 0) post.attachment = {_type: 'file', asset: {_type: 'reference', _ref: ids[6 + (n % 2)]}}
      return post
    })
    const drafts = all.filter((_, n) => n % 9 === 0).map((post) => ({...post, _id: `drafts.${post._id}`, title: `${post.title} (draft)`}))
    return [...authors, ...all, ...drafts, {_id: 'site.settings', _type: 'settings', _createdAt: at(1), _updatedAt: at(1), 'odd-key æ': 'ok'}]
  }
  return {assets: [...pictures, ...files], documents}
}
