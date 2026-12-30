// Where datasets and the log live. Chosen once, by `cloudlake create`: an object is made where
// it is first asked for and never moves, and a jurisdiction is part of its ID.
import type {Env} from './env'
import type {Log} from './log'

const HINTS = ['wnam', 'enam', 'weur', 'eeur', 'apac', 'oc'] as const
const isHint = (region: string): region is (typeof HINTS)[number] => (HINTS as readonly string[]).includes(region)

function stubIn<T extends Rpc.DurableObjectBranded>(objects: DurableObjectNamespace<T>, REGION = '', name: string) {
  if (REGION === 'eu' || REGION === 'us') {
    const inside = objects.jurisdiction(REGION)
    return inside.get(inside.idFromName(name))
  }
  if (REGION && !isHint(REGION)) throw new Error(`REGION is ${REGION}, which is not a region`)
  return objects.get(objects.idFromName(name), isHint(REGION) ? {locationHint: REGION} : {})
}

/** The object of a dataset, by the name in its row. */
export const datasetStub = ({DATASET, REGION}: Env, object: string) => stubIn(DATASET, REGION, object)

/** The log of a project. */
export const logStub = ({LOG, REGION}: Env, project: string) => stubIn<Log>(LOG, REGION, project)
