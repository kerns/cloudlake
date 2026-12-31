// Builds the site and collects the licences of what is in its scripts. Only in
// Cloudlake's repository: a copy from `cloudlake demo` comes with the result.
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {notices} from '../../packages/cli/src/notices.mjs'
import {metafile} from './build.mjs'

const folders = new Set(Object.keys(metafile.inputs)
  .map((file) => file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean))
const read = (path) => readFileSync(path, 'utf8')
const entries = [...folders].sort().map((folder) => {
  const {name, version, license} = JSON.parse(read(folder + '/package.json'))
  const files = readdirSync(folder).filter((f) => /^(licen[cs]e|copying|notice)\b/i.test(f))
  return {name, version, identifier: license, text: files.map((f) => read(folder + '/' + f)).join('\n')}
})
writeFileSync('public/cloudlake-notices.txt', notices(entries, import.meta.dirname) + read('public/fonts/inter-OFL.txt'))
