import {build} from 'esbuild'
import {readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {notices} from '../../packages/cli/src/notices.mjs'

const {metafile} = await build({
  entryPoints: ['browser/live.js', 'browser/preview.js'], bundle: true, minify: true,
  format: 'esm', target: 'es2022', define: {'process.env.NODE_ENV': '"production"'},
  outdir: 'public', logLevel: 'warning', metafile: true,
})
const folders = new Set(Object.keys(metafile.inputs)
  .map((file) => file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1]).filter(Boolean))
const read = (path) => readFileSync(path, 'utf8')
const entries = [...folders].sort().map((folder) => {
  const {name, version, license} = JSON.parse(read(folder + '/package.json'))
  const files = readdirSync(folder).filter((f) => /^(licen[cs]e|copying|notice)\b/i.test(f))
  return {name, version, identifier: license, text: files.map((f) => read(folder + '/' + f)).join('\n')}
})
writeFileSync('public/cloudlake-notices.txt', notices(entries, import.meta.dirname) + read('public/fonts/inter-OFL.txt'))
