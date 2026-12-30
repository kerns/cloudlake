// Only on pages that show drafts: click a text to open its field in the
// Studio, and see what is typed there.
import {enableVisualEditing} from '@sanity/visual-editing'
import {refresh} from './live.js'

const inStudio = window.parent !== window
document.querySelector('.draft').hidden = inStudio

enableVisualEditing({
  history: {
    subscribe(navigate) {
      navigate({type: 'push', url: location.href})
      return () => {}
    },
    update({type, url}) {
      if (type === 'push' || type === 'replace') location.assign(url)
      else if (type === 'pop') history.back()
    },
  },
  refresh: () => refresh(),
  // Drafts, what is published, or a release: chosen at the top of the Studio.
  onPerspectiveChange(perspective) {
    document.cookie = `perspective=${[perspective].flat().join(',')}; Path=/; Secure; SameSite=None; Partitioned`
    refresh()
  },
})
