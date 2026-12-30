import {type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {CSPProvider} from '@base-ui/react/csp-provider'
import './index.css'
import {App, Broken, Net, Starting, Welcome} from './App'
import {api, arrive, base} from './server'
import {Colours} from './theme'

const root = createRoot(document.getElementById('root')!)
// The page only allows styles from this server's files; the kit's own then come from index.css.
const show = (page: ReactNode) => root.render(<CSPProvider disableStyleElements><Net><Colours>{page}</Colours></Net></CSPProvider>)

// Not at once: mostly it is there before anybody could read this.
const slow = setTimeout(() => show(<Starting />), 500)
try {
  const me = await arrive()
  if (me && 'enter' in me) {
    clearTimeout(slow)
    show(<Welcome guest={me} />)
  } else if (me) {
    // Everybody with a role may read this.
    const {displayName} = await api<{displayName: string}>(base)
    clearTimeout(slow)
    show(<App me={me} displayName={displayName} />)
  }
} catch (error) {
  clearTimeout(slow)
  show(<Broken text={(error as Error).message} />)
}
