// The language models people can choose from, in the dashboard and with `cloudlake ai`.

/** `keys`: where to make an API key; without one, none is needed. */
export const PROVIDERS = {
  cloudflare: {name: 'Workers AI', bill: 'Cloudflare includes 10,000 Neurons a day for free and bills the rest'},
  anthropic: {name: 'Anthropic', keys: 'https://platform.claude.com/settings/keys', bill: 'Anthropic bills the owner of the API key'},
  openai: {name: 'OpenAI', keys: 'https://platform.openai.com/api-keys', bill: 'OpenAI bills the owner of the API key'},
}

/** Provider, ID, name, and why one would take it. The first of a provider is the one it gets when only the provider is given. */
export const MODELS = [
  ['cloudflare', '@cf/google/gemma-4-26b-a4b-it', 'Gemma 4', 'recommended, needs no API key'],
  ['anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', 'writes better, needs an API key'],
  ['anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5', 'smaller and cheaper'],
  ['anthropic', 'claude-opus-5-5', 'Claude Opus 5.5', 'larger, for difficult texts'],
  ['openai', 'gpt-6-luna', 'GPT-6 Luna', 'small and cheap'],
  ['openai', 'gpt-6.2-sol', 'GPT-6.2 Sol', 'larger'],
]
export const titled = (model) => MODELS.find(([, id]) => id === model)?.[2] ?? model

/** Requests a day, for everybody together. */
export const LIMIT = 500
