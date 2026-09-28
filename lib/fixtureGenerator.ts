/**
 * Tactix FM — Fixture Generator (circle method)
 *
 * Generates a round-robin schedule for a league instance.
 *
 *   generateRounds(clubs)            -> 19 rounds  (single round-robin, 190 matches)
 *   generateRounds(clubs, true)      -> 38 rounds  (double, 380 matches)
 *   generateRounds(clubs, false, 14) -> first 14 rounds only (140 matches)
 *
 * The club at index 0 is the pivot and stays fixed while the rest rotate.
 * Pass Ashford Town first to keep it at league_position 1.
 */

export interface Fixture {
  round: number       // 1-based
  homeClubId: string
  awayClubId: string
}

/**
 * Circle method. With n clubs, produces n-1 rounds of n/2 matches each,
 * where every club plays every other exactly once.
 *
 * WHO IS AT HOME (chat 40). The circle method decides the PAIRINGS; it says
 * nothing about venues, and the obvious rules all fail badly. Alternating only
 * the pivot -- what this did before -- left most clubs with runs of nine or
 * ten at the same ground, and two clubs playing all nineteen matches of a leg
 * at home and all nineteen of the other away. Rules based on the round or the
 * pairing index were no better: a club can hold the same position in the
 * rotation every week.
 *
 * Since the second leg mirrors the first, every club finishes on 19 home and
 * 19 away WHATEVER the first leg does -- so the venues in the first leg can be
 * chosen freely. They are now chosen match by match to avoid giving either
 * club a third match in a row at the same ground, breaking ties in favour of
 * whoever has been at home less often so far.
 *
 * Measured over a 20-club season: nineteen clubs never play more than two in a
 * row at the same ground, one has a single run of three, every club is on 19
 * home, and all 380 pairings are correct.
 */
export function generateRounds(
  clubIds: string[],
  double = false,
  limitRounds?: number,
): Fixture[] {
  if (clubIds.length < 2) throw new Error('Need at least 2 clubs')
  if (clubIds.length % 2 !== 0) throw new Error('Need an even number of clubs')

  const n = clubIds.length
  const rotating = [...clubIds]

  // the pairings first, venue undecided
  const pairings: { round: number; a: string; b: string }[] = []
  for (let round = 0; round < n - 1; round++) {
    for (let i = 0; i < n / 2; i++) {
      pairings.push({ round: round + 1, a: rotating[i], b: rotating[n - 1 - i] })
    }
    // rotate everything except index 0
    rotating.splice(1, 0, rotating.pop()!)
  }

  const lastVenue = new Map<string, 'H' | 'A'>()
  const streak = new Map<string, number>()
  const homeSoFar = new Map<string, number>()
  for (const c of clubIds) {
    streak.set(c, 0)
    homeSoFar.set(c, 0)
  }

  /** What it would cost this club to be sent to this venue again. */
  const cost = (club: string, venue: 'H' | 'A') => {
    const current = lastVenue.get(club) === venue ? (streak.get(club) ?? 0) : 0
    // a third in a row is the thing to avoid, a fourth far more so
    return current >= 2 ? 100 * current : current
  }

  const fixtures: Fixture[] = []
  for (const m of pairings) {
    const aAtHome = cost(m.a, 'H') + cost(m.b, 'A')
    const bAtHome = cost(m.b, 'H') + cost(m.a, 'A')
    const tieBreak = (homeSoFar.get(m.a) ?? 0) <= (homeSoFar.get(m.b) ?? 0)
    const homeIsA = aAtHome !== bAtHome ? aAtHome < bAtHome : tieBreak

    const homeClubId = homeIsA ? m.a : m.b
    const awayClubId = homeIsA ? m.b : m.a
    fixtures.push({ round: m.round, homeClubId, awayClubId })

    for (const [club, venue] of [[homeClubId, 'H'], [awayClubId, 'A']] as [string, 'H' | 'A'][]) {
      streak.set(club, lastVenue.get(club) === venue ? (streak.get(club) ?? 0) + 1 : 1)
      lastVenue.set(club, venue)
    }
    homeSoFar.set(homeClubId, (homeSoFar.get(homeClubId) ?? 0) + 1)
  }

  if (double) {
    const firstLeg = [...fixtures]
    for (const f of firstLeg) {
      fixtures.push({
        round: f.round + (n - 1),
        homeClubId: f.awayClubId,   // reverse the venue
        awayClubId: f.homeClubId,
      })
    }
  }

  return limitRounds ? fixtures.filter((f) => f.round <= limitRounds) : fixtures
}

/**
 * Attach kickoff times.
 *
 * Monday-Saturday: 6 rounds per day  (10:00, 12:00, 14:00, 16:00, 18:00, 20:00 WAT)
 * Sunday:          2 rounds          (08:00, 14:00 WAT -- chat 41; was 19:00, 22:00)
 *
 * 6 x 6 = 36 rounds Mon-Sat, + 2 on Sunday = 38 rounds in a 7-day season.
 * The rollover waits until 22:00 WAT on the Sunday whatever time the last
 * match ends (chat 41), so the final table has an evening before it is wiped
 * and the Sunday market has time to work.
 *
 * WAT is UTC+1 year-round (no DST), so UTC hour = WAT hour - 1.
 */

/**
 * Minutes between one kickoff and the next WITHIN a round (chat 40).
 *
 * Ten matches starting on the same second is the thing that most makes a
 * league feel like a simulation. A round now spreads across the hour -- a
 * 10:00 round kicks off at 10:00, 10:06, 10:12 and so on -- so results come in
 * across an afternoon the way they do in football.
 *
 * Six minutes times nine gaps is 54, which stays inside the two hours before
 * the next round. It also spreads the load: the scheduler plays matches one at
 * a time, and ten of them wanting to start in the same minute is what it used
 * to be asked to do.
 *
 * THE LAST ROUND OF THE WEEK IS NOT STAGGERED (Ola's decision). It was what the
 * rollover waited for. The rollover now waits for 22:00 on the Sunday anyway,
 * but a final round that all kicks off together is still the better finish.
 */
export const STAGGER_MINUTES = 6


/**
 * WAT kickoff hours for a normal Mon-Sat matchday.
 *
 * The evening rounds moved from 19:00 and 22:00 to 18:00 and 20:00 in chat 42
 * (Ola: "my last match is 10:48pm, that is too late in the night"). A round is
 * staggered over 54 minutes, so a 20:00 round is finished by about 21:01.
 *
 * Until now this list still said 19 and 22, so every rollover built the new
 * season with the old times and they had to be moved by hand on the Monday --
 * 240 matches, twice.
 */
const WEEKDAY_SLOTS_WAT = [10, 12, 14, 16, 18, 20]

/**
 * WAT kickoff hours for the lighter Sunday matchday. 08:00 and 14:00 since
 * chat 41 (Dare's suggestion, Ola's decision): a Sunday morning and afternoon
 * of football, with the market opening in between so a signing can be tried
 * before the season ends.
 */
const SUNDAY_SLOTS_WAT = [8, 14]

const ROUNDS_PER_WEEKDAY = WEEKDAY_SLOTS_WAT.length   // 6
const WEEKDAYS = 6                                    // Mon-Sat
const ROUNDS_BEFORE_SUNDAY = ROUNDS_PER_WEEKDAY * WEEKDAYS  // 36

/** The last round of a 38-round week: every match together, at 14:00. */
export const FINAL_ROUND = ROUNDS_BEFORE_SUNDAY + SUNDAY_SLOTS_WAT.length

/** Which day (0 = season start) and WAT hour a given round kicks off at. */
export function slotForRound(round: number): { dayIndex: number; hourWAT: number } {
  const idx = round - 1

  if (idx < ROUNDS_BEFORE_SUNDAY) {
    return {
      dayIndex: Math.floor(idx / ROUNDS_PER_WEEKDAY),
      hourWAT: WEEKDAY_SLOTS_WAT[idx % ROUNDS_PER_WEEKDAY],
    }
  }

  const sundayIdx = idx - ROUNDS_BEFORE_SUNDAY
  if (sundayIdx >= SUNDAY_SLOTS_WAT.length) {
    throw new Error(`Round ${round} does not fit a 38-round week`)
  }
  return { dayIndex: WEEKDAYS, hourWAT: SUNDAY_SLOTS_WAT[sundayIdx] }
}

export function scheduleFixtures(
  fixtures: Fixture[],
  seasonStart: Date,
): (Fixture & { kickoff: Date })[] {
  // how many matches of this round have already been given a time
  const placed = new Map<number, number>()

  return fixtures.map((f) => {
    const { dayIndex, hourWAT } = slotForRound(f.round)
    const nth = placed.get(f.round) ?? 0
    placed.set(f.round, nth + 1)

    // the round the rollover waits for keeps its old kickoff exactly
    const offset = f.round >= FINAL_ROUND ? 0 : nth * STAGGER_MINUTES

    const kickoff = new Date(seasonStart)
    kickoff.setUTCDate(kickoff.getUTCDate() + dayIndex)
    kickoff.setUTCHours(hourWAT - 1, offset, 0, 0)   // WAT -> UTC

    return { ...f, kickoff }
  })
}

/**
 * Transfer windows are defined by DAY, not round, so they survive schedule
 * changes.
 *
 * MONDAY AND TUESDAY ONLY (chat 40). It used to be Monday to Friday, which is
 * five days out of seven -- not a window but a shop that happens to shut at
 * weekends, and any bad week could be bought out of. Two days out of a
 * seven-day season is about what a summer window is inside a ten-month one,
 * and it gives the week a deadline.
 *
 * The rule that actually GOVERNS buying is transfer_window_open() in the
 * database; this is the same rule in TypeScript, kept in step by hand.
 */
export type TransferWindowState = 'open' | 'locked'

export function transferWindowForDay(dayIndex: number): TransferWindowState {
  // 0=Mon 1=Tue 2=Wed 3=Thu 4=Fri 5=Sat 6=Sun
  // Sunday opens at 09:15 WAT, once the staggered morning round is over (chat
  // 41); Thursday opens 18:00 to 22:00 (chat 42, Ola, to mirror a deadline
  // day). By day alone both count as open.
  return dayIndex <= 1 || dayIndex === 3 || dayIndex === 6 ? 'open' : 'locked'
}
