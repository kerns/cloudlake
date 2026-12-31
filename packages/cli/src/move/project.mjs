// Reads the code of a website or Studio: which Sanity project it uses, whether
// its versions are recent enough, and which lines have to change.
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {basename, join, relative} from 'node:path'

/**
 * The current and the previous generation (major version) may come along.
 * `tested` is the oldest version Cloudlake was tried with. Update both when
 * Sanity brings out a new generation. Last looked at: December 2026.
 */
export const VERSIONS = {
  sanity: {oldest: 6, current: 7, tested: '6.27.0'},
  '@sanity/client': {oldest: 7, current: 8, tested: '8.18.0'},
  'next-sanity': {oldest: 12, current: 13, tested: '13.5.2'},
}

const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'public', 'static'])
const CODE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/
const ID = /(?<![a-zA-Z0-9])(?:projectId|PROJECT_ID)\b[^\n]{0,60}?["'=]\s*([a-z0-9]{8})(?=["'\s]|$)/gm
const DATASET = /(?<![a-zA-Z0-9])(?:dataset|DATASET)\b[^\n]{0,60}?["'=]\s*([a-z0-9][a-z0-9_-]{0,63})(?=["'\s]|$)/gm

const AT_SANITY = {
  '@sanity/assist': 'AI Assist runs on Sanity\'s servers. Remove it from the Studio.',
  '@sanity/vercel-protection-bypass': 'Not tested with Cloudlake.',
  '@sanity/functions': 'Functions run at Sanity. Cloudlake does not support them.',
  '@sanity/blueprints': 'Blueprints describe resources at Sanity. Cloudlake does not support them.',
  '@sanity/embeddings-index-ui': 'The embeddings index runs at Sanity. Cloudlake does not support it.',
}
const LINES = [
  [/\bcreateClient\s*\(/, 'client', 'give the client Cloudlake\'s address'],
  [/\b(?:imageUrlBuilder|createImageUrlBuilder)\s*\(/, 'images', 'image addresses: nothing to do when it gets the client; otherwise add `baseUrl`'],
  [/\bdefineConfig\s*\((?=[\s\S]*projectId)/, 'studio', 'give the Studio Cloudlake\'s address'],
  [/(?:cdn|\*)\.sanity\.io/, 'address', 'allow or use Cloudlake\'s address here'],
  [/\b(?:api|apicdn)\.sanity\.io/, 'address', 'use Cloudlake\'s address here'],
  [/sanity\.build|sanity-cdn\.com/, 'address', 'loads code from Sanity while building or running'],
  [/\/graphql\/|deploy-graphql/, 'graphql', 'Cloudlake has no GraphQL API'],
]

function* walk(folder, deep = Infinity) {
  for (const entry of readdirSync(folder, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) continue
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name) && !entry.name.startsWith('.')) {
        if (deep > 0) yield* walk(path, deep - 1)
      }
    } else yield path
  }
}

const numbers = (version) => (/(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version) ?? []).slice(1).map((n) => Number(n ?? 0))
/** Whether `version`, or the oldest a range like ^3.62.1 allows, is before `oldest`. */
export function before(version, oldest) {
  const [a, b] = [numbers(version), numbers(oldest)]
  // "latest" and the like cannot be old.
  if (a.length === 0) return false
  const at = a.findIndex((n, i) => n !== b[i])
  return at >= 0 && a[at] < b[at]
}

const most = (found) => [...found].sort((a, b) => b[1] - a[1])[0]?.[0]

/** `shallow`: only a quick look, for a folder that may be anything. */
export function readProject(folder, {shallow = false} = {}) {
  const [old, untested, plugins, changes] = [[], [], [], []]
  const [ids, datasets] = [new Map(), new Map()]
  const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)
  let packages = 0
  const uses = new Set()
  let studio
  // Somebody's home folder is not a project.
  if (shallow && !existsSync(join(folder, 'package.json'))) return {packages, projects: [], old, untested, plugins, changes, uses: false}
  for (const path of walk(folder, shallow ? 4 : Infinity)) {
    const file = relative(folder, path)
    const name = basename(path)
    const settings = name.startsWith('.env')
    if (!CODE.test(name) && name !== 'package.json' && !settings) continue
    if (/^sanity\.config\.[cm]?[jt]sx?$/.test(name)) studio ??= file
    const text = readFileSync(path, 'utf8')
    if (name === 'package.json') {
      const {dependencies = {}, devDependencies = {}} = JSON.parse(text)
      const list = {...devDependencies, ...dependencies}
      for (const name of ['sanity', '@sanity/client', 'next-sanity', 'next']) if (list[name]) uses.add(name)
      packages += 1
      for (const [name, {oldest, current, tested}] of Object.entries(VERSIONS)) {
        if (!list[name]) continue
        if (before(list[name], `${oldest}.0.0`)) old.push({file, name, version: list[name], oldest, current})
        else if (before(list[name], tested)) untested.push({file, name, version: list[name], tested})
      }
      for (const name of Object.keys(list)) if (AT_SANITY[name]) plugins.push({file, name, why: AT_SANITY[name]})
      continue
    }
    for (const [, id] of text.matchAll(ID)) if (/\d/.test(id)) count(ids, id)
    for (const [, dataset] of text.matchAll(DATASET)) count(datasets, dataset)
    // Only the names are taken from settings files; the rest can be secret.
    if (settings) continue
    for (const [pattern, kind, what] of LINES) {
      if (!pattern.test(text)) continue
      text.split('\n').forEach((line, n) => {
        if (/^\s*(?:\/\/|\*)/.test(line)) return
        const here = new RegExp(pattern.source.replace(/\(\?=\[\\s.*$/, '')).test(line)
        if (here) changes.push({file, line: n + 1, kind, what})
      })
    }
  }
  return {packages, studio, next: uses.has('next'), uses: ['sanity', '@sanity/client', 'next-sanity'].some((name) => uses.has(name)), project: most(ids), projects: [...ids.keys()], dataset: datasets.has('production') ? 'production' : most(datasets), old, untested, plugins, changes}
}
