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
 * A QUARTER OF THE MANAGED CLUBS. This was half of them, and half was
 * wrong -- not unsafe, but wrong about what the number is for.
 *
 * The floor is a STANDING STOCK, topped up every time anybody opens the
 * market, which happens many times a day. It does not have to carry a
 * whole season's demand at once; it has to cover the gap between two
 * market visits. Nineteen Bronze clubs retire about four keepers a season
 * between them, so a shelf holding five at all times is never the thing
 * that runs out.
 *
 * MEASURED, against the real keepers at their real ages, through the
 * game's own retirement curve, eight seasons, six thousand runs -- and
 * measured against what the shelf LOOKS like, which the first version of
 * this file did not weigh at all:
 *
 *   floor   Bronze shelf today      clubs ever stuck (prompt / late)
 *   3       +0  ->  7/37 (19%)            4.33%  /  0.22%
 *   5       +0  ->  7/37 (19%)            0.31%  /  0.00%
 *   8       +2  ->  9/39 (23%)            0.00%  /  0.00%
 *   10      +4  -> 11/41 (27%)            0.00%  /  0.00%
 *
 * Ten took Bronze's market to a quarter goalkeepers, where a squad is
 * nearer a tenth, and nineteen of the game's twenty-six managers are in
 * Bronze -- so that shelf is what the game looks like to almost everyone.
 * Five adds NOTHING to Bronze today and still catches the failure this
 * exists to catch.
 *
 * AND IT BUYS NOTHING YET. The rollover still gives every human club two
 * keepers; that line in lib/ageing.ts is untouched and unapproved to
 * change. Until it goes, this floor is insurance, and insurance should
 * not rearrange the shop window.
 */

/** A tier nobody manages yet still gets a shelf, for the first to arrive. */
export const GK_FLOOR_MIN = 3

/**
 * And a ceiling, so a tier that one day holds sixty managed clubs does
 * not generate a shelf of goalkeepers nobody will buy. A standing stock
 * of eight is a lot when it refills on every visit.
 */
export const GK_FLOOR_MAX = 8

export function keeperFloor(managedClubs: number): number {
  const n = Number.isFinite(managedClubs) ? Math.max(0, Math.floor(managedClubs)) : 0
  return Math.min(GK_FLOOR_MAX, Math.max(GK_FLOOR_MIN, Math.ceil(n / 4)))
}
