// The sign of a Cloudlake: blocks as in the name on the command line, denser
// towards the bottom, as water is. It is made from the project ID, so that each
// one has its own. The sign-in page and the dashboard draw the same.

/** From the surface to the ground. */
export const WATER = ['#7deabd', '#57dac3', '#31c8c9', '#28b0ce', '#1f9ad3']
const CHANCE = [0.3, 0.5, 0.7, 0.85, 1]

/** Where there is a block, on five by five. The right side mirrors the left. */
export function blocksOf(id: string): [x: number, y: number][] {
  let state = 2166136261
  for (const letter of id) state = Math.imul(state ^ letter.codePointAt(0)!, 16777619)
  const next = () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 2 ** 32
  }
  for (let n = 0; n < 8; n++) next()
  return CHANCE.flatMap((chance, y) => [0, 1, 2].flatMap((x): [number, number][] => (next() >= chance ? [] : x === 2 ? [[2, y]] : [[x, y], [4 - x, y]])))
}

/** The ground is dark in both themes, so the water always shines. */
export const GROUND = '#0e2230'
export const markOf = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7 7" aria-hidden="true"><rect width="7" height="7" rx="1.5" fill="${GROUND}"/>${blocksOf(id).map(([x, y]) => `<rect x="${x + 1}" y="${y + 1}" width="1.02" height="1.02" fill="${WATER[y]}"/>`).join('')}</svg>`
