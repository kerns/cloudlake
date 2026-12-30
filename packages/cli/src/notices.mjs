// Inputs come from Vite's build.license or esbuild's metafile, not a scan of
// the user's project. Only read additional files we have explicitly reviewed.
import {createHash} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, join} from 'node:path'

const read = (file) => readFileSync(file, 'utf8')
const stored = (name) => read(join(import.meta.dirname, '../licenses', name)).trim()
const supplements = JSON.parse(stored('supplements.json'))
const cloudlake = read(join(import.meta.dirname, '..', 'LICENSE')).trim()

function readerSources(folder, files) {
  const local = createRequire(join(folder, 'package.json'))
  const fromStudio = createRequire(local.resolve('sanity'))
  const dir = dirname(fromStudio.resolve('exif-component'))
  return Object.entries(files).map(([name, hash]) => {
    const source = readFileSync(join(dir, name))
    if (createHash('sha256').update(source).digest('hex') !== hash) {
      throw new Error('Review the changed exif-component source before including it in Studio notices.')
    }
    return '--- exif-component/' + name + ' ---\n' + source.toString('utf8')
  }).join('\n')
}

export function notices(entries, folder) {
  const parts = ['Cloudlake contributions', cloudlake, 'Third-party components']
  for (const {name, version, identifier, text} of entries) {
    const key = name + '@' + version
    const more = supplements[key] ?? {}
    const licence = more.sources ? 'MIT metadata, ExifReader LGPL-3.0-or-later' : identifier ?? 'see licence below'
    parts.push('===== ' + key + ' (' + licence + ') =====')
    if (text) parts.push(text)
    else if (more.file) parts.push(more.source, stored(more.file))
    else if (more.credit && identifier === 'MIT') {
      parts.push('Attribution from the package or its project: ' + more.credit,
        'MIT terms (package supplied no separate licence file)\n' + cloudlake.slice(cloudlake.indexOf('Permission is hereby')))
    } else if (more.credit && identifier === 'Public Domain') parts.push(more.credit)
    else {
      console.warn('Check missing licence text for ' + key)
      parts.push('Review required. No licence text found for ' + key)
    }
    if (more.extra) parts.push(more.source, stored(more.extra))
    if (more.sources) {
      parts.push('This build uses ExifReader by Mattias Wallander under LGPL v3 or later.',
        'Library source follows. The package is available at https://registry.npmjs.org/exif-component/-/exif-component-1.0.1.tgz',
        'For a local copy with a separate static/exif-component-*.js module, save the wrapper as index.js and the parser as js/ExifReader.js.',
        'Edit the parser. Build an ES module with esbuild index.js --bundle --platform=browser --format=esm --outfile=replacement.js.',
        'In a copy of the static build, replace the exif-component module with replacement.js under its original filename.',
        'For other layouts, change js/ExifReader.js in the installed package and rebuild with sanity build.',
        stored('GPL-3.0.txt'), readerSources(folder, more.sources))
    }
    if (name === '@vercel/stega') {
      parts.push('Package: https://www.npmjs.com/package/@vercel/stega/v/' + version,
        'Source review required. The npm build alone does not establish access to the preferred source form.')
    }
  }
  return parts.join('\n\n') + '\n'
}

// An existing Studio may use another bundler or provide its own notices.
export function studioNotices(folder, dist) {
  const file = join(dist, 'cloudlake-licenses.json')
  if (existsSync(file)) return notices(JSON.parse(read(file)), folder)
  console.warn('No Cloudlake licence inventory. Check plugin and dependency notices before distributing this Studio. See docs/licensing.md.')
  const dir = join(folder, 'node_modules', 'sanity')
  const license = join(dir, 'LICENSE')
  if (!existsSync(license)) return cloudlake + '\n'
  return notices([{name: 'sanity', version: JSON.parse(read(join(dir, 'package.json'))).version, text: read(license)}], folder)
}
