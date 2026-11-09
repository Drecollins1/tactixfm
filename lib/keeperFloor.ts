/**
 * Tactix FM — how many goalkeepers a tier must have for sale (chat 60)
 *
 * A pure function, in lib/ rather than beside topUpPool(), so that the
 * market and sim/goalkeeper-projection.ts read the SAME rule. The
 * projection is the only evidence that the number is right; if it were
 * measuring a copy, the first time the two drifted the evidence would be
 * for a policy the game does not have.
 *
 * WHY A FLOOR IS NEEDED AT ALL. topUpPool() held a tier's free-agent
 * COUNT at thirty and left the SHAPE to a shuffle: it drew from a
 * balanced thirty of which exactly three are goalkeepers, so about one
 * refilled player in ten was one. Managers buy keepers in preference to
 * everything else, so the share drifted down and was replenished only by
 * chance. Gold reached two, below what a balanced pool would hold.
 *
 * That was harmless while the rollover generated a keeper for any human
 * club below two. It stops being harmless the moment that generation is
 * removed, which is what the retirement change does.
 *
 * SCALED TO THE MANAGED CLUBS, because they are the only clubs that buy
 * keepers -- a computer club is given youth at the rollover and never
 * shops for one. Bronze carries nineteen of the twenty-six managers and
 * the other tiers one or two, so a constant would be far too small at the
 * bottom and wasted everywhere else.
 *
 * HALF THE MANAGED CLUBS, MEASURED rather than guessed.
 * sim/goalkeeper-projection.ts runs the real keepers at their real ages
 * through the game's own retirement curve, eight seasons, ten thousand
 * times, with every manager acting on his warning the day it appears:
 *
 *   floor   Bronze club-seasons with no keeper   clubs ever stuck
 *   none                 4.74%                        18.2%
 *   3                    0.75%                         4.3%
 *   5                    0.04%                         0.3%
 *   8                    0.00%                         0.0%
 *
 * Half of nineteen is ten: past where the curve flattens, with margin for
 * a bad season and for more managers arriving.
 */

/** A tier nobody manages yet still gets a shelf, for the first to arrive. */
export const GK_FLOOR_MIN = 3

/**
 * And a ceiling, so that a tier which one day holds sixty managed clubs
 * does not generate thirty goalkeepers nobody will ever buy. Well above
 * anything measured; it exists to bound the function, not to bite.
 */
export const GK_FLOOR_MAX = 12

export function keeperFloor(managedClubs: number): number {
  const n = Number.isFinite(managedClubs) ? Math.max(0, Math.floor(managedClubs)) : 0
  return Math.min(GK_FLOOR_MAX, Math.max(GK_FLOOR_MIN, Math.ceil(n / 2)))
}
