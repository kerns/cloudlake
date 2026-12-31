// What every page has at hand: who is here, the lists, and the dialogs.
import {createContext, useContext} from 'react'
import {type Form, type Handover, type Question} from './dialogs'
import {type Dataset, type Hook, type Key, type List, type Me, type Message, type Other, type Person, type Site, api, base, hooksBase, useList} from './server'

export interface Desk {
  me: Me
  /** What people call this Cloudlake. */
  name: string
  setName: (name: string) => void
  ask: (question: Question) => void
  open: (form: Form) => void
  hand: (handover: Handover) => void
  people: List<Person>
  sites: List<Site>
  keys: List<Key>
  datasets: List<Dataset>
  hooks: List<Hook>
  others: List<Other>
}

const Context = createContext<Desk | undefined>(undefined)
export const DeskProvider = Context.Provider
export const useDesk = () => useContext(Context)!

// The ones for editors' tasks come and go with the dataset they belong to.
export const loadDatasets = async () => (await api<Dataset[]>('/v1/datasets')).filter((one) => !one.addonFor)
export const loadSites = () => api<Site[]>(`${base}/cors`)

export const useLists = () => ({
  people: useList(() => api<Person[]>(`${base}/members`)),
  sites: useList(loadSites),
  keys: useList(() => api<Key[]>(`${base}/tokens`)),
  datasets: useList(loadDatasets),
  others: useList(() => api<Other[]>(`${base}/others`)),
  hooks: useList<Hook>(async () =>
    Promise.all((await api<Hook[]>(hooksBase)).map(async (hook) => {
      const last = await api<Message[]>(`${hooksBase}/${hook.id}/messages?limit=24`).catch(() => undefined)
      return {...hook, last}
    })),
  ),
})

export const isLocal = ({origin}: {origin: string}) => /^https?:\/\/(localhost|127\.0\.0\.1|[^/]+\.localhost)(:|$)/.test(origin)
/** Where people sign in to write; the ones on somebody's own computer only when there are no others. */
export function studios(sites: Site[] = []) {
  const all = sites.filter((one) => one.allowCredentials && !one.origin.includes('*'))
  const real = all.filter((one) => !isLocal(one))
  return real.length ? real : all
}
/** One that opens for whoever looks: a Studio on somebody's own computer does so only where this server runs there too. */
export const openStudio = (sites?: Site[]) => studios(sites).find((one) => !isLocal(one) || isLocal(location))
export const website = (sites: Site[] = []) => sites.find((one) => !one.allowCredentials && !isLocal(one) && !one.origin.includes('*'))
