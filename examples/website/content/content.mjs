// The sample content of Soundings. Lakes, writers and events are made up. The
// photographs in photos/ were generated with an AI model; the charts in charts/
// come from scripts/draw-charts.mjs in Cloudlake's repository.
//
// In a text, a string is a paragraph, and {h2}, {quote}, {photo} and {gallery}
// are what they say. A photo is its file name, what is on it, and a caption.

const LONG = ['long-mere.jpg', 'A long lake winds between hills with spruce and yellow birch']
const DAWN = ['dawn.jpg', 'A wooden rowing boat on the shore of a small lake, in low morning mist']
const SISTERS = ['the-sisters.jpg', 'Two round ponds with a narrow strip of grass between them, seen from above']
const HOLLOW = ['hollow-lake.jpg', 'Clear black ice with long white cracks, and snow on the far shore']
const REEDWATER = ['reedwater.jpg', 'Pale reeds standing in shallow water, in fog']
const HILLSIDE = ['hillside.jpg', 'Spruce and yellow birch below a bare rock']
const RIDGE = ['ridge.jpg', 'Forest and a long lake far below, with snow on the mountains behind']
const BOAT = ['boat.jpg', 'An old rowing boat, half out of the water']
const BOW = ['bow.jpg', 'The bow of a boat above stones and wet grass']
const BETWEEN = ['land-between.jpg', 'Yellow grass and moss between two ponds']
const WATERLINE = ['waterline.jpg', 'Still water behind stones and wet grass']
const SHORE = ['far-shore.jpg', 'Dark trees and their reflection, with mist between them']
const CRACK = ['crack.jpg', 'A white crack runs through black ice']
const REEDS = ['reeds.jpg', 'Reeds and their reflections, close up']
const FOG = ['fog.jpg', 'Nothing but fog, and the tips of a few reeds']
const FARICE = ['far-ice.jpg', 'White lines across the ice, and cabins on the far shore']
const CHART = ['../charts/long-mere.png', 'Depth chart of Long Mere in metres, deepest where the lake turns']

export const settings = {
  title: 'Soundings', tagline: 'Field notes and depth charts from small lakes',
  menu: [['Notes', '/notes'], ['Lakes', '/lakes'], ['How we measure', '/how-we-measure'], ['About', '/about']],
  footer: 'Soundings is a sample website. Its lakes and writers are made up. The content comes from Cloudlake and is edited in Sanity Studio.',
}

export const authors = [
  {id: 'maren', name: 'Maren Holt', portrait: BOAT, bio: 'Maren Holt rows out with a lead line and a notebook, and draws the charts at the kitchen table.'},
  {id: 'jonas', name: 'Jonas Vik', portrait: FARICE, bio: 'Jonas Vik writes about ice, weather and the people who know when to stay on shore.'},
]

export const categories = [
  {id: 'soundings', title: 'Soundings', description: 'Measuring depth by hand.'},
  {id: 'ice', title: 'Ice', description: 'Winter on the water.'},
  {id: 'shore', title: 'On shore', description: 'Boathouses, birds and people.'},
]

export const lakes = [
  {id: 'hollow-lake', name: 'Hollow Lake', depth: 112, area: 86, elevation: 214, surveyed: '2026-03-02', photo: HOLLOW, chart: 'Depth chart of Hollow Lake in metres, steep on every side', summary: 'Steep on every side, and the last to freeze.', description: ['Hollow Lake drops away so fast that a boat tied to the jetty floats over forty metres of water. Nobody has found out why. We needed three lines tied together to reach the bottom.']},
  {id: 'eagle-tarn', name: 'Eagle Tarn', depth: 28, area: 3, elevation: 640, surveyed: '2026-09-19', photo: HILLSIDE, chart: 'Depth chart of Eagle Tarn in metres, almost round, with one deep point', summary: 'A small bowl of cold water, four hours from the road.', description: ['We carried the boat up in four pieces and put it together on the shore. The water is so clear that you see the weight touch the bottom before you feel it.']},
  {id: 'long-mere', name: 'Long Mere', depth: 26, area: 148, elevation: 96, surveyed: '2026-12-12', photo: LONG, chart: 'Depth chart of Long Mere in metres, deepest where the lake turns', summary: 'Two valleys that meet under the water.', description: ['From the road Long Mere looks like a river that forgot to move. It is two valleys, filled to the same height, and the deepest place is where they meet.']},
  {id: 'kettle-water', name: 'Kettle Water', depth: 24, area: 31, elevation: 128, surveyed: '2025-10-01', photo: SHORE, chart: 'Depth chart of Kettle Water in metres, with a shallow point to the south-east', summary: 'The shallow end decides how high it stands.', description: ['A block of ice as large as a village melted here and left a hole. All the water that leaves the lake goes out over a sill you can wade across.']},
  {id: 'the-sisters', name: 'The Sisters', depth: 7, area: 4, elevation: 61, surveyed: '2026-11-20', photo: SISTERS, chart: 'Depth chart of the Sisters in metres, two ponds with dry land between them', summary: 'Two ponds that share a name, and in spring a shore.', description: ['The map has one lake. In a dry autumn there are sixty steps of grass between the two halves.']},
  {id: 'reedwater', name: 'Reedwater', depth: 5, area: 57, elevation: 12, surveyed: '2026-06-28', photo: REEDWATER, chart: 'Depth chart of Reedwater in metres, shallow all over', summary: 'You can stand in most of it, and nobody should.', description: ['Below the water there is a second bottom of soft mud. The weight stops at three metres, thinks about it, and goes on down.']},
]

export const notes = [
  {
    id: 'the-bend-in-long-mere', title: 'The bend in Long Mere', at: '2026-12-14T08:00:00Z', author: 'maren', category: 'soundings', lake: 'long-mere', layout: 'cover', image: LONG,
    summary: 'Two valleys meet under the water, and the lake turns where they do.',
    body: [
      'From the shore Long Mere looks like one lake with a crooked elbow. The line says otherwise. We dropped it every forty strokes, first along the western arm and then along the eastern, and wrote each depth on the back of an old calendar.',
      'By noon the numbers had a shape. The bottom falls quickly from the north, stays level for the length of a football pitch, and then falls again just before the bend.',
      {photo: WATERLINE, wide: true, caption: 'Forty strokes, then the line. Forty strokes, then the line.'},
      {h2: 'Where the weight went quiet'},
      'At twenty-six metres the lead landed without a sound. Everywhere else we had felt it knock. Here it sank into something soft, and came up wearing a grey coat of clay.',
      {quote: 'A lake keeps its oldest things in its softest place.'},
      'We marked the spot, rowed home against the wind, and drew the chart while our hands were still cold.',
      {gallery: [[...HILLSIDE, 'The eastern shore, from the road'], [...CHART, 'The chart, the same evening']]},
    ],
  },
  {
    id: 'two-ponds-one-name', title: 'Two ponds, one name', at: '2026-11-22T08:00:00Z', author: 'maren', category: 'soundings', lake: 'the-sisters', image: SISTERS,
    summary: 'The map says Sister Lake. The land between them has other ideas.',
    body: [
      'Everyone here says “the Sister”, as if there were one. In a wet spring that is nearly true: you can push a boat across the grass between them and only get your boots wet.',
      'This autumn there were sixty dry steps from shore to shore. Each pond has its own deep point, almost the same, and neither seems to know about the other.',
      {photo: BETWEEN, caption: 'Sixty steps, in October.'},
    ],
  },
  {
    id: 'the-boathouse-list', title: 'What hangs in the boathouse', at: '2026-10-18T08:00:00Z', author: 'jonas', category: 'shore', image: BOAT,
    summary: 'An inventory of one wall, from left to right.',
    body: [
      'Two oars that match. One that does not. A cork lifebelt with somebody else’s ship on it. Eleven keys, of which one is for the boathouse.',
      'A tide table for 1987, although there is no tide. A tin for coffee with fish hooks in it, and a tin for fish hooks with coffee in it. Everyone knows which is which.',
      {h2: 'The nail at the end'},
      'The last nail is empty. It is for the lead line, and the lead line is always in the boat. If it hangs on its nail when you come in, somebody has given up for the year.',
    ],
  },
  {
    id: 'carrying-a-boat-to-eagle-tarn', title: 'Carrying a boat to Eagle Tarn', at: '2026-09-21T08:00:00Z', author: 'maren', category: 'soundings', lake: 'eagle-tarn', image: RIDGE,
    summary: 'Four people, four pieces of boat, and one lake that nobody had measured.',
    body: [
      'The boat comes apart into bow, middle, stern and a bag of bolts. The bag is the heaviest, or so everyone who has carried it says.',
      'We started at six and ran out of path by eight. After that it is only spruce and wet moss, and both hold on to you. Nobody talks much with a stern on their back.',
      {quote: 'Where the path ends, you can hear the bolts.'},
      {h2: 'Twenty-eight metres'},
      'The first line went down at noon. You could follow the weight with your eyes, turning slowly, for much longer than seemed right. Then it stood on the bottom and we read the knot: twenty-eight.',
      'We took nineteen soundings before the wind came over the ridge. On the way down the bag of bolts was lighter. We have not found out what is missing.',
    ],
  },
  {
    id: 'the-second-bottom-of-reedwater', title: 'The second bottom of Reedwater', at: '2026-07-02T08:00:00Z', author: 'jonas', category: 'soundings', lake: 'reedwater', layout: 'cover', image: REEDWATER,
    summary: 'The weight stops at three metres. Then it goes on.',
    body: [
      'There are two answers to how deep Reedwater is. One is three metres, and that is where the water ends. The other is five, and that is where the mud does.',
      'Maren writes down both, with a line between them. On the chart you only see the larger number, because that is how far you would go.',
      {quote: 'It is not a lake with a soft bottom. It is a soft bottom with a lake on it.'},
      'The reeds do not mind. They were here before the jetty, and they are now through it.',
      {photo: REEDS, wide: true, caption: 'Between the first bottom and the second.'},
    ],
  },
  {
    id: 'one-diver', title: 'One diver', at: '2026-05-24T19:30:00Z', author: 'jonas', category: 'shore', lake: 'long-mere', image: SHORE,
    summary: 'It goes down in one place and comes up in another, and you never guess right.',
    body: [
      'There is one pair on Long Mere, and in the evening you see one of them. It lies low in the water, looks at you, and is gone without a ring.',
      'We counted. The longest was a minute and fifty seconds. It came up behind the boat, which it seemed to find funny.',
    ],
  },
  {
    id: 'how-clear-is-clear', title: 'How clear is clear?', at: '2026-04-19T08:00:00Z', author: 'maren', category: 'soundings', image: WATERLINE,
    summary: 'You need a white plate, a piece of string and an honest friend.',
    body: [
      'Tie the plate to the string and let it down on the shaded side of the boat. When you cannot see it any more, pull it up until you can. Do it again. The place between the two is your answer.',
      'The honest friend is there because you always want to see it a little longer than you do.',
      {h2: 'This spring'},
      'Eagle Tarn was not free of ice yet. Hollow Lake had fourteen metres, Kettle Water six, and in Reedwater the plate was gone before it was wet.',
    ],
  },
  {
    id: 'a-hole-the-size-of-a-hat', title: 'A hole the size of a hat', at: '2026-03-03T08:00:00Z', author: 'jonas', category: 'ice', lake: 'hollow-lake', image: FARICE,
    summary: 'Measuring is easier in winter. You can walk to every point.',
    body: [
      'In summer you row, drift, drop the line and wonder where you are. In winter you walk to the point, saw a hole, and it stays where it is.',
      'The sledge carries the saw, the line, a flask and a chair. The chair was Maren’s idea. By the fifth hole it is everybody’s idea.',
      {gallery: [[...CRACK, 'Between point four and point five'], [...HOLLOW, 'Fourteen holes, all of them behind us']]},
      'At the ninth hole we ran out of line at ninety metres and tied on the spare. At the tenth we tied on the washing line. One hundred and twelve, and then the bottom.',
    ],
  },
  {
    id: 'reading-black-ice', title: 'Reading black ice', at: '2026-01-30T08:00:00Z', author: 'jonas', category: 'ice', lake: 'hollow-lake', layout: 'cover', image: HOLLOW,
    summary: 'Clear ice shows you the depth below it. That is no comfort at all.',
    body: [
      'Hollow Lake freezes late, because there is so much of it to cool. When it does freeze, it does so in one still night, and the ice comes out as clear as a window.',
      'You lie down, cup your hands, and look. Near the shore there are stones. Ten steps out there is weed. After that there is only black, and the sound of the lake stretching.',
      {h2: 'What the cracks say'},
      'A long, low note is good: the sheet is moving as one. A short, dry one is close by. Go back the way you came.',
    ],
  },
  {
    id: 'the-outlet-at-kettle-water', title: 'The outlet at Kettle Water', at: '2025-10-05T08:00:00Z', author: 'jonas', category: 'soundings', lake: 'kettle-water', image: HILLSIDE,
    summary: 'The shallow end decides how high the whole lake stands.',
    body: [
      'Follow the eastern shore until the two banks draw together. It is three metres deep there, then two, then you are standing. All the water that leaves the lake leaves through here.',
      'A birch that fell across the gap raised the lake by a hand’s width last year. Someone moved it in June. Nobody has said who.',
    ],
  },
]

// The sections are those of the Studio's schema. `ref` becomes a reference.
export const pages = [
  {
    id: 'home', title: 'Start page', slug: 'home', summary: 'Field notes and depth charts from small lakes',
    sections: [
      {_type: 'hero', layout: 'cover', heading: 'We measure small lakes by hand', text: 'A boat, a line with knots in it, and a notebook that has been wet before. These are the charts, and what happened while we made them.', image: DAWN, linkText: 'See the lakes', linkPath: '/lakes'},
      {_type: 'stories', heading: 'Latest notes', show: 'latest', layout: 'lead', count: 4},
      {_type: 'lakes', heading: 'The deepest three', text: 'Every chart is drawn from soundings we took ourselves. The numbers are metres.', count: 3},
      {_type: 'textImage', heading: 'One knot for every metre', body: ['The line is hemp, because it does not stretch when it is wet. The weight is lead, with a hollow in the bottom that we fill with tallow. What sticks to the tallow tells us what is down there.', 'It is slow. That is the point: you see a lot of lake between two numbers.'], image: BOW, side: 'left'},
      {_type: 'stories', heading: 'On the ice', show: 'category', category: 'ice', layout: 'list', count: 3},
      {_type: 'quote', text: 'A lake keeps its oldest things in its softest place.', source: 'Maren Holt, in “The bend in Long Mere”'},
    ],
  },
  {
    id: 'how-we-measure', title: 'How we measure', slug: 'how-we-measure', summary: 'A lead line, a boat and a grid of points.',
    sections: [
      {_type: 'hero', layout: 'split', heading: 'How we measure', text: 'You need a weight, a line and patience. The rest is rowing.', image: BOAT},
      {_type: 'textImage', heading: 'On the water', body: ['We draw a grid over the lake and row from point to point. At each one the line goes down until it is slack. We count the knots, and one of us writes while the other keeps the boat still.'], image: WATERLINE, side: 'right'},
      {_type: 'textImage', heading: 'At the table', body: ['At home we put all numbers on paper and draw lines between those that are the same. It takes an evening. The first line is always wrong.'], image: CHART, side: 'left'},
      {_type: 'gallery', heading: 'In all kinds of weather', images: [[...DAWN, 'Mist is fine'], [...FARICE, 'Ice is better'], [...FOG, 'Fog is a reason to stay at home']]},
    ],
  },
  {
    id: 'about', title: 'About', slug: 'about', summary: 'Two people, one boat and six lakes so far.',
    sections: [
      {_type: 'hero', layout: 'split', heading: 'Two people, one boat', text: 'Maren draws and Jonas writes. We started with the lake behind the house, and then there was another one behind that.', image: SHORE},
      {_type: 'stories', heading: 'Where to begin', show: 'chosen', chosen: ['the-bend-in-long-mere', 'a-hole-the-size-of-a-hat', 'the-boathouse-list'], layout: 'grid'},
    ],
  },
]
