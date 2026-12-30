import {type ReactNode, createContext, useContext, useEffect, useState} from 'react'
import {remember, remembered} from './server'

const KEY = 'cloudlake colours'
const system = matchMedia('(prefers-color-scheme: dark)')
const chosen = () => remembered(KEY)
const isDark = () => (chosen() ? chosen() === 'dark' : system.matches)

const Theme = createContext({dark: false, toggle: () => {}})
export const useColours = () => useContext(Theme)

/** As the computer says, until somebody chooses here. */
export function Colours({children}: {children: ReactNode}) {
  const [dark, setDark] = useState(isDark)
  useEffect(() => {
    document.documentElement.className = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    const look = () => setDark(isDark())
    system.addEventListener('change', look)
    addEventListener('storage', look)
    return () => {
      system.removeEventListener('change', look)
      removeEventListener('storage', look)
    }
  }, [])
  const toggle = () => {
    remember(KEY, dark ? 'light' : 'dark')
    setDark(!dark)
  }
  return <Theme value={{dark, toggle}}>{children}</Theme>
}
