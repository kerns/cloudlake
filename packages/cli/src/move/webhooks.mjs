// Webhooks of a Sanity project, for this server. They arrive switched off: a
// copy that is only being tried must not make the real website do anything.

/** What to make here of the `hooks` at Sanity, for the content of `dataset` that goes `to`. */
export function planWebhooks(hooks, {dataset, to, existing = []}) {
  const taken = new Set(existing.map(({name}) => name.toLowerCase()))
  const plan = {make: [], unsigned: [], skip: []}
  for (const hook of hooks) {
    const {name} = hook
    if (hook.type !== 'document') plan.skip.push({name, why: 'this older type of webhook is not supported. Create a new one'})
    else if (hook.dataset !== '*' && hook.dataset !== dataset) plan.skip.push({name, why: `belongs to dataset ${hook.dataset}`})
    else if (taken.has(name.toLowerCase())) plan.skip.push({name, why: 'already exists'})
    else {
      const {on, filter, projection} = hook.rule
      plan.make.push({
        type: 'document', name, url: hook.url, dataset: to, apiVersion: hook.apiVersion, httpMethod: hook.httpMethod,
        rule: {on, ...(filter && {filter}), ...(projection && {projection})},
        includeDrafts: hook.includeDrafts ?? false, includeAllVersions: hook.includeAllVersions ?? false, isDisabledByUser: true,
        ...(hook.description && {description: hook.description}), ...(hook.headers && {headers: hook.headers}), ...(hook.secret && {secret: hook.secret}),
      })
      if (!hook.secret) plan.unsigned.push(name)
    }
  }
  return plan
}
