/**
 * Tactix FM — naming the side that could not field a team (chat 60)
 *
 *   TACTIX_ENFORCE_SHORT_SIDES=1 npx --yes tsx sim/who-could-not-play.ts
 *
 * Pure functions. No database, nothing written.
 *
 * WHY THIS EXISTS SEPARATELY. The expensive mistake in the walkover is not
 * failing to notice a thin squad; it is NAMING THE WRONG SIDE. A 3-0
 * awarded the wrong way round is worse than leaving the fixture scheduled,
 * because it is silently wrong and it moves the table. And 'both' is the
 * difference between two clubs getting nothing and one getting three
 * points off the other.
 *
 * So the decision was pulled out of playMatch into sideThatCannotPlay(),
 * which touches no database, and every combination of the two squads is
 * checked here.
 */
import './env'
import {
  sideThatCannotPlay, squadProblem, isEligible, ENFORCE_MINIMUM_SIDE,
} from '../lib/playMatch'
import { awardedFrom, standingFor } from '../lib/forfeit'

if (!ENFORCE_MINIMUM_SIDE) {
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

type P = Record<string, unknown>

/**
 * A squad of `fit` available men plus `hurt` injured ones, with `keepers`
 * goalkeepers among the fit. The keeper is first, as a real XI is read.
 */
function squad(fit: number, keepers = 1, hurt = 0): P[] {
  const out: P[] = []
  for (let i = 0; i < fit; i++) {
    out.push({
      id: `fit-${i}`, name: `fit-${i}`,
      position: i < keepers ? 'GK' : 'MF',
      overall_rating: 70, injured_for: 0, club_id: 'c',
    })
  }
  for (let i = 0; i < hurt; i++) {
    out.push({
      id: `hurt-${i}`, name: `hurt-${i}`,
      // deliberately keepers: an injured goalkeeper must not satisfy the
      // one-keeper rule, which is the fiddliest case in the whole thing
      position: 'GK',
      overall_rating: 70, injured_for: 3, club_id: 'c',
    })
  }
  return out
}

const decide = (h: P[], a: P[]) =>
  sideThatCannotPlay(
    { name: 'Home FC', players: h as never },
    { name: 'Away FC', players: a as never },
  )

say('WHO COULD NOT PLAY')
say(`ENFORCE_MINIMUM_SIDE = ${ENFORCE_MINIMUM_SIDE}`)

/* ------------------------------------------------------------------- 1 */
rule('1. A LEGAL SIDE IS A LEGAL SIDE')
for (const n of [7, 8, 9, 10, 11]) {
  ok(`${n} eligible men with one keeper can play`, decide(squad(n), squad(11)) === null)
}
ok('and so can both at once', decide(squad(7), squad(7)) === null)

/* ------------------------------------------------------------------- 2 */
rule('2. ONE SIDE SHORT: THE RIGHT ONE IS NAMED')
const homeShort = decide(squad(6), squad(11))
say(`   home 6, away 11 -> ${JSON.stringify(homeShort)}`)
ok('home is named', homeShort?.side === 'home', String(homeShort?.side))
ok('and the reason names the club, so the alert is readable',
  Boolean(homeShort?.why.includes('Home FC')), homeShort?.why)
ok('and does NOT name the club that was fine',
  !homeShort?.why.includes('Away FC'), homeShort?.why)

const awayShort = decide(squad(11), squad(6))
say(`   home 11, away 6 -> ${JSON.stringify(awayShort)}`)
ok('away is named', awayShort?.side === 'away', String(awayShort?.side))
ok('THE SIDES ARE NOT SWAPPED, which is the whole point of this file',
  homeShort?.side === 'home' && awayShort?.side === 'away')

/* ------------------------------------------------------------------- 3 */
rule('3. BOTH SIDES SHORT: BOTH ARE NAMED')
const neither = decide(squad(4), squad(5))
say(`   home 4, away 5 -> ${JSON.stringify(neither)}`)
ok('the answer is both, not whichever was looked at first',
  neither?.side === 'both', String(neither?.side))
ok('and both clubs are in the reason',
  Boolean(neither?.why.includes('Home FC') && neither?.why.includes('Away FC')),
  neither?.why)
say('   -> which is what resolve_forfeit(match, \'both\') is for: no points')
say('      to either, counted as played, and never shown as a draw.')

/* ------------------------------------------------------------------- 4 */
rule('4. EVERY COMBINATION FROM 0 TO 12 MEN A SIDE')
/**
 * 169 fixtures, and the expected answer worked out independently of the
 * function under test -- from the rule itself, not from the code.
 */
let wrong = 0
for (let h = 0; h <= 12; h++) {
  for (let a = 0; a <= 12; a++) {
    const hBad = h < 7 || h > 11
    const aBad = a < 7 || a > 11
    const want = !hBad && !aBad ? null : hBad && aBad ? 'both' : hBad ? 'home' : 'away'
    const got = decide(squad(h), squad(a))?.side ?? null
    if (got !== want) {
      wrong++
      if (wrong <= 5) say(`   home ${h}, away ${a}: wanted ${want}, got ${got}`)
    }
  }
}
say(`   169 fixtures, ${169 - wrong} right`)
ok('every one of them names the right side', wrong === 0, `${wrong} wrong`)

/* ------------------------------------------------------------------- 5 */
rule('5. AN INJURED MAN IS NOT A MAN')
/**
 * Ola: "Players unavailable through injury are ineligible. Distinguish
 * that from low freshness."
 */
const thinWithInjuries = decide(squad(6, 1, 5), squad(11))
say(`   home: 6 fit + 5 injured = 11 on the sheet -> ${JSON.stringify(thinWithInjuries?.side)}`)
ok('eleven names on the sheet with six fit men cannot play',
  thinWithInjuries?.side === 'home')
ok('and the reason says how many are injured, so the manager knows why',
  Boolean(thinWithInjuries?.why.includes('injured')), thinWithInjuries?.why)

ok('seven fit and four injured CAN play', decide(squad(7, 1, 4), squad(11)) === null)
ok('an exhausted man is still a man',
  isEligible({ injured_for: 0, freshness: 0 }))
ok('an injured one is not', !isEligible({ injured_for: 1, freshness: 100 }))

/* ------------------------------------------------------------------- 6 */
rule('6. EXACTLY ONE GOALKEEPER, AND AN INJURED ONE DOES NOT COUNT')
ok('no keeper among eleven fit men cannot play',
  decide(squad(11, 0), squad(11))?.side === 'home')
ok('two keepers cannot play either',
  decide(squad(11, 2), squad(11))?.side === 'home')
ok('AN INJURED KEEPER DOES NOT SATISFY THE RULE',
  decide(squad(11, 0, 1), squad(11))?.side === 'home')
say('   -> the ten fit outfielders plus an injured keeper is ten eligible')
say('      men and no goalkeeper, so it fails on both counts at once.')
say('   -> BEFORE ACTIVATION the squad page must make these two')
say('      unselectable. A manager with the players should never lose a')
say('      fixture over the shape of his eleven; a forfeit should only ever')
say('      follow from genuinely not having seven fit men.')

/* ------------------------------------------------------------------- 7 */
rule('7. THE REASON IS A SENTENCE A MANAGER CAN READ')
for (const [label, s] of [
  ['5 fit', squad(5)],
  ['5 fit, 6 injured', squad(5, 1, 6)],
  ['11 fit, no keeper', squad(11, 0)],
  ['11 fit, two keepers', squad(11, 2)],
  ['12 fit', squad(12)],
] as const) {
  const why = squadProblem('Da Newbreed FC', s as never)
  say(`   ${label.padEnd(18)} ${why}`)
  ok(`   "${label}" says something, ending in a full stop`,
    Boolean(why && why.endsWith('.')), String(why))
}

/* ------------------------------------------------------------------- 8 */
rule('8. AND THE RESULT THAT FOLLOWS FROM IT')
/**
 * The two halves joined up: the side named here is the side the award is
 * computed against. Getting this pair wrong is the failure mode the whole
 * file is about, so it is asserted rather than assumed.
 */
for (const [h, a, side, score] of [
  [6, 11, 'home', '0-3'],
  [11, 6, 'away', '3-0'],
  [6, 6, 'both', '0-0'],
] as const) {
  const got = decide(squad(h), squad(a))!
  const award = awardedFrom(got.side, { home: 0, away: 0 })
  say(`   home ${h}, away ${a}  ->  ${got.side.padEnd(5)}  ${award.home}-${award.away}`
    + `   home takes ${standingFor(got.side, true, award)},`
    + ` away takes ${standingFor(got.side, false, award)}`)
  ok(`   ${side} short is awarded ${score}`,
    got.side === side && `${award.home}-${award.away}` === score)
}
ok('a double forfeit is neither club\'s win, loss OR draw',
  standingFor('both', true, { home: 0, away: 0 }) === 'forfeit'
  && standingFor('both', false, { home: 0, away: 0 }) === 'forfeit')

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
say('Nothing was written.')
if (fail) process.exit(1)
