import {readFileSync, readdirSync, realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, join} from 'node:path'

// The form for a task makes a workspace of its own and does not take over
// unstable_clientFactory, so Studio puts the project ID in front of the address
// twice. This corrects that one expression while Studio is built, for our own
// host only. It never writes to the installed package or to a completed build.
const ADDRESS = /\bapiHost = (\w+\.apiHost)\b/g
const fits = (code) => code.includes('addon-dataset-${') && code.match(ADDRESS)?.length === 1

/** The file with the form. Its name changes between versions, so what is in it decides. */
function taskForm(root) {
  try {
    const lib = join(dirname(createRequire(join(root, 'sanity.cli.js')).resolve('sanity/package.json')), 'lib')
    const found = readdirSync(lib).filter((name) => name.endsWith('.js') && fits(readFileSync(join(lib, name), 'utf8')))
    return found.length === 1 ? realpathSync(join(lib, found[0])) : undefined
  } catch {
    return undefined
  }
}

export function cloudlakeTasks(url) {
  if (!url) return false
  const target = new URL(url)
  const origin = JSON.stringify(target.origin)
  target.hostname = target.hostname.split('.').slice(1).join('.')
  const host = JSON.stringify(target.origin)
  let form
  let corrected = false
  return {
    name: 'cloudlake-tasks-address',
    apply: 'build',
    config({root = process.cwd()}) {
      form = taskForm(root)
      // cloudlake() shows Tasks only where this says so. A Studio that changed is built without them.
      return {define: {__CLOUDLAKE_TASKS__: String(Boolean(form))}}
    },
    buildStart() {
      corrected = false
      if (!form) console.warn('\nCloudlake: this version of Studio is built without Tasks, because its task form is not the one @kerns/cloudlake-studio-connect knows. Everything else works. Tasks that exist are kept; look for a newer @kerns/cloudlake-studio-connect.\n')
    },
    transform(code, id) {
      if (!form || id.replace(/\?.*$/, '').replaceAll('\\', '/') !== form.replaceAll('\\', '/')) return null
      corrected = true
      return {code: code.replace(ADDRESS, (_, value) => `apiHost = ${value} === ${origin} ? ${host} : ${value}`), map: null}
    },
    buildEnd(error) {
      // With auto-updates Studio's code comes from elsewhere when it is opened, and nothing here can correct it.
      if (!error && form && !corrected) this.error('Tasks need Studio itself in the build. Set deployment.autoUpdates to false in sanity.cli.ts, or remove cloudlakeTasks.')
    },
  }
}
