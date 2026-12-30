/** What a person can choose; `inside` is Cloudflare's promise that content stays there. */
export const REGIONS = [
  {code: '', title: 'Near me: Cloudflare decides'},
  {code: 'wnam', title: 'US West'},
  {code: 'enam', title: 'US East'},
  {code: 'weur', title: 'Western Europe'},
  {code: 'eeur', title: 'Eastern Europe'},
  {code: 'apac', title: 'Asia-Pacific'},
  {code: 'oc', title: 'Oceania'},
  {code: 'eu', title: 'Only in the EU, guaranteed', inside: true},
  {code: 'us', title: 'Only in the United States, guaranteed', inside: true},
]

/** The options for Wrangler that put a database or bucket there. */
export const placed = (code) => {
  const region = REGIONS.find((one) => one.code === code)
  return !code ? [] : region.inside ? ['--jurisdiction', code] : ['--location', code]
}
export const jurisdiction = (code) => (REGIONS.find((one) => one.code === code)?.inside ? code : undefined)
