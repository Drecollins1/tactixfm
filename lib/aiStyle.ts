/**
 * Tactix FM — how a computer club plays  (lib/aiStyle.ts)
 *
 * EVERY AI CLUB USED TO PLAY 4-4-2 BALANCED (chat 42).
 *
 * Ten identical opponents meant the right answer against a computer club never
 * changed: work out the counter once and it was worth points every week. That
 * is the weakest part of the case that this game is decided by management, and
 * it made half of every manager's fixtures the same match.
 *
 * So each AI club is given a style of its own when it is created, and keeps it.
 * A manager has to read the side in front of him each time.
 *
 * The weights are deliberate rather than even: 4-4-2 is still the commonest
 * shape and balanced the commonest tactic, so a division feels like a
 * division, with a handful of clubs that sit deep or throw men forward.
 */

export const AI_FORMATIONS = [
  '4-4-2', '4-4-2', '4-4-2',
  '4-3-3', '4-3-3',
  '3-5-2', '3-5-2',
  '5-3-2',
  '4-2-3-1',
  '4-5-1',
]

export const AI_TACTICS = [
  'balanced', 'balanced', 'balanced',
  'attacking', 'attacking',
  'defensive', 'defensive',
  'counter', 'counter', 'counter',
]

export interface AiStyle {
  formation: string
  tactic: string
}

export function pickAiStyle(): AiStyle {
  return {
    formation: AI_FORMATIONS[Math.floor(Math.random() * AI_FORMATIONS.length)],
    tactic: AI_TACTICS[Math.floor(Math.random() * AI_TACTICS.length)],
  }
}

/** How many men each line wants, for the shapes the engine knows. */
export function linesFor(formation: string): { def: number; mid: number; fwd: number } {
  switch (formation) {
    case '4-3-3': return { def: 4, mid: 3, fwd: 3 }
    case '3-5-2': return { def: 3, mid: 5, fwd: 2 }
    case '5-3-2': return { def: 5, mid: 3, fwd: 2 }
    case '4-2-3-1': return { def: 4, mid: 5, fwd: 1 }
    case '4-5-1': return { def: 4, mid: 5, fwd: 1 }
    default: return { def: 4, mid: 4, fwd: 2 }
  }
}

const LINE: Record<string, 'GK' | 'DEF' | 'MID' | 'FWD'> = {
  GK: 'GK',
  CB: 'DEF', LB: 'DEF', RB: 'DEF', LWB: 'DEF', RWB: 'DEF',
  CDM: 'MID', CM: 'MID', CAM: 'MID', LM: 'MID', RM: 'MID',
  ST: 'FWD', CF: 'FWD', LW: 'FWD', RW: 'FWD',
}

export const lineOf = (position: string) => LINE[position] ?? 'MID'

/**
 * The best eleven for a given shape: a keeper, then the highest-rated men of
 * each line until it is filled, then the best seven of the rest on the bench.
 *
 * Returns the role for each player, in the order they were given.
 */
export function rolesForShape(
  players: { position: string; overall_rating: number }[],
  formation: string,
): string[] {
  const want = linesFor(formation)
  const need: Record<string, number> = {
    GK: 1, DEF: want.def, MID: want.mid, FWD: want.fwd,
  }

  const order = players
    .map((p, index) => ({ index, line: lineOf(p.position), rating: p.overall_rating }))
    .sort((a, b) => b.rating - a.rating)

  const roles = players.map(() => 'Reserve')

  for (const man of order) {
    if ((need[man.line] ?? 0) > 0) {
      roles[man.index] = 'Starting XI'
      need[man.line]--
    }
  }

  // a line the squad cannot fill is covered by whoever is left, as a manager would
  let short = Object.values(need).reduce((a, b) => a + b, 0)
  if (short > 0) {
    for (const man of order) {
      if (short === 0) break
      if (roles[man.index] !== 'Reserve') continue
      roles[man.index] = 'Starting XI'
      short--
    }
  }

  let bench = 7
  for (const man of order) {
    if (bench === 0) break
    if (roles[man.index] !== 'Reserve') continue
    roles[man.index] = 'Bench'
    bench--
  }

  return roles
}
