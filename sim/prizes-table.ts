/**
 * Tactix FM — every place pays, and a part season pays in part (114)
 *
 *   npx --yes tsx sim/prizes-table.ts
 *
 * KNOWN ANSWERS ONLY. No database, no dice, no engine: every expectation here
 * is a figure that was approved or an arithmetic fact, so a failure is a real
 * failure and not a run of bad luck.
 *
 * IT CALLS THE REAL FUNCTIONS. The share's numerator is counted by
 * countFixturesUnderManager out of lib/rollover.ts -- the very function the
 * rollover calls, exported so that this file can put awkward fixtures through
 * it instead of through a second copy of its arithmetic. The amounts come
 * from lib/prizes.ts, which is the only copy of the table.
 *
 * WHAT IT DOES NOT COVER: the wiring. That the rollover actually puts this
 * number in the plan, that apply_rollover writes it to the row, and that
 * apply_ageing pays from it, are proved against the real schema by
 * sim/prizes-on-the-bench.ts.
 */
import {
  PAID_PLACES,
  PRIZE_BRONZE,
  TIER_SCALE,
  fullPrize,
  prizeAmount,
  prizeShare,
} from '../lib/prizes'
import { countFixturesUnderManager, type FixtureRow } from '../lib/rollover'

let failures = 0
let checks = 0

function ok(label: string, got: unknown, want: unknown) {
  checks++
  const same = JSON.stringify(got) === JSON.stringify(want)
  if (!same) failures++
  console.log(`  ${same ? 'ok  ' : 'FAIL'}  ${label.padEnd(58)} ${
    same ? JSON.stringify(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`)
}

// ---------------------------------------------------------------- the table

console.log('\nTHE TABLE — positions 1 to 20')

ok('twenty places are paid', PAID_PLACES, 20)
ok('the champions are unchanged', PRIZE_BRONZE[0], 40000)
ok('second is unchanged', PRIZE_BRONZE[1], 25000)
ok('third is unchanged', PRIZE_BRONZE[2], 15000)
ok('fourth is the new knee', PRIZE_BRONZE[3], 10000)
ok('twentieth', PRIZE_BRONZE[19], 1250)

ok('strictly decreasing, every step',
  PRIZE_BRONZE.every((v, i) => i === 0 || v < PRIZE_BRONZE[i - 1]), true)
ok('every figure is a multiple of 250',
  PRIZE_BRONZE.every((v) => v % 250 === 0), true)
/**
 * CONVEX FROM FOURTH DOWN: each gap no larger than the one above it. The top
 * three cannot be extended -- their gaps are -15,000 then -10,000, so
 * continuing them would flatten and then turn upwards -- which is why 4th is
 * set by hand and the taper is only claimed from there.
 */
const gaps = PRIZE_BRONZE.slice(3).map((v, i, a) => (i === 0 ? null : a[i - 1] - v))
  .filter((g): g is number => g !== null)
ok('the taper from 4th never steepens',
  gaps.every((g, i) => i === 0 || g <= gaps[i - 1]), true)

ok('a full league pot, Bronze', PRIZE_BRONZE.reduce((a, b) => a + b, 0), 149750)
ok('the top three alone used to be the whole pot', 40000 + 25000 + 15000, 80000)
ok('21st pays nothing', fullPrize(21, 'Bronze'), 0)
ok('0 and a negative place pay nothing',
  [fullPrize(0, 'Bronze'), fullPrize(-1, 'Bronze')], [0, 0])

console.log('\nTHE TIER SCALE — the approved figures, unchanged')
ok('Silver champions', fullPrize(1, 'Silver'), 100000)
ok('Silver second', fullPrize(2, 'Silver'), 62500)
ok('Silver third', fullPrize(3, 'Silver'), 37500)
ok('Gold champions', fullPrize(1, 'Gold'), 220000)
ok('Gold second', fullPrize(2, 'Gold'), 137500)
ok('Gold third', fullPrize(3, 'Gold'), 82500)
ok('an unknown tier is treated as Bronze', fullPrize(1, 'Wood'), 40000)
ok('so is a missing one', fullPrize(1, null), 40000)
ok('the scale itself is untouched',
  TIER_SCALE, { Bronze: 1, Silver: 2.5, Gold: 5.5, Platinum: 11.25, Elite: 22.5 })

// ---------------------------------------------------------------- the share

console.log('\nTHE SHARE — measured, zero, and never measured')

ok('a whole season', prizeShare(38, 38, true), 1)
ok('SIM: two fixtures missed', prizeShare(38, 36, false), 36 / 38)
ok('a takeover at half time', prizeShare(38, 19, false), 0.5)
ok('arrived after the last fixture', prizeShare(38, 0, false), 0)
ok('never picked a squad (0 is a measurement)', prizeShare(38, 0, true), 0)
ok('a club that completed nothing', prizeShare(0, 0, true), 0)
ok('clamped: a numerator bigger than the denominator', prizeShare(38, 40, true), 1)

/**
 * NULL IS NOT ZERO. A row written before 114, or a plan frozen by older code
 * and resumed, has no measurement on it at all. No share is guessed: the old
 * eligibility gate decides, in full or not at all, exactly as before.
 */
ok('legacy row, was eligible   -> paid in full', prizeShare(38, null, true), 1)
ok('legacy row, was not eligible -> paid nothing', prizeShare(38, null, false), 0)
ok('undefined is treated as null', prizeShare(38, undefined, true), 1)

// --------------------------------------------------------------- the amount

console.log('\nTHE AMOUNT — one rounding, at the end')

ok('SIM at 11th on 36/38', prizeAmount(11, 'Bronze', 36 / 38), 3553)
ok('a full share is the promised figure, to the coin',
  Array.from({ length: 20 }, (_, i) => prizeAmount(i + 1, 'Bronze', 1) === fullPrize(i + 1, 'Bronze'))
    .every(Boolean), true)
ok('and in every tier',
  Object.keys(TIER_SCALE).every((t) =>
    Array.from({ length: 20 }, (_, i) => prizeAmount(i + 1, t, 1) === fullPrize(i + 1, t)).every(Boolean)),
  true)
ok('a zero share pays nothing', prizeAmount(1, 'Elite', 0), 0)
ok('a negative share pays nothing, it does not take', prizeAmount(1, 'Elite', -1), 0)

/**
 * THE ORDER OF THE ROUNDING MATTERS, and this is the case that proves it.
 * Rounding the tier amount first and then applying the share gives 3,553 as
 * well at 11th Bronze, so a single example proves nothing. 14th in Platinum
 * on 36/38 does: round(2750 * 11.25) = 30,938, and 30938 * 36/38 rounds to
 * 29,310, while the one rounding at the end gives 29,309. A coin is a coin.
 */
const twoRoundings = Math.round(Math.round(2750 * 11.25) * (36 / 38))
ok('one rounding, 14th Platinum on 36/38', prizeAmount(14, 'Platinum', 36 / 38), 29309)
ok('rounding twice would differ, which is why it is not done', twoRoundings, 29310)

// -------------------------------------------------- counting the numerator

console.log('\nTHE NUMERATOR — counted from the fixtures, by the rollover-s own code')

const HUMAN = 'club-human'
const RIVAL = 'club-computer'
const DAY = 86_400_000
const KICK = Date.UTC(2026, 10, 23, 9, 0) // Mon 23 Nov 2026 09:00, round 1

/** 38 rounds, one a day, the human club at home and away by turns */
function season(): FixtureRow[] {
  return Array.from({ length: 38 }, (_, i) => ({
    home_club_id: i % 2 === 0 ? HUMAN : RIVAL,
    away_club_id: i % 2 === 0 ? RIVAL : HUMAN,
    match_date: new Date(KICK + i * DAY).toISOString(),
    started_at: new Date(KICK + i * DAY).toISOString(),
  }))
}

function clubs(squadAt: string | null, humanIsManaged = true) {
  return new Map([
    [HUMAN, { claimed_by: humanIsManaged ? 'mgr' : null, squad_selected_at: squadAt }],
    [RIVAL, { claimed_by: null, squad_selected_at: null }],
  ])
}

function count(rows: FixtureRow[], squadAt: string | null, managed = true) {
  return countFixturesUnderManager(rows, clubs(squadAt, managed)).get(HUMAN) ?? null
}

const beforeAll = new Date(KICK - DAY).toISOString()

ok('a whole season under one manager',
  count(season(), beforeAll), { played: 38, under: 38 })

ok('late registration: two kickoffs missed',
  count(season(), new Date(KICK + 2 * DAY).toISOString()), { played: 38, under: 36 })

ok('a takeover with 19 to play',
  count(season(), new Date(KICK + 19 * DAY).toISOString()), { played: 38, under: 19 })

ok('registered during the last fixture-s hour: nothing is credited',
  count(season(), new Date(KICK + 37 * DAY + 3_600_000).toISOString()),
  { played: 38, under: 0 })

ok('the squad went in at the very instant of a kickoff: that one counts',
  count(season(), new Date(KICK + 10 * DAY).toISOString()), { played: 38, under: 28 })

ok('never picked a squad: in the denominator, never in the numerator',
  count(season(), null), { played: 38, under: 0 })

ok('a computer club is not counted at all',
  count(season(), beforeAll, false), null)

ok('a club that completed nothing has no entry',
  count([], beforeAll), null)

/**
 * A DELAYED KICKOFF. Round 1 was due at 09:00 and the engine did not kick it
 * off until 14:00; the squad went in at 13:52. Judged on the real kickoff it
 * counts, and that is the fixture SIM would have been docked for if this read
 * match_date -- which is the whole reason it does not.
 */
const delayed = season()
delayed[0] = {
  ...delayed[0],
  match_date: new Date(KICK).toISOString(),
  started_at: new Date(KICK + 5 * 3_600_000).toISOString(),
}
ok('a delayed kickoff is judged on when it actually started',
  count(delayed, new Date(KICK + 4 * 3_600_000 + 52 * 60_000).toISOString()),
  { played: 38, under: 38 })
ok('and on match_date it would have been docked one',
  countFixturesUnderManager(
    delayed.map((m) => ({ ...m, started_at: null })),
    clubs(new Date(KICK + 4 * 3_600_000 + 52 * 60_000).toISOString()),
  ).get(HUMAN),
  { played: 38, under: 37 })

/**
 * FORFEITS. forfeit_fixture takes a fixture from scheduled straight to
 * completed without the engine, so started_at is null and the date it was due
 * is the only fact there is. It counts in BOTH halves: the league table has
 * already done played = played + 1 for it.
 */
const forfeits = season()
forfeits[1] = { ...forfeits[1], started_at: null }   // round 2, before the squad
forfeits[30] = { ...forfeits[30], started_at: null } // round 31, after it
ok('a forfeit before the squad went in: denominator only',
  count(forfeits, new Date(KICK + 2 * DAY).toISOString()), { played: 38, under: 36 })
ok('a forfeit after it: counted, like any other fixture',
  count(forfeits, beforeAll), { played: 38, under: 38 })

const allForfeit = season().map((m) => ({ ...m, started_at: null }))
ok('a season of nothing but forfeits still counts 38',
  count(allForfeit, beforeAll), { played: 38, under: 38 })

// ------------------------------------------------- end to end, by the coin

console.log('\nEND TO END — the figures reported to Ola on 26 November')

const sim = count(season(), new Date(KICK + 2 * DAY).toISOString())!
ok('SIM-s share, counted',
  prizeShare(sim.played, sim.under, false), 36 / 38)
ok('SIM-s prize at 11th in Bronze',
  prizeAmount(11, 'Bronze', prizeShare(sim.played, sim.under, false)), 3553)
ok('the hard gate would have paid him', prizeAmount(11, 'Bronze', prizeShare(38, null, false)), 0)
ok('paying him in full would have been', fullPrize(11, 'Bronze'), 3750)
ok('so proration costs 3,553 more than the gate and 197 less than in full',
  [3553 - 0, 3750 - 3553], [3553, 197])

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILED`} — ${checks} checks\n`)
process.exit(failures === 0 ? 0 : 1)
