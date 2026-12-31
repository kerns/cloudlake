// Bundles the scripts for the browser: browser/*.js becomes public/*.js.
import {build} from 'esbuild'

export const {metafile} = await build({
  entryPoints: ['browser/live.js', 'browser/preview.js', 'browser/search.js'], bundle: true, minify: true,
  format: 'esm', target: 'es2022', define: {'process.env.NODE_ENV': '"production"'},
  outdir: 'public', logLevel: 'warning', metafile: true,
})
