// The sign-in pages have a stylesheet of their own, but no look of their own.
import {readdirSync, readFileSync} from 'node:fs'
import {expect, it} from 'vitest'

const read = (path) => readFileSync(new URL(`../../packages/server/${path}`, import.meta.url), 'utf8')
/** The variables of every block that starts like this, with those that point at others resolved. */
function variables(css, start) {
  const found = {}
  for (const [, block] of css.matchAll(new RegExp(`(?:^|\\n)\\s*${start} \\{([^}]*)\\}`, 'g')))
    for (const [, name, value] of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) found[name] = value.trim()
  return found
}
const plain = (all) => Object.fromEntries(Object.keys(all).map((name) => {
  let value = all[name]
  for (let other; (other = /^var\((--[\w-]+)\)$/.exec(value)?.[1]); ) value = all[other]
  return [name, value]
}))

it('the sign-in pages have the colours of the dashboard', () => {
  const [mine, other] = [read('public/ui/server.css'), read('dashboard/src/index.css')]
  const light = variables(mine.slice(0, mine.indexOf('@media')), ':root')
  const [here, there] = [variables(mine.slice(mine.indexOf('@media')), ':root'), variables(other, '\\.dark')]
  const theirs = variables(other, ':root')
  const colours = Object.keys(light).filter((name) => light[name].startsWith('oklch'))
  expect(colours.length).toBeGreaterThan(10)
  const only = (all) => Object.fromEntries(colours.map((name) => [name, plain(all)[name]]))
  expect(only(light)).toEqual(only(theirs))
  expect(only({...light, ...here})).toEqual(only({...theirs, ...there}))
})

it('phones do not underline what they recognise', () => {
  const head = read('src/auth/pages.ts')
  expect(head).toContain('<meta name="chrome" content="nointentdetection">')
  expect(head).toContain('<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">')
})

it('menus are as wide as what is in them', () => {
  expect(read('dashboard/src/index.css')).toContain('width: max-content; min-width: 0; max-width: min(20rem, var(--available-width));')
  for (const file of readdirSync(new URL('../../packages/server/dashboard/src', import.meta.url), {recursive: true}).filter((name) => name.endsWith('.tsx') && !name.startsWith('components')))
    expect(read(`dashboard/src/${file}`), file).not.toMatch(/<(DropdownMenu|Select)Content[^>]*className/)
})
