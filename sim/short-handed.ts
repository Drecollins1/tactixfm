/**
 * Tactix FM — what a short-handed side costs, and what it must not cost
 * (chat 60)
 *
 *   npx --yes tsx sim/short-handed.ts
 *
 * Pure engine, no database, nothing written.
 *
 * WHY THIS EXISTS. lib/playMatch.ts rejects a Starting XI only below
 * MIN_PLAYERS = 3, and the engine counted bodies nowhere at all: avgRating
 * takes an AVERAGE, so a side of three played as well as a side of eleven.
 * Ola's policy stops the rollover topping an eleven back up, so a short side
 * has to be a real disadvantage or the policy rewards neglect.
 *
 * Ola asked for three things to be shown rather than assumed:
 *
 *   1. full-strength behaviour has not moved
 *   2. fewer men has the intended effect
 *   3. a red card is not charged for twice
 *
 * (1) is checked against the ACTUAL pre-change engine, kept beside this as
 * match-engine.before.ts, not against an argument about the code.
 */
import './env'
import {
  simulateMatch,
  shortHanded,
  TEN_MEN,
  FULL_SIDE,
  ENFORCE_SHORT_SIDES,
  type MatchState,
} from '../lib/engine/match-engine'
/**
 * THE PRE-CHANGE ENGINE, IF IT IS THERE.
 *
 * Sections 2 and 3 compare against the real old engine rather than an
 * argument about the code. The control is not kept in the repo -- a second
 * copy of a thousand lines would rot -- so recreate it when you want to
 * re-run the comparison:
 *
 *   git show <commit-before-chat-60>:lib/engine/match-engine.ts \
 *     > lib/engine/match-engine.before.ts
 *
 * Without it those two sections say so and are skipped; everything else
 * runs either way.
 *
 * Recorded when the change was made, with the control present:
 *   full strength      1200 / 1200 seeded matches bit-identical
 *   one red card       1162 / 1162 bit-identical
 *   two or more reds    38 matches moved, which is the intended change
 *
 * (A static import would make the control mandatory, and top-level await is
 * not available under tsx's CJS output, so this is a guarded require.)
 */
declare const require: (path: string) => unknown
let simulateBefore: typeof simulateMatch | null = null
try {
  simulateBefore = (require('../lib/engine/match-engine.before') as
    { simulateMatch: typeof simulateMatch }).simulateMatch
} catch {
  simulateBefore = null
}
import { FORMATION_XI, seedRandom } from './harness'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'


/**
 * THIS HARNESS TESTS THE ENFORCED PATH, so it needs the switch thrown.
 * Without it the engine is deliberately the one production runs today and
 * every assertion below would be measuring the wrong thing -- quietly.
 *   TACTIX_ENFORCE_SHORT_SIDES=1 npx --yes tsx <this file>
 */
if (!ENFORCE_SHORT_SIDES) {
  console.error('Run this with TACTIX_ENFORCE_SHORT_SIDES=1 -- it tests the enforced path.')
  process.exit(2)
}

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

const RUNS = 1200
/** standard error of a mean, so a difference can be called real or not */
const se = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length
  const v = xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)
  return Math.sqrt(v / xs.length)
}
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

function side(name: string, r: number, f: string, t: Tactic, n = 11, st = 1): Team {
  const slots = (FORMATION_XI[f] as Position[]).slice(0, n)
  return {
    name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => (
      { name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100 } as Player
    )),
  }
}

const blank = (reds: number) => (
  { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: reds, corners: 0 }
)

/**
 * A side that began the match a man down. There is no option for "start
 * with a red card", so the state a sending-off leaves behind is handed
 * straight to resumeFrom at minute one -- the stat the engine actually
 * reads. Possession is recalculated from the tactics, so the 50 is ignored.
 */
const withReds = (reds: number): MatchState => ({
  fromMinute: 1,
  events: [],
  homeScore: 0,
  awayScore: 0,
  stats: { home: blank(reds), away: blank(0) },
  htInjury: 0,
  halfTimeDone: false,
})

/**
 * One seeded series, as a fresh kick-off -- the path production takes.
 * Returns per-match goal difference for the FIRST side.
 */
function series(run: typeof simulateMatch, ourMen: number, seed: number): number[] {
  const out: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const restore = seedRandom(seed + i)
    const r = run(
      side('US', 70, '4-4-2', 'balanced', ourMen),
      side('THEM', 70, '4-4-2', 'balanced', 11),
    )
    restore()
    out.push(r.homeScore - r.awayScore)
  }
  return out
}

/**
 * The same, resumed from minute one with `reds` already shown to us. Both
 * sides of every red-card comparison go through this, so the resume path is
 * never the thing being measured.
 */
function seriesRed(
  run: typeof simulateMatch, ourMen: number, seed: number, reds: number,
): number[] {
  const out: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const restore = seedRandom(seed + i)
    const r = run(
      side('US', 70, '4-4-2', 'balanced', ourMen),
      side('THEM', 70, '4-4-2', 'balanced', 11),
      { resumeFrom: withReds(reds) },
    )
    restore()
    out.push(r.homeScore - r.awayScore)
  }
  return out
}

say(`SHORT-HANDED  ${RUNS} seeded matches per line, both sides rated 70, 4-4-2`)
say(`TEN_MEN = ${TEN_MEN}   FULL_SIDE = ${FULL_SIDE}`)

/* ------------------------------------------------------------------ 1 */
rule('1. THE FACTOR ITSELF')
say(`   men   factor`)
for (const n of [12, 11, 10, 9, 8, 7, 6, 3, 1, 0]) {
  say(`   ${String(n).padStart(3)}   ${shortHanded(n).toFixed(4)}`)
}
ok('a full side keeps everything', shortHanded(11) === 1.0, String(shortHanded(11)))
ok('more than eleven cannot help', shortHanded(12) === 1.0, String(shortHanded(12)))
ok('ten men is TEN_MEN exactly, as Ola tuned it in chat 41',
  shortHanded(10) === TEN_MEN, `${shortHanded(10)} vs ${TEN_MEN}`)
ok('nine men is NOT ten men charged twice over',
  Math.abs(shortHanded(9) - TEN_MEN * TEN_MEN) < 1e-12 && shortHanded(9) < shortHanded(10))
ok('it never goes negative or above one',
  [0, 1, 3, 7, 11, 25].every((n) => shortHanded(n) >= 0 && shortHanded(n) <= 1))
ok('it is monotonic: every man lost costs something',
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].every((n) => shortHanded(n) < shortHanded(n + 1)))
ok('rubbish input is treated as a full side rather than crashing',
  shortHanded(NaN) === 1.0 && shortHanded(Infinity) === 1.0)
ok(`at the proposed seven-man floor a side keeps ${(100 * shortHanded(7)).toFixed(0)}%`,
  shortHanded(7) > 0.2 && shortHanded(7) < 0.3, String(shortHanded(7)))

/* ------------------------------------------------------------------ 2 */
rule('2. FULL STRENGTH HAS NOT MOVED (against the pre-change engine)')
if (!simulateBefore) {
  say('   SKIPPED -- lib/engine/match-engine.before.ts is not present.')
  say('   See the note at the top of this file to recreate it.')
} else {
  const nowFull = series(simulateMatch, 11, 1000)
  const beforeFull = series(simulateBefore, 11, 1000)
  let identical = 0
  for (let i = 0; i < nowFull.length; i++) if (nowFull[i] === beforeFull[i]) identical++
  say(`   mean goal difference   before ${mean(beforeFull).toFixed(4)}`
    + `   now ${mean(nowFull).toFixed(4)}`)
  say(`   seeded matches giving an identical result   ${identical} / ${RUNS}`)
  ok('every full-strength match is bit-identical to the old engine',
    identical === RUNS, `${RUNS - identical} differed`)
}

/* ------------------------------------------------------------------ 3 */
rule('3. A RED CARD IS NOT CHARGED FOR TWICE')
/**
 * ONE red card must be untouched; a SECOND is the one thing that moves.
 *
 * The first version of this asserted bit-identity across the whole sample
 * and 15 of 1200 differed. They are the matches in which the side picked up
 * ANOTHER red while playing: the old engine charged 0.70 for any number of
 * sendings-off, so the second one was free. Splitting the sample by how many
 * reds the match finished with says exactly that, instead of leaving a
 * failure to be argued about.
 */
const redDetail = (run: typeof simulateMatch, seed: number) => {
  const out: { gd: number; reds: number }[] = []
  for (let i = 0; i < RUNS; i++) {
    const restore = seedRandom(seed + i)
    const r = run(
      side('US', 70, '4-4-2', 'balanced', 11),
      side('THEM', 70, '4-4-2', 'balanced', 11),
      { resumeFrom: withReds(1) },
    )
    restore()
    out.push({ gd: r.homeScore - r.awayScore, reds: r.stats.home.redCards })
  }
  return out
}
if (!simulateBefore) {
  say('   SKIPPED the before/after half -- no match-engine.before.ts present.')
} else {
  const beforeDetail = redDetail(simulateBefore, 2000)
  const nowDetail = redDetail(simulateMatch, 2000)
  const beforeRed = beforeDetail.map((x) => x.gd)
  const nowRed = nowDetail.map((x) => x.gd)
  say(`   eleven men, one red    before ${mean(beforeRed).toFixed(4)}`
    + `   now ${mean(nowRed).toFixed(4)}`)

  const oneOnly = nowDetail.map((_, i) => i).filter((i) => nowDetail[i].reds === 1)
  const twoPlus = nowDetail.map((_, i) => i).filter((i) => nowDetail[i].reds > 1)
  const sameWhereOne = oneOnly.filter((i) => nowRed[i] === beforeRed[i]).length
  const sameWhereTwo = twoPlus.filter((i) => nowRed[i] === beforeRed[i]).length
  say(`   finished with ONE red     ${oneOnly.length} matches,`
    + ` ${sameWhereOne} identical to the old engine`)
  say(`   finished with TWO or more ${twoPlus.length} matches,`
    + ` ${sameWhereTwo} identical`)
  ok('a single red card behaves exactly as it did before, every time',
    oneOnly.length > 0 && sameWhereOne === oneOnly.length,
    `${oneOnly.length - sameWhereOne} of ${oneOnly.length} differed`)
  ok('the only matches that moved are the ones with a SECOND sending-off',
    sameRedAccounted(nowRed, beforeRed, oneOnly),
    'a difference appeared outside the two-red matches')
  say('   -> so the 90 minutes after one red are untouched. A second red now')
  say('      costs a further 0.70; the old engine gave it away free.')
}

function sameRedAccounted(now: number[], before: number[], oneIdx: number[]): boolean {
  const oneSet = new Set(oneIdx)
  for (let i = 0; i < now.length; i++) {
    if (now[i] !== before[i] && oneSet.has(i)) return false
  }
  return true
}

// and the composition rule: eleven-minus-a-red IS ten men, not something worse
const tenMen = seriesRed(simulateMatch, 10, 3000, 0)
const elevenRedded = seriesRed(simulateMatch, 11, 3000, 1)
say(`   ten men on the sheet   ${mean(tenMen).toFixed(4)} +- ${se(tenMen).toFixed(4)}`)
say(`   eleven, one sent off   ${mean(elevenRedded).toFixed(4)} +- ${se(elevenRedded).toFixed(4)}`)
const gap = Math.abs(mean(tenMen) - mean(elevenRedded))
const tol = 2 * Math.sqrt(se(tenMen) ** 2 + se(elevenRedded) ** 2)
ok('ten men and eleven-with-a-red are the same side to the engine',
  gap < tol, `gap ${gap.toFixed(4)} against tolerance ${tol.toFixed(4)}`)
say('   (they are not seed-identical -- a red card also leaves a booking in the')
say('    event list, which moves the commentary -- so this is a means test)')

const twoReds = seriesRed(simulateMatch, 11, 4000, 2)
say(`   eleven, two sent off   ${mean(twoReds).toFixed(4)}`)
ok('a second red costs more than the first, which it did not before',
  mean(twoReds) < mean(elevenRedded), `${mean(twoReds)} vs ${mean(elevenRedded)}`)
say('   NOTE this is a deliberate change: the old engine charged 0.70 for any')
say('   number of reds, so a second sending-off was free. Flagged for review.')

/* ------------------------------------------------------------------ 4 */
rule('4. FEWER MEN HAS THE INTENDED EFFECT')
say('  men   goal diff   std err   vs eleven   real?')
say('  ---   ---------   -------   ---------   -----')
const full = series(simulateMatch, 11, 5000)
const fullMean = mean(full), fullSe = se(full)
const means: Record<number, number> = { 11: fullMean }
for (const n of [11, 10, 9, 8, 7]) {
  const s = n === 11 ? full : series(simulateMatch, n, 5000)
  const m = mean(s), e = se(s)
  means[n] = m
  const diff = m - fullMean
  const sigma = Math.abs(diff) / Math.sqrt(e * e + fullSe * fullSe)
  say(`  ${String(n).padStart(3)}   ${(m >= 0 ? '+' : '')}${m.toFixed(3).padStart(8)}`
    + `   ${e.toFixed(3).padStart(7)}`
    + `   ${(diff >= 0 ? '+' : '')}${diff.toFixed(3).padStart(9)}`
    + `   ${n === 11 ? '  --' : sigma.toFixed(1) + 'σ'}`)
}
ok('ten men is measurably worse than eleven', means[10] < means[11])
ok('and it gets worse all the way down',
  means[10] > means[9] && means[9] > means[8] && means[8] > means[7],
  JSON.stringify(means))
ok('a seven-man side is heavily beaten, not merely worse',
  means[7] < -1.0, `${means[7].toFixed(2)} goal difference`)
ok('the eleven-man control is still roughly even',
  Math.abs(means[11]) < 0.75, String(means[11]))

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
say('Nothing was written.')
if (fail) process.exit(1)
