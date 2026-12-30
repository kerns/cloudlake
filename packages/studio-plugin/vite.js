// Studio 7.1.0 creates a second workspace for Tasks without inheriting
// unstable_clientFactory. Remove the project prefix only for our own host.
// This hook never writes to the installed package or to a completed build.
export function cloudlakeTasks(url) {
  if (!url) return false
  const target = new URL(url)
  const origin = JSON.stringify(target.origin)
  target.hostname = target.hostname.split('.').slice(1).join('.')
  const host = JSON.stringify(target.origin)
  const address = /\bapiHost = (\w+\.apiHost)\b/g
  let changed = 0
  return {
    name: 'cloudlake-tasks-address',
    apply: 'build',
    buildStart() { changed = 0 },
    transform(code, id) {
      if (!/\/sanity\/lib\/TasksSidebar\.lazy-[^/]+\.js$/.test(id) || !code.includes('addon-dataset-${')) return null
      return {code: code.replace(address, (_, value) => {
        changed++
        return `apiHost = ${value} === ${origin} ? ${host} : ${value}`
      }), map: null}
    },
    buildEnd(error) {
      if (!error && changed !== 1) this.error('Unsupported Studio Tasks code. Remove cloudlakeTasks and the tasks option, or use sanity 7.1.0.')
    },
  }
}
