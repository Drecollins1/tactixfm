/**
 * Tactix FM — the squad a new manager is given (chat 59).
 *
 * Picking eighteen from a pool of thirty was the first thing the game asked
 * of someone who had just confirmed an email, and it asked it before he had
 * seen a single match. Ola: the selection step goes, and a manager arrives
 * with a club that can already play.
 *
 * WHAT THIS IS. One pure function: tier and formation in, a complete
 * twenty-five man squad out, every man carrying the role he will be saved
 * with. It generates nobody itself and decides no ratings -- the players
 * come from generateSquad(), the same call that builds every computer club
 * in the league, so a manager who joins on Monday gets a squad built to the
 * same rules as one who joined in September.
 *
 * WHY IT THROWS RATHER THAN RETURNS SOMETHING SHORT. A squad that is one
 * man light, or has two keepers in the eleven, is not a smaller problem than
 * no squad at all -- it is the same problem discovered later, by a manager
 * whose first fixture will not start. The caller saves this in one database
 * call or saves nothing, so the only safe thing to hand it is a side that is
 * already legal.
 */

import {
  generateSquad,
  type GeneratedPlayer,
  type Tier,
} from './playerGenerator'

/** 25 men: eleven, seven substitutes, seven reserves. */
export const SQUAD_SIZE = 25
export const XI_SIZE = 11
export const BENCH_SIZE = 7

export type SquadRole = 'Starting XI' | 'Bench' | 'Reserve'
export type RoledPlayer = GeneratedPlayer & { squad_role: SquadRole }

const DEF = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const MID = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const FWD = ['ST', 'CF', 'LW', 'RW']

/**
 * How many men each line of a formation wants.
 *
 * Read from the name, because every shape the game offers spells itself out:
 * "4-2-3-1" is four at the back and one up front, so the five in between are
 * the midfield however they are written. A name this cannot read falls back
 * to the default rather than throwing -- a squad is still built, in a shape
 * the manager can change the moment he opens the page.
 */
export function linesFor(formation: string | null | undefined): {
  def: number
  mid: number
  fwd: number
} {
  const parts = String(formation ?? '').split('-').map((n) => Number(n))
  const sane =
    parts.length >= 3 &&
    parts.every((n) => Number.isInteger(n) && n > 0) &&
    parts.reduce((a, b) => a + b, 0) === 10
  if (!sane) return { def: 4, mid: 4, fwd: 2 }
  const def = parts[0]
  const fwd = parts[parts.length - 1]
  return { def, mid: 10 - def - fwd, fwd }
}

/**
 * The squad, with every man's role decided.
 *
 * The eleven is the best man available for each place in the chosen shape,
 * keeper first. A line the squad cannot fill is topped up from whoever is
 * left by rating rather than left short, which cannot happen with a
 * generated squad but can if this is ever handed a real one.
 *
 * The bench keeps a goalkeeper. Without one, an injury to the keeper two
 * minutes before kickoff leaves nobody in goal -- cover_injuries can only
 * bring on a substitute, and a reserve is not one.
 */
export function buildNewSquad(tier: Tier, formation: string | null | undefined): RoledPlayer[] {
  const players = generateSquad(tier)
  if (players.length !== SQUAD_SIZE) {
    throw new Error(`generateSquad gave ${players.length} players, expected ${SQUAD_SIZE}`)
  }
  return assignRoles(players, formation)
}

/** Exported on its own so the roles can be tested against a known squad. */
export function assignRoles(
  players: GeneratedPlayer[],
  formation: string | null | undefined,
): RoledPlayer[] {
  const lines = linesFor(formation)
  const squad: RoledPlayer[] = players.map((p) => ({ ...p, squad_role: 'Reserve' as SquadRole }))

  const byRating = (a: GeneratedPlayer, b: GeneratedPlayer) =>
    (b.overall_rating ?? 0) - (a.overall_rating ?? 0)
  const taken = new Set<RoledPlayer>()

  const take = (allowed: string[], n: number) => {
    const picked = squad
      .filter((p) => !taken.has(p) && allowed.includes(p.position))
      .sort(byRating)
      .slice(0, n)
    for (const p of picked) {
      p.squad_role = 'Starting XI'
      taken.add(p)
    }
    return picked.length
  }

  take(['GK'], 1)
  take(DEF, lines.def)
  take(MID, lines.mid)
  take(FWD, lines.fwd)

  // a line the squad could not fill: make the numbers up outfield rather
  // than put a second keeper on the pitch
  let short = XI_SIZE - taken.size
  if (short > 0) {
    for (const p of squad.filter((x) => !taken.has(x) && x.position !== 'GK').sort(byRating)) {
      if (short === 0) break
      p.squad_role = 'Starting XI'
      taken.add(p)
      short--
    }
  }

  // the bench: a reserve keeper first, then the best outfielders left
  const rest = squad.filter((p) => !taken.has(p)).sort(byRating)
  const benchKeeper = rest.find((p) => p.position === 'GK')
  const bench: RoledPlayer[] = benchKeeper ? [benchKeeper] : []
  for (const p of rest) {
    if (bench.length >= BENCH_SIZE) break
    if (p === benchKeeper || p.position === 'GK') continue
    bench.push(p)
  }
  for (const p of bench) p.squad_role = 'Bench'

  assertLegal(squad)
  return squad
}

/**
 * The last word before anything is saved. Everything here is something the
 * database would refuse anyway, or something a match would refuse later --
 * better to find it in the function that built it.
 */
export function assertLegal(squad: RoledPlayer[]): void {
  const xi = squad.filter((p) => p.squad_role === 'Starting XI')
  const bench = squad.filter((p) => p.squad_role === 'Bench')
  if (squad.length !== SQUAD_SIZE) throw new Error(`squad of ${squad.length}, expected ${SQUAD_SIZE}`)
  if (xi.length !== XI_SIZE) throw new Error(`Starting XI of ${xi.length}, expected ${XI_SIZE}`)
  if (bench.length !== BENCH_SIZE) throw new Error(`bench of ${bench.length}, expected ${BENCH_SIZE}`)
  const keepers = xi.filter((p) => p.position === 'GK').length
  if (keepers !== 1) throw new Error(`${keepers} goalkeepers in the Starting XI, expected 1`)
  if (!bench.some((p) => p.position === 'GK')) throw new Error('no goalkeeper on the bench')
}
