// Fills a dataset with the sample content, or puts it back as it was:
//   API_URL=https://… API_TOKEN=<editor token> npm run seed
// It only touches documents whose ID starts with "sample-".
import {createClient} from '@sanity/client'
import {chart} from './charts.mjs'

const {API_URL, API_TOKEN, DATASET = 'production'} = process.env
if (!API_URL || !API_TOKEN) throw new Error('Set API_URL and API_TOKEN')
const client = createClient({
  projectId: process.env.PROJECT_ID ?? new URL(API_URL).hostname.split('.')[0], dataset: DATASET, token: API_TOKEN,
  apiHost: API_URL, useProjectHostname: false, useCdn: false, apiVersion: '2025-02-19',
})

const authors = [
  {_id: 'sample-maren', name: 'Maren Holt', bio: 'Maren Holt rows out with a lead line and a notebook, and draws the charts at the kitchen table.'},
  {_id: 'sample-jonas', name: 'Jonas Vik', bio: 'Jonas Vik writes about ice, weather and the people who know when to stay on shore.'},
]
const categories = [
  {_id: 'sample-soundings', title: 'Soundings', description: 'Measuring depth by hand.'},
  {_id: 'sample-ice', title: 'Ice', description: 'Winter on the water.'},
]
const notes = [
  {
    slug: 'the-bend-in-long-mere', title: 'The bend in Long Mere', at: '2026-12-14T08:00:00Z', author: 'sample-maren', category: 'sample-soundings',
    lake: {seed: 5, basins: 3}, alt: 'Depth chart of Long Mere in metres, deepest where the lake turns',
    summary: 'Two valleys meet under the water, and the lake turns where they do.',
    body: [
      'From the shore Long Mere looks like one lake with a crooked elbow. The line says otherwise. We dropped it every forty strokes, first along the western arm and then along the eastern, and wrote each depth on the back of an old calendar.',
      'By noon the numbers had a shape. The bottom falls quickly from the north, stays level for the length of a football pitch, and then falls again just before the bend.',
      {h2: 'Where the weight went quiet'},
      'At twenty-six metres the lead landed without a sound. Everywhere else we had felt it knock. Here it sank into something soft, and came up wearing a grey coat of clay.',
      {quote: 'A lake keeps its oldest things in its softest place.'},
      'We marked the spot, rowed home against the wind, and drew the chart while our hands were still cold.',
    ],
  },
  {
    slug: 'two-ponds-one-name', title: 'Two ponds, one name', at: '2026-11-22T08:00:00Z', author: 'sample-maren', category: 'sample-soundings',
    lake: {seed: 4, basins: 2}, alt: 'Depth chart of the Sisters in metres, two ponds with dry land between them',
    summary: 'The map says Sister Lake. The land between them has other ideas.',
    body: [
      'Everyone here says “the Sister”, as if there were one. In a wet spring that is nearly true: you can push a boat across the grass between them and only get your boots wet.',
      'This autumn there were sixty dry steps from shore to shore. Each pond has its own deep point, almost the same, and neither seems to know about the other.',
    ],
  },
  {
    slug: 'reading-black-ice', title: 'Reading black ice', at: '2026-01-30T08:00:00Z', author: 'sample-jonas', category: 'sample-ice',
    lake: {seed: 3, basins: 5}, alt: 'Depth chart of Hollow Lake in metres, steep on every side',
    summary: 'Clear ice shows you the depth below it. That is no comfort at all.',
    body: [
      'Hollow Lake freezes late, because there is so much of it to cool. When it does freeze, it does so in one still night, and the ice comes out as clear as a window.',
      'You lie down, cup your hands, and look. Near the shore there are stones. Ten steps out there is weed. After that there is only black, and the sound of the lake stretching.',
      {h2: 'What the cracks say'},
      'A long, low note is good: the sheet is moving as one. A short, dry one is close by. Go back the way you came.',
    ],
  },
  {
    slug: 'the-outlet-at-kettle-water', title: 'The outlet at Kettle Water', at: '2025-10-05T08:00:00Z', author: 'sample-jonas', category: 'sample-soundings',
    lake: {seed: 6, basins: 4}, alt: 'Depth chart of Kettle Water in metres, with a shallow point to the south-east',
    summary: 'The shallow end decides how high the whole lake stands.',
    body: [
      'Follow the eastern shore until the two banks draw together. It is three metres deep there, then two, then you are standing. All the water that leaves the lake leaves through here.',
      'A birch that fell across the gap raised the lake by a hand’s width last year. Someone moved it in June. Nobody has said who.',
    ],
  },
]

let key = 0
const block = (text, style = 'normal') => ({_type: 'block', _key: `k${key++}`, style, markDefs: [], children: [{_type: 'span', _key: 's', marks: [], text}]})
const reference = (_ref) => ({_type: 'reference', _ref})

const changes = client.transaction()
for (const author of authors) changes.createOrReplace({_type: 'author', ...author})
for (const category of categories) changes.createOrReplace({_type: 'category', ...category})
for (const {slug, title, at, author, category, lake, alt, summary, body} of notes) {
  key = 0
  const {png, hotspot} = await chart(lake.seed, lake)
  const asset = await client.assets.upload('image', png, {filename: `${slug}.png`})
  const image = {_type: 'image', asset: reference(asset._id), hotspot: {_type: 'sanity.imageHotspot', ...hotspot, width: 0.4, height: 0.4}}
  changes.createOrReplace({
    _id: `sample-${slug}`, _type: 'post', title, slug: {_type: 'slug', current: slug}, publishedAt: at, summary, author: reference(author),
    categories: [{...reference(category), _key: 'c'}], mainImage: {...image, alt},
    body: body.map((part) => (typeof part === 'string' ? block(part) : part.h2 ? block(part.h2, 'h2') : block(part.quote, 'blockquote'))),
  })
  console.log(`${title}: ${asset.url}`)
}
await changes.commit()
console.log(`${notes.length} notes are ready`)
