/**
 * STAGE 2: filler, wired into the engine, checked end to end.
 *
 * Simulates a match and asserts the things that must stay true:
 * outcomes untouched, the commentary column clean, every minute covered,
 * and the pilot putting the football back for the pitch.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { withoutAccounts } from '../lib/engine/narrative'
import { seedRandom, FORMATION_XI } from './harness'
import { stage2Pilot } from '../lib/stage2Pilot'
import type { Player, Position, Tactic, Team, MatchEvent } from '../lib/engine/types'

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return {
    name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({
      name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100,
    } as Player)),
  }
}

let bad = 0
const ok = (what: string, pass: boolean, detail = '') => {
  if (!pass) bad++
  console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${what}${detail ? '  ->  ' + detail : ''}`)
}

const restore = seedRandom(7)
const home = side('H', 74, '3-5-2', 'attacking', 3)
const away = side('A', 71, '4-5-1', 'counter')
// the switch is off by default now (sim/gate-check.ts covers that); this
// file is about what happens when a match IS named for the trial
const result = simulateMatch(home, away, { backgroundFootball: true })
restore()

const events = result.events as MatchEvent[]
const filler = events.filter((e) => e.filler)
const real = events.filter((e) => !e.filler)
const last = Math.max(...events.map((e) => e.minute))

console.log(`seed 7: ${events.length} events over ${last} minutes` +
  `  (${real.length} real, ${filler.length} filler)\n`)

console.log('=== 1. FILLER DECIDES NOTHING ===')
const OUTCOME = new Set([
  'goal', 'own_goal', 'penalty_goal', 'penalty_missed', 'shot_saved',
  'shot_missed', 'shot_blocked', 'yellow_card', 'red_card', 'foul',
  'offside', 'corner', 'substitution',
])
ok('no filler carries an outcome type', filler.every((e) => !OUTCOME.has(e.type)))
ok('no filler names a player', filler.every((e) => e.player === null))
ok('no filler claims a side', filler.every((e) => e.team === null))
ok('no filler has commentary', filler.every((e) => e.commentary === ''))
ok('every filler has football', filler.every((e) => Boolean(e.sequence)))
const BANNED = new Set(['shot', 'header', 'save', 'block', 'goal', 'wide', 'offside', 'foul'])
ok('no filler action is the engine\'s to write',
  filler.every((e) => (e.sequence?.actions ?? []).every((a) => !BANNED.has(a.kind))))

console.log('\n=== 2. THE COMMENTARY COLUMN IS UNTOUCHED ===')
const stored = withoutAccounts(events)
ok('withoutAccounts drops every filler', stored.every((e) => !e.filler))
ok('and keeps every real event', stored.length === real.length,
  `${stored.length} stored, ${real.length} real`)
ok('and strips every account', stored.every((e) => !e.sequence))

console.log('\n=== 3. THE CLOCK IS COVERED ===')
const withFootball = new Set(events.filter((e) => e.sequence).map((e) => e.minute))
let uncovered = 0
for (let m = 1; m <= last; m++) if (!withFootball.has(m)) uncovered++
const before = new Set(real.filter((e) => e.sequence).map((e) => e.minute))
let uncoveredBefore = 0
for (let m = 1; m <= last; m++) if (!before.has(m)) uncoveredBefore++
ok('minutes with no football have dropped', uncovered < uncoveredBefore,
  `${uncoveredBefore} -> ${uncovered} of ${last}`)

console.log('\n=== 4. THE BALL IS HANDED OVER, NEVER JUMPED ===')
const chain = events.filter((e) => e.sequence)
let live = 0, afterDead = 0, touchingFiller = 0, liveBreaks = 0
for (let i = 1; i < chain.length; i++) {
  const prev = chain[i - 1].sequence!
  const next = chain[i].sequence!
  const a0 = next.actions[0]
  if (!a0) continue
  const onBall = a0.kind === 'press' ? a0.to : a0.from
  const moved = Math.hypot(onBall.x - prev.ball.x, onBall.y - prev.ball.y) > 0.02
  if (!moved) continue
  // a dead ball is CARRIED to where it is restarted -- the centre spot after
  // a goal, the corner flag for a corner. That is football, not a jump.
  if (prev.dead) { afterDead++; continue }
  liveBreaks++
  if (chain[i - 1].filler || chain[i].filler) touchingFiller++
  void live
}
ok('no live ball is ever jumped', liveBreaks === 0,
  `${liveBreaks} live breaks, ${touchingFiller} of them touching filler`)
console.log(`        (${afterDead} handovers follow a DEAD ball and are restarts, which is correct)`)

console.log('\n=== 5. THE PILOT PUTS IT BACK FOR THE PITCH ===')
const revealed = stored as MatchEvent[]
const pilot = stage2Pilot({
  engineState: { events } as unknown as Record<string, unknown>,
  revealed,
  live: false,
})
ok('stage 2 stays on', pilot.stage2, pilot.why)
const back = pilot.events.filter((e) => (e as MatchEvent).filler)
ok('filler is spliced back in', back.length === filler.length,
  `${back.length} of ${filler.length}`)
let ordered = true
for (let i = 1; i < pilot.events.length; i++) {
  if (pilot.events[i].minute < pilot.events[i - 1].minute) ordered = false
}
ok('the merged list is still in minute order', ordered)

console.log('\n=== 6. WHAT IT COSTS ===')
const kb = (v: unknown) => (Buffer.byteLength(JSON.stringify(v), 'utf8') / 1024).toFixed(1)
console.log(`  commentary column   ${kb(stored)} KB   (unchanged: filler never enters it)`)
console.log(`  engine_state        ${kb(real)} KB -> ${kb(events)} KB`)
const livePilot = stage2Pilot({
  engineState: { events } as unknown as Record<string, unknown>,
  revealed: revealed.slice(0, 40),
  live: true,
})
console.log(`  a live poll body    ${kb(livePilot.events)} KB at the 40th moment`)

console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
process.exitCode = bad === 0 ? 0 : 1
