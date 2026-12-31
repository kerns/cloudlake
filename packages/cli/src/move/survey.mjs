/** Looks at a Sanity project before anything is copied. Only GET requests. */
export async function survey({project, dataset, token}) {
  const read = async (url) => {
    const answer = await fetch(url, {headers: {authorization: `Bearer ${token}`}})
    return {status: answer.status, json: await answer.json().catch(() => undefined)}
  }
  const own = `https://${project}.api.sanity.io/v2025-02-19`
  const about = await read(`https://api.sanity.io/v2021-06-07/projects/${project}`)
  if (about.status !== 200) throw new Error(`This API token has no access to project ${project} (status ${about.status})`)
  const datasets = await read(`${own}/projects/${project}/datasets`)
  const one = datasets.json?.find?.(({name}) => name === dataset)
  if (!one) throw new Error(`There is no dataset ${dataset}. The datasets are: ${datasets.json?.map?.(({name}) => name).join(', ') || 'none that this API token can read'}`)

  const content = '!(_id in path("_.**")) && !(_type in ["sanity.imageAsset", "sanity.fileAsset"])'
  const files = '_type in ["sanity.imageAsset", "sanity.fileAsset"]'
  const query = `{
    "documents": count(*[${content} && !(_id in path("versions.**"))]),
    "drafts": count(*[${content} && _id in path("drafts.**")]),
    "versions": count(*[_id in path("versions.**")]),
    "assets": count(*[${files}]), "bytes": math::sum(*[${files}].size),
    "large": *[_type == "sanity.imageAsset" && size > 20000000 && extension != "png"]._id,
    "tooLarge": *[${files} && size > 100000000]._id
  }`
  const counted = await read(`${own}/data/query/${dataset}?perspective=raw&query=${encodeURIComponent(query)}`)
  if (counted.status !== 200) throw new Error(`Could not read the content. Status ${counted.status}: ${JSON.stringify(counted.json).slice(0, 200)}`)
  const [hooks, schedules] = await Promise.all([
    read(`${own}/hooks/projects/${project}`), read(`${own}/schedules/${project}/${dataset}?state=scheduled`),
  ])
  return {
    ...counted.json.result,
    bytes: counted.json.result.bytes ?? 0,
    private: one.aclMode === 'private',
    people: about.json.members?.filter(({isRobot}) => !isRobot).length ?? 0,
    // None: this token may not see them.
    webhooks: hooks.status === 200 ? hooks.json : undefined,
    scheduled: schedules.json?.schedules?.filter(({state}) => state === 'scheduled').length ?? 0,
  }
}
