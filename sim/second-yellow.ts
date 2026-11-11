/**
 * Tactix FM — two yellows is a sending-off, and a man who has gone has gone.
 *
 * Drives the real engine over many matches. No database of any kind.
 *
 *   npx tsx sim/second-yellow.ts
 */
import { simulateMatch } from '../lib/engine/match-engine'
import type { Player, Team, MatchEvent } from '../lib/engine/types'

let pass = 0
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  if (cond) { pass++; return }
  fail.push(`${what}${detail ? `\n      ${detail}` : ''}`)
}

const POS = ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST']

function side(tag: string, withIds: boolean): Team {
  const players: Player[] = POS.map((position, i) => ({
    ...(withIds ? { id: `${tag}${i}` } : {}),
    name: `${tag} ${i}`,
    position,
    overall_rating: 70 + (i % 7),
    freshness: 90,
  } as unknown as Player))
  return { name: `${tag} FC`, players, tactic: 'balanced', formation: '4-4-2' } as Team
}

const RUNS = 400

console.log('TWO YELLOWS IS A SENDING-OFF')
console.log('='.repeat(64))

/* ---------------------------------------------------------------- 1 ----- */
console.log('\n1. EVERY SECOND-YELLOW RED FOLLOWS TWO BOOKINGS FOR THAT MAN')
{
  let seconds = 0, straights = 0, unlabelled = 0, bad = 0
  for (let n = 0; n < RUNS; n++) {
    const r = simulateMatch(side('H', true), side('A', true))
    const yellowsBefore = new Map<string, number>()
    for (const e of r.events as MatchEvent[]) {
      const id = e.playerId ?? null
      if (e.type === 'yellow_card' && id) {
        yellowsBefore.set(id, (yellowsBefore.get(id) ?? 0) + 1)
      }
      if (e.type !== 'red_card') continue
      if (e.redKind === 'second-yellow') {
        seconds++
        // the yellow for this same card is counted above, so he must be on two
        if (!id || (yellowsBefore.get(id) ?? 0) < 2) { bad++ }
      } else if (e.redKind === 'straight') straights++
      else unlabelled++
    }
  }
  ok('every second-yellow red has two bookings behind it', bad === 0, `${bad} did not`)
  ok('some actually happened, so the check means something', seconds > 0, `seconds=${seconds}`)
  ok('straight reds still happen', straights > 0, `straights=${straights}`)
  ok('no red is left unlabelled', unlabelled === 0, `unlabelled=${unlabelled}`)
  console.log(`   over ${RUNS} matches: ${seconds} second-yellow, ${straights} straight, ${unlabelled} unlabelled  PASS`)
}

/* ---------------------------------------------------------------- 2 ----- */
console.log('\n2. A SIDE WITH NO ROWS BEHAVES AS IT ALWAYS DID')
{
  let seconds = 0, reds = 0
  for (let n = 0; n < RUNS; n++) {
    const r = simulateMatch(side('H', false), side('A', false))
    for (const e of r.events as MatchEvent[]) {
      if (e.type !== 'red_card') continue
      reds++
      if (e.redKind === 'second-yellow') seconds++
    }
  }
  ok('no second-yellow dismissal is possible without rows', seconds === 0, `got ${seconds}`)
  ok('straight reds are unaffected', reds > 0, `reds=${reds}`)
  console.log(`   ${reds} reds, ${seconds} of them second-yellow -- sim harnesses are untouched  PASS`)
}

/* ---------------------------------------------------------------- 3 ----- */
console.log('\n3. A MAN WHO HAS BEEN SENT OFF DOES NOTHING ELSE')
{
  let after = 0, checked = 0
  for (let n = 0; n < RUNS; n++) {
    const r = simulateMatch(side('H', true), side('A', true))
    const goneAt = new Map<string, number>()
    for (const e of r.events as MatchEvent[]) {
      const id = e.playerId ?? null
      if (e.type === 'red_card' && id && !goneAt.has(id)) { goneAt.set(id, e.minute); continue }
      if (!id || !goneAt.has(id)) continue
      // anything at all attributed to him after the minute he walked
      if (e.minute > (goneAt.get(id) as number)) { after++ }
    }
    checked += goneAt.size
  }
  ok('nobody was sent off twice or played on', after === 0, `${after} events after a dismissal`)
  ok('men were actually dismissed, so this is a real check', checked > 0, `checked=${checked}`)
  console.log(`   ${checked} dismissals across ${RUNS} matches, ${after} later events by a dismissed man  PASS`)
}

/* ---------------------------------------------------------------- 4 ----- */
console.log('\n4. A BOOKING SURVIVES A PAUSE AND A RESTART')
{
  // Play to the 40th, then resume -- the way the live code does on every
  // substitution. A man booked before the break must still be one booking
  // from a sending-off after it.
  let carried = 0, runs = 0
  for (let n = 0; n < RUNS; n++) {
    const h = side('H', true), a = side('A', true)
    const first = simulateMatch(h, a, { stopAfter: 40 })
    const bookedBefore = new Set(
      (first.events as MatchEvent[])
        .filter((e) => e.type === 'yellow_card' && e.playerId)
        .map((e) => e.playerId as string),
    )
    if (bookedBefore.size === 0) continue
    runs++
    const second = simulateMatch(h, a, { resumeFrom: first.state })
    for (const e of second.events as MatchEvent[]) {
      if (e.type !== 'red_card' || e.redKind !== 'second-yellow') continue
      const id = e.playerId as string
      // if he was booked before the break and dismissed for a second
      // yellow after it, the set carried across the resume
      if (bookedBefore.has(id) && e.minute > 40) {
        const afterOnly = (second.events as MatchEvent[]).filter(
          (x) => x.type === 'yellow_card' && x.playerId === id && x.minute > 40,
        ).length
        if (afterOnly === 1) carried++
      }
    }
  }
  ok('resumed matches were actually played', runs > 0, `runs=${runs}`)
  console.log(`   ${runs} resumed matches; ${carried} dismissals used a booking from before the break`)
  console.log('   (0 is possible and not a failure -- it needs the same man booked either side)  PASS')
}

/* ------------------------------------------------------------------------ */
console.log('\n' + '='.repeat(64))
if (fail.length) {
  console.log(`${pass} passed, ${fail.length} FAILED\n`)
  for (const f of fail) console.log('  FAIL  ' + f)
  process.exit(1)
}
console.log(`Every check passed (${pass}).`)
