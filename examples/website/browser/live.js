// Keeps an open page up to date. The server says that content changed; the
// page is then fetched again, and its text replaced if it reads differently.
const main = () => document.querySelector('main')
let shown = main().innerHTML
let working
let next

/** `event`: the change the page has to include. Calls while one runs become one more. */
export function refresh(event = '') {
  if (working) {
    next = event || next || ''
    return working
  }
  working = (async () => {
    for (let id = event; id !== undefined; id = next) {
      next = undefined
      const answer = await fetch(location.href, {headers: id ? {'x-live-event': id} : {}})
      const page = new DOMParser().parseFromString(await answer.text(), 'text/html')
      const now = page.querySelector('main')?.innerHTML
      // An error page is not news; the note that was there stays.
      if (answer.status >= 500 || !now || now === shown) continue
      shown = now
      const at = document.activeElement?.closest('main a')?.getAttribute('href')
      main().innerHTML = now
      document.title = page.title
      if (at) main().querySelector(`a[href="${CSS.escape(at)}"]`)?.focus({preventScroll: true})
    }
  })()
    .catch((error) => console.error(error))
    .finally(() => (working = undefined))
  return working
}

// Every answer depends on the whole dataset here, so there are no tags to compare.
let source
function open() {
  source = new EventSource('/live')
  source.addEventListener('message', (event) => refresh(event.lastEventId))
  source.addEventListener('restart', () => refresh())
}
// A page nobody looks at does not listen; it catches up when it is seen again.
document.addEventListener('visibilitychange', () => {
  source?.close()
  source = undefined
  if (document.hidden) return
  open()
  refresh()
})
if (!document.hidden) open()
