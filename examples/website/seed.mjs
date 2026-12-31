// Fills a dataset with the sample content, or puts it back as it was:
//   API_URL=https://… API_TOKEN=<editor token> npm run seed
// It only touches documents whose ID starts with "sample-", and makes the
// site's settings when there are none.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {authors, categories, lakes, notes, pages, settings} from './content/content.mjs'

const file = (...path) => readFileSync(join(import.meta.dirname, 'content', ...path))

/** Where a picture is, from its name in the content. */
const at = (name) => (name.startsWith('../') ? name.slice(3) : `photos/${name}`)

/** `client`: one of @sanity/client that may write. `said` hears what is being done. `keep`: documents that are there stay as they are. */
export async function seed(client, {said = () => {}, keep = false} = {}) {
  let count = 0
  const key = () => `k${count++}`
  const reference = (id) => ({_type: 'reference', _ref: `sample-${id}`})
  const listed = (id) => ({...reference(id), _key: key()})
  const block = (text, style = 'normal') => ({_type: 'block', _key: key(), style, markDefs: [], children: [{_type: 'span', _key: key(), marks: [], text}]})

  // Each picture is sent once, however often it is used.
  const files = [...new Set([...[...JSON.stringify([authors, lakes, notes, pages]).matchAll(/"((?:\.\.\/charts\/)?[\w-]+\.(?:jpg|png))"/g)].map(([, name]) => at(name)), ...lakes.map(({id}) => `charts/${id}.png`)])]
  const assets = {}
  let sent = 0
  await Promise.all(Array.from({length: 4}, async () => {
    for (let path; (path = files.shift());) {
      assets[path] = (await client.assets.upload('image', file(path), {filename: path.split('/').pop()}))._id
      said(`${++sent} pictures`)
    }
  }))
  const image = (path, alt, caption) => ({_type: 'image', asset: {_type: 'reference', _ref: assets[path]}, ...(alt && {alt}), ...(caption && {caption})})
  const photo = ([name, alt, caption], more = {}) => ({...image(at(name), alt, caption), ...more})
  const pictures = (all) => all.map((one) => photo(one, {_key: key()}))
  const text = (parts) => parts.map((part) => (typeof part === 'string' ? block(part)
    : part.h2 ? block(part.h2, 'h2') : part.quote ? block(part.quote, 'blockquote')
      : part.gallery ? {_type: 'gallery', _key: key(), images: pictures(part.gallery)}
        : photo(part.photo, {_key: key(), wide: Boolean(part.wide), ...(part.caption && {caption: part.caption})})))
  const slug = (current) => ({_type: 'slug', current})

  const all = [
    ...authors.map(({id, portrait, ...rest}) => ({_id: `sample-${id}`, _type: 'author', ...rest, portrait: photo(portrait)})),
    ...categories.map(({id, ...rest}) => ({_id: `sample-${id}`, _type: 'category', ...rest})),
    ...lakes.map(({id, photo: seen, chart, description, ...rest}) => ({_id: `sample-${id}`, _type: 'lake', ...rest, slug: slug(id), photo: photo(seen), chart: image(`charts/${id}.png`, chart), description: text(description)})),
    ...notes.map(({id, at: when, author, category, lake, layout = 'standard', image: main, body, ...rest}) => ({
      _id: `sample-${id}`, _type: 'post', ...rest, slug: slug(id), publishedAt: when, author: reference(author), categories: [listed(category)],
      ...(lake && {lake: reference(lake)}), layout, mainImage: photo(main), body: text(body),
    })),
    ...pages.map(({id, slug: path, sections, ...rest}) => ({
      _id: `sample-${id}`, _type: 'page', ...rest, slug: slug(path),
      sections: sections.map(({image: shown, images, body, category, chosen, ...one}) => ({
        _key: key(), ...one, ...(shown && {image: photo(shown)}), ...(images && {images: pictures(images)}), ...(body && {body: text(body)}),
        ...(category && {category: reference(category)}), ...(chosen && {chosen: chosen.map(listed)}),
      })),
    })),
  ]
  const {menu, ...rest} = settings
  const changes = client.transaction()
  for (const one of all) changes[keep ? 'createIfNotExists' : 'createOrReplace'](one)
  changes.createIfNotExists({_id: 'settings', _type: 'settings', ...rest, menu: menu.map(([label, path]) => ({_type: 'item', _key: key(), label, path}))})
  await changes.commit()
  return {documents: all.length + 1, pictures: sent}
}

if (process.argv[1] === import.meta.filename) {
  const {createClient} = await import('@sanity/client')
  const {API_URL, API_TOKEN, DATASET = 'production'} = process.env
  if (!API_URL || !API_TOKEN) throw new Error('Set API_URL and API_TOKEN')
  const made = await seed(createClient({
    projectId: process.env.PROJECT_ID ?? new URL(API_URL).hostname.split('.')[0], dataset: DATASET, token: API_TOKEN,
    apiHost: API_URL, useProjectHostname: false, useCdn: false, apiVersion: '2025-02-19',
  }))
  console.log(`Added ${made.documents} documents and ${made.pictures} pictures`)
}
