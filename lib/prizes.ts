/**
 * Tactix FM — what a league place pays  (lib/prizes.ts)
 *
 * ONE DEFINITION OF THE PRIZE, read by the thing that pays it and by the
 * things that promise it. Before this file the table was written out three
 * times: `PRIZE_BRONZE` in lib/ageing.ts paid it, `const prize = [40000,
 * 25000, 15000]` in app/table/page.tsx promised it, and app/guide/page.tsx
 * said it in prose. Two of the three had to be edited by hand to add a place,
 * and a manager reads the promise, not the payer.
 *
 * EVERY PLACE PAYS (Ola, 26 November 2026). The top three are unchanged --
 * 40,000 / 25,000 / 15,000 in Bronze, the same tier scale as before -- and
 * 4th to 20th are added beneath them. It is ONE payout system, not a second
 * award: a club is paid for its place, once.
 *
 * WHY THE TAPER HAS A KNEE AT 4th. The top three do not extend: the gaps are
 * -15,000 then -10,000, so continuing them flattens and then turns upwards.
 * 4th is set at 10,000 -- a clear step below third -- and the taper from
 * there is convex and strictly decreasing to 1,250 at 20th. Every figure is
 * a multiple of 250 so that every tier multiple is a round number a manager
 * can check in his head.
 *
 * WHAT IT COSTS. A full league's pot rises from 80,000 to 149,750 Bronze
 * coins, but most of the lower places in the game are held by computer
 * clubs, which are paid nothing. Measured against the 36 managed clubs of
 * 25 November 2026 the real spend rises from 745,000 to 1,041,492 a season --
 * and a season is one week.
 *
 * A PART SEASON PAYS IN PART. A manager who took a club on after the first
 * kickoff used to be paid nothing at all: `eligible` was a cliff. He is now
 * paid his place in proportion to the fixtures his own squad played. See
 * prizeShare below for what that proportion is measured from, and for the
 * one case where it cannot be measured at all.
 */

/**
 * Bronze, by finishing position. Index 0 is the champions.
 *
 * THE TOP THREE ARE THE APPROVED AMOUNTS AND MUST NOT MOVE. They were set in
 * chat 41 and re-approved on 26 November with the rest of the table; a change
 * to any of the first three is a change to a figure managers have been paid.
 */
export const PRIZE_BRONZE: readonly number[] = [
  40000, 25000, 15000, 10000, 8500, 7000, 6000, 5250, 4750, 4250,
  3750, 3250, 3000, 2750, 2500, 2250, 2000, 1750, 1500, 1250,
]

/** What a division is worth, against Bronze (chat 42). */
export const TIER_SCALE: Record<string, number> = {
  Bronze: 1,
  Silver: 2.5,
  Gold: 5.5,
  Platinum: 11.25,
  Elite: 22.5,
}

/** How many places are paid. 21st and below would pay nothing. */
export const PAID_PLACES = PRIZE_BRONZE.length

/** The Bronze figure for a position, or 0 for a place that is not paid. */
export function prizeBase(position: number): number {
  return PRIZE_BRONZE[position - 1] ?? 0
}

export function tierScale(tier: string | null | undefined): number {
  return TIER_SCALE[tier ?? ''] ?? 1
}

/**
 * What a place pays a manager who was there for the whole season. This is the
 * figure the table page and the guide promise, so it is also the figure a
 * full share must produce to the coin.
 */
export function fullPrize(position: number, tier: string | null | undefined): number {
  return Math.round(prizeBase(position) * tierScale(tier))
}

/**
 * The proportion of the season a club's present manager actually managed.
 *
 *   share = completed league fixtures whose kickoff fell at or after this
 *           manager's squad setup, over the club's completed league fixtures
 *
 * `playedUnderManager` is counted at rollover time, while the fixtures still
 * exist, and kept on the season_results row beside the recipient. See
 * lib/rollover.ts for the counting and 114 for the column.
 *
 * ZERO AND NULL ARE NOT THE SAME THING, which is the whole reason this
 * function takes `eligible` as well:
 *
 *   0     a measurement. None of the club's fixtures were played by this
 *         manager's squad -- he arrived after the last one, or never picked
 *         a squad at all. He is paid nothing, which is what the old gate did
 *         for him too.
 *   null  the absence of a measurement. The row was written before the
 *         column existed, or a plan frozen by older code was resumed. There
 *         is nothing to prorate from and the fixtures are deleted by the
 *         time a prize is computed, so NO SHARE IS GUESSED: the old
 *         eligibility gate decides, in full or not at all, exactly as it did
 *         before this change.
 *
 * CLAMPED AT 1. The numerator is counted from `matches` and the denominator
 * is `season_results.played`, which the league table maintained as the
 * season ran. They are the same fixtures and should agree; if they ever
 * disagree, a manager is paid his place and not more. buildRolloverPlan
 * records both figures in the rollover log so a disagreement is visible
 * rather than silently absorbed.
 */
export function prizeShare(
  played: number,
  playedUnderManager: number | null | undefined,
  eligible: boolean,
): number {
  if (playedUnderManager === null || playedUnderManager === undefined) {
    return eligible ? 1 : 0
  }
  if (played <= 0 || playedUnderManager <= 0) return 0
  return Math.min(1, playedUnderManager / played)
}

/**
 * The coins. ONE ROUNDING, AT THE END.
 *
 * Never round the tier amount and then apply the share: that rounds twice
 * and drifts. 11th in Bronze on a 36/38 share is round(3750 * 1 * 36/38) =
 * round(3552.63) = 3,553, and a full share returns fullPrize() to the coin.
 */
export function prizeAmount(
  position: number,
  tier: string | null | undefined,
  share: number,
): number {
  if (share <= 0) return 0
  return Math.round(prizeBase(position) * tierScale(tier) * share)
}

/** "36 of 38" — how a part season is said to a manager, in one phrase. */
export function shareWords(playedUnderManager: number, played: number): string {
  return `${playedUnderManager} of ${played}`
}
