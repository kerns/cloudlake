// What both measurements ask, of the documents tests/support/generate.mjs makes.
const id = 'post-004217'
export const cases = [
  ['Fetch by id', '*[_id == $id][0]', {id}],
  ['Filter by type, sort, slice', '*[_type == "post"] | order(publishedAt desc)[0...20]{_id, title, publishedAt}'],
  ['The same, last page', '*[_type == "post"] | order(publishedAt desc)[7000...7020]{_id, title, publishedAt}'],
  ['Studio list (by _updatedAt)', '*[_type == "post"] | order(_updatedAt desc)[0...2000]{_id, _type}'],
  ['Filter by slug', '*[_type == "post" && slug.current == $slug][0]', {slug: 'post-4217'}],
  ['Follow references (20 posts)', '*[_type == "post"] | order(publishedAt desc)[0...20]{title, author->{name}, categories[]->{title}}'],
  ['Join (posts of 50 authors)', '*[_type == "author"][0...50]{name, "posts": *[_type == "post" && references(^._id)] | order(publishedAt desc)[0...5]{title}}'],
  ['Text search', '*[_type == "post" && title match "harbour*"][0...20]{_id, title}'],
  ['Text search, whole body, scored', '*[_type == "post"] | score(title match $q, boost(pt::text(body) match $q, 0.5)) | order(_score desc)[0...20]{_id, title, _score}', {q: 'harbour'}],
  ['Count', 'count(*[_type == "post"])'],
  ['Every post, two fields, sorted', '*[_type == "post"] | order(publishedAt desc){title, slug}'],
]
