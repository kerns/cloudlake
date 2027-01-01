import type {ReactNode} from 'react'
import {SparkleIcon} from '@phosphor-icons/react'
import {toast} from 'sonner'
import {Button} from '@/components/ui/button'
import {Skeleton} from '@/components/ui/skeleton'
import {useDesk} from '../desk'
import {Frame, None, Page, Status, Trouble} from '../parts'
import {PROJECT, api, base, useFresh, useList} from '../server'
import {LIMIT, MODELS, PROVIDERS, titled} from '../../../connect/models.mjs'

type Provider = keyof typeof PROVIDERS
interface Day { day: string; requests: number; inputTokens: number; outputTokens: number }
/** As the server tells it, see src/ai.ts. */
interface Ai { provider: Provider | null; model: string | null; url: string | null; limit: number | null; key: boolean; broken: boolean; days: Day[] }

const path = `${base}/ai`
/** The server waits up to 90 seconds for the model. */
const PATIENCE = 100
const OTHER = 'other'
const WITH_KEY: Provider[] = ['anthropic', 'openai']

const modelsOf = (provider: Provider) => MODELS.filter(([one]) => one === provider)
/** Each provider has its own fields, so that going back and forth loses nothing. */
const fieldsFor = (provider: Provider, now: Ai) => {
  const mine = now.provider === provider
  const listed = modelsOf(provider)
  const start = !mine ? listed[0]![1]! : listed.some(([, id]) => id === now.model) ? now.model! : OTHER
  const chosen = (values: Record<string, string>) => values.provider === provider
  const {name, keys} = PROVIDERS[provider] as {name: string; keys?: string}
  return [
    {id: `model-${provider}`, label: 'Model', kind: 'select' as const, start, options: [...listed.map(([, id, title]): [string, string] => [id!, title!]), [OTHER, 'Another model'] as [string, string]], when: chosen},
    {id: `other-${provider}`, label: 'Model ID', start: start === OTHER ? now.model! : '', placeholder: listed[0]![1]!, code: true, when: (values: Record<string, string>) => chosen(values) && values[`model-${provider}`] === OTHER},
    ...(keys ? [{
      id: `key-${provider}`, label: `${name} API key`, type: 'password', code: true, when: chosen,
      hint: mine && now.key ? 'Leave this empty to keep the current key.' : `Create one at ${keys.replace('https://', '')}. It is stored encrypted and never shown again.`,
    }, {
      id: `url-${provider}`, label: 'Gateway URL', type: 'url', start: (mine && now.url) || '', placeholder: 'https://', code: true, more: true, when: chosen,
      hint: `Sends requests here instead of to ${name}. For another URL, enter the API key again.`,
    }] : []),
  ]
}

const Row = ({label, children}: {label: string; children: ReactNode}) => (
  <div className="flex min-h-(--row) items-center gap-3 border-t px-(--pad) py-(--lines) first:border-t-0"><dt className="w-28 shrink-0 text-muted-foreground">{label}</dt><dd className="flex min-w-0 flex-1 flex-wrap gap-x-3 wrap-anywhere">{children}</dd></div>
)

export function Ai() {
  const {open, ask} = useDesk()
  const list = useList(async () => [await api<Ai>(path)])
  useFresh(list)
  const now = list.rows?.[0]

  const change = (now: Ai) => open({
    title: now.provider ? 'Change AI model' : 'Turn on AI',
    fields: [
      {id: 'provider', label: 'Provider', kind: 'choice', start: now.provider ?? 'cloudflare', options: [
        ['cloudflare', 'Cloudflare Workers AI', 'No API key. The first 10,000 Neurons a day are free.'],
        ['anthropic', 'Anthropic', 'Uses your API key. Anthropic bills its owner.'],
        ['openai', 'OpenAI', 'Uses your API key. OpenAI bills its owner.'],
      ]},
      ...(Object.keys(PROVIDERS) as Provider[]).flatMap((provider) => fieldsFor(provider, now)),
      {id: 'limit', label: 'Requests per day', start: String(now.limit ?? LIMIT), hint: 'For all editors together. The count starts again at 00:00 UTC.'},
    ],
    more: Boolean(now.url),
    action: now.provider ? 'Save' : 'Turn on',
    send: async (values) => {
      const provider = values.provider as Provider
      const other = values[`model-${provider}`] === OTHER
      const model = other ? values[`other-${provider}`] : values[`model-${provider}`]
      if (!model) return {field: `other-${provider}`, text: 'Model ID is required.'}
      const limit = Number(values.limit)
      if (!Number.isInteger(limit) || limit < 1) return {field: 'limit', text: 'Enter a whole number, 1 or more.'}
      const withKey = WITH_KEY.includes(provider)
      const url = (withKey && values[`url-${provider}`]?.replace(/\/+$/, '')) || undefined
      const key = (withKey && values[`key-${provider}`]?.trim()) || undefined
      if (withKey && !key && !(now.key && now.provider === provider && (now.url ?? undefined) === url)) return {field: `key-${provider}`, text: 'API key is required.'}
      const {proposal} = await api<{proposal: string | null}>(path, 'PUT', {provider, model, limit, url, key}, PATIENCE)
      void list.reload()
      toast.success(`Editors now use ${titled(model)}`, {description: proposal ? `Tested with a text about seals. It suggested “${proposal}”.` : undefined})
    },
  })
  const turnOff = () => ask({
    title: 'Turn off AI?', action: 'Turn off', gone: true,
    text: 'Editors can no longer ask for suggestions, and the API key is deleted. Your content stays as it is.',
    run: async () => { await api(path, 'DELETE'); await list.reload(); toast.success('AI turned off') },
  })

  const today = now?.days.find(({day}) => day === new Date().toISOString().slice(0, 10))?.requests ?? 0
  const sum = (key: 'requests' | 'inputTokens' | 'outputTokens') => now!.days.reduce((all, one) => all + one[key], 0).toLocaleString()
  const provider = now?.provider ? PROVIDERS[now.provider] as {name: string; keys?: string; bill: string} : undefined
  return (
    <Page title="AI" text="Editors get text suggestions in the Studio. Each request sends the document or image to the provider."
      action={now?.provider && <><Button variant="outline" onClick={turnOff}>Turn off…</Button><Button onClick={() => change(now)}>Change model</Button></>}
      command={['Change', `npx cloudlake ai setup -c ${PROJECT}`]}>
      {list.trouble ? <Trouble text={list.trouble} again={() => void list.reload()} />
        : !now ? <Frame className="p-(--pad)"><span role="status" className="sr-only">Loading</span><Skeleton className="h-32 w-full" /></Frame>
        : !provider ? <None icon={SparkleIcon} title={now.broken ? 'The saved settings cannot be read' : 'AI is turned off'} text={now.broken ? 'Choose the model again, and enter the API key if it needs one.' : 'Cloudflare Workers AI needs no API key. You can also use your own key from Anthropic or OpenAI.'} action={<Button onClick={() => change(now)}>{now.broken ? 'Choose model' : 'Turn on AI'}</Button>} />
        : (
          <Frame><dl className="text-xs">
            <Row label="Model"><span className="font-medium">{titled(now.model)}</span>{titled(now.model) !== now.model && <span className="text-muted-foreground">{now.model}</span>}</Row>
            <Row label="Provider"><span>{provider.name}</span><span className="text-muted-foreground">{provider.bill}</span></Row>
            {provider.keys && <Row label="API key">{now.key ? 'Saved' : <Status tone="bad">Missing</Status>}</Row>}
            {now.url && <Row label="Gateway URL">{now.url}</Row>}
            <Row label="Today">{today >= now.limit! ? <Status tone="bad">{`${today.toLocaleString()} of ${now.limit!.toLocaleString()} requests. Editors can continue at 00:00 UTC.`}</Status> : `${today.toLocaleString()} of ${now.limit!.toLocaleString()} requests`}</Row>
            {now.days.length > 0 && <Row label="Last 30 days"><span>{sum('requests')} requests</span><span className="text-muted-foreground">{sum('inputTokens')} input tokens, {sum('outputTokens')} output tokens</span></Row>}
          </dl></Frame>
        )}
    </Page>
  )
}
