import {appendFileSync, readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import {type Plugin, defineConfig} from 'vite'

/**
 * The page may only use style files of this server. sonner also writes its
 * style into the page, which the browser then refuses; index.css has it from
 * sonner's own file instead. The build stops when sonner no longer does this.
 */
function noWrittenStyle(): Plugin {
  let changed = 0
  return {
    name: 'cloudlake-no-written-style',
    transform(code, id) {
      if (!id.includes('/sonner/dist/')) return null
      return {code: code.replace(/^__insertCSS\(/gm, () => (changed++, 'void (')), map: null}
    },
    buildEnd(error) {
      if (!error && changed !== 1) this.error(`Expected sonner to write its style once, found ${changed}`)
    },
  }
}

// Vite lists JS dependencies. Include the copied components, styles and fonts too.
function additionalNotices(): Plugin {
  return {
    name: 'cloudlake-notices',
    writeBundle({dir}) {
      const files = ['../LICENSE', 'src/components/ui/LICENSE.md', 'node_modules/tailwindcss/LICENSE',
        'node_modules/tw-animate-css/LICENSE', '../public/ui/fonts/inter-OFL.txt', '../public/ui/fonts/jetbrains-mono-OFL.txt']
      for (const file of files) {
        const label = file === '../LICENSE' ? 'Cloudlake' : file === 'src/components/ui/LICENSE.md' ? 'shadcn/ui' : file
        appendFileSync(resolve(dir!, 'LICENSES.md'), `\n## ${label}\n\n${readFileSync(resolve(import.meta.dirname, file), 'utf8')}\n`)
      }
    },
  }
}

// The Worker makes the page itself (src/auth/pages.ts), so names are fixed.
export default defineConfig({
  base: '/ui/dashboard/',
  plugins: [react(), tailwindcss(), noWrittenStyle(), additionalNotices()],
  resolve: {alias: {'@': resolve(import.meta.dirname, 'src')}},
  build: {
    outDir: '../public/ui/dashboard',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    // What the script is made of, and under which licences.
    license: {fileName: 'LICENSES.md'},
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: 'src/main.tsx',
      output: {entryFileNames: 'app.js', assetFileNames: (file) => (file.names.some((name) => name.endsWith('.css')) ? 'app.css' : '[name][extname]')},
    },
  },
})
