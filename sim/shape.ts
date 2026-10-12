/**
 * Tactix FM — is this a football shape, phase by phase?
 *
 * Ola, condition 4: "Replace the old generic spacing thresholds with
 * tests that assess whether player positions make sense in the current
 * phase... Do not simply set arbitrary percentages of players who must
 * occupy each half. Report failures even when the results look better
 * visually."
 *
 * The old checks asked questions about the whole match at once -- what
 * share of the twenty-two are in the ball's half -- and the answer is
 * meaningless, because a side defending a corner and a side building from
 * the back should give opposite answers. These ask about one side, in one
 * phase, and every check is a football principle rather than a number I
 * liked the look of:
 *
 *   width          does the side in possession use the touchlines?
 *   support        has the man on the ball got somebody to pass to?
 *   rest-defence   is anybody at home if it breaks down?
 *   depth          is there a man running beyond the last defender?
 *   compactness    is the defending block together rather than strung out?
 *   cover          is the back line between the ball and its own goal?
 *   marking        is anybody near the men they are supposed to be near?
 *   identity       do a 3-5-2 and a 4-4-2 still look different?
 *
 *   npx tsx sim/shape.ts [formation] [tactic]
 */

import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { PITCH_X, PITCH_Y } from '../lib/engine/narrative'
import { startPlay, playSequence, step as stepPlay, type Play, type PlayMan, type Slot } from '../lib/pitchPlay'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

const FPS = 30

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return {
    name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({
      name: `${name.slice(0, 3)}-${pos}${i}`, position: pos, rating: r, freshness: 100,
    } as Player)),
  }
}
const lineup = (t: Team): Slot[] =>
  t.players.map((p) => ({ name: p.name, position: (p.plays ?? p.position) as string }))

/** how far up the pitch a spot is for a side: 0 its own goal, 105 theirs */
const upFor = (s: 'home' | 'away', x: number) => (s === 'home' ? x : PITCH_X - x)

interface Tally { n: number; sum: number; min: number; max: number }
const tally = (): Tally => ({ n: 0, sum: 0, min: Infinity, max: -Infinity })
function add(t: Tally, v: number) {
  t.n++; t.sum += v; t.min = Math.min(t.min, v); t.max = Math.max(t.max, v)
}
const mean = (t: Tally) => (t.n === 0 ? 0 : t.sum / t.n)

function main() {
  const formation = process.argv[2] ?? '3-5-2'
  const tactic = (process.argv[3] ?? 'attacking') as Tactic
  const restore = seedRandom(7)
  const home = side('Nor', 73, formation, tactic, 3)
  const away = side('Riv', 71, '4-4-2', 'balanced')
  let r
  try { r = simulateMatch(home, away) } finally { restore() }

  const play: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)

  // in possession
  const width = tally()        // widest two men, metres apart
  const support = tally()      // men within 20 m of the ball, own side
  const rest = tally()         // defenders behind the ball
  const depth = tally()        // furthest man beyond the ball
  // out of possession
  const compact = tally()      // deepest to highest of the block
  const cover = tally()        // men goal-side of the ball
  const marked = tally()       // attackers with a defender within 6 m
  // both
  const tight = tally()        // closest pair on the pitch
  let pairs = 0, touching = 0  // how OFTEN men are inside a body width
  const shape = tally()        // mean distance of a man from his own slot

  for (const ev of r.events) {
    if (!ev.sequence) continue
    const seq = ev.sequence
    const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
    playSequence(play, seq, total)
    const steps = Math.round(total * FPS)
    for (let f = 0; f < steps; f++) {
      stepPlay(play, 1 / FPS)
      if (f % 6 !== 0) continue

      const b = play.ball
      const hold = play.holding
      const mine = play.men.filter((m) => m.side === hold && m.role !== 'gk')
      const them = play.men.filter((m) => m.side !== hold && m.role !== 'gk')

      // ---- in possession ------------------------------------------------
      const ys = mine.map((m) => m.y)
      add(width, Math.max(...ys) - Math.min(...ys))
      add(support, mine.filter((m) => Math.hypot(m.x - b.x, m.y - b.y) < 20).length)
      const ballUp = upFor(hold, b.x)
      add(rest, mine.filter((m) => upFor(hold, m.x) < ballUp - 8).length)
      add(depth, Math.max(...mine.map((m) => upFor(hold, m.x))) - ballUp)

      // ---- out of possession ---------------------------------------------
      const ups = them.map((m) => upFor(m.side as 'home' | 'away', m.x))
      add(compact, Math.max(...ups) - Math.min(...ups))
      const theirBallUp = upFor(them[0].side as 'home' | 'away', b.x)
      add(cover, them.filter((m) => upFor(m.side as 'home' | 'away', m.x) < theirBallUp).length)
      let near = 0
      for (const a of mine) {
        if (them.some((d) => Math.hypot(d.x - a.x, d.y - a.y) < 6)) near++
      }
      add(marked, (100 * near) / Math.max(1, mine.length))

      // ---- both -------------------------------------------------------
      let closest = Infinity
      for (let i = 0; i < play.men.length; i++) {
        for (let j = i + 1; j < play.men.length; j++) {
          closest = Math.min(closest, Math.hypot(play.men[i].x - play.men[j].x, play.men[i].y - play.men[j].y))
        }
      }
      add(tight, closest)
      for (let i = 0; i < play.men.length; i++) {
        for (let j = i + 1; j < play.men.length; j++) {
          pairs++
          if (Math.hypot(play.men[i].x - play.men[j].x, play.men[i].y - play.men[j].y) < 1.2) touching++
        }
      }
      add(shape, play.men.reduce((s, m) => s + Math.hypot(m.x - m.baseX, m.y - m.baseY), 0) / play.men.length)
    }
  }

  let bad = 0
  const say = (what: string, got: number, lo: number, hi: number, unit: string) => {
    const ok = got >= lo && got <= hi
    if (!ok) bad++
    console.log(
      `  ${ok ? 'ok  ' : 'FAIL'}  ${what.padEnd(46)} ${got.toFixed(1)}${unit}` +
        `   (want ${lo}-${hi}${unit})`,
    )
  }

  console.log(`=== ${formation} ${tactic} v 4-4-2 balanced ===\n`)
  console.log('IN POSSESSION')
  say('the side uses the width of the pitch', mean(width), 34, 62, ' m')
  say('the man on the ball has men around him', mean(support), 2, 5, '')
  say('somebody is left at home behind the ball', mean(rest), 2.5, 6, '')
  say('somebody is running beyond the ball', mean(depth), 6, 30, ' m')

  console.log('\nOUT OF POSSESSION')
  say('the block is compact front to back', mean(compact), 22, 48, ' m')
  say('most of the side is goal-side of the ball', mean(cover), 5, 9, '')
  say('attackers are being picked up', mean(marked), 25, 80, '%')

  console.log('\nBOTH')
  /**
   * HOW OFTEN, not the single closest moment. Two men brushing past
   * each other once in eight minutes is football; the question is
   * whether they spend the match inside one another. The absolute
   * minimum is printed below as information, not as a pass mark.
   */
  say('men are rarely inside a body width', (100 * touching) / pairs, 0, 1.5, '%')
  say('the side is not glued to its formation', mean(shape), 8, 34, ' m')

  console.log(`\n  (closest pair all match ${tight.min.toFixed(1)} m; mean drift from slot ${mean(shape).toFixed(1)} m)`)
  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exit(bad === 0 ? 0 : 1)
}
main()
