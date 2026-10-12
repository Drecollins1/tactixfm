/**
 * Tactix FM — the five situations, every man accounted for
 *
 * Ola asked for an organised attack near the box, a side defending its
 * box, a turnover into a counter, a wide attack, and a sustained passage
 * where the off-ball men must keep adjusting -- found in the replay's own
 * seed 7 rather than matched to timestamps from a recording that no
 * longer exists.
 *
 * For each, all twenty-two are printed with the thing that matters:
 * WHY he is where he is. A man with no reason, standing close to a
 * team-mate, is the 5.7% worth arguing about; a man marking somebody, or
 * holding a line, or stood forty metres from the ball keeping his shape,
 * is football.
 *
 *   npx tsx sim/five.ts [seed]
 */

import './env'
import { buildReplay, lineupOf } from '../lib/replayMatch'
import { PITCH_X, PITCH_Y } from '../lib/engine/narrative'
import {
  startPlay, playSequence, step as stepPlay, offsideLine,
  type Play, type PlayMan,
} from '../lib/pitchPlay'
import type { MatchEvent } from '../lib/engine/types'

const FPS = 30
const seed = Number(process.argv[2] ?? 7)
const m = buildReplay(seed)

const upFor = (s: string, x: number) => (s === 'home' ? x : PITCH_X - x)

/** why is he standing where he is? */
function reasonFor(play: Play, p: PlayMan, named: Set<string>): string {
  const ball = Math.hypot(p.x - play.ball.x, p.y - play.ball.y)
  if (named.has(p.name)) return 'IN THE ACTION'
  const foe = play.men
    .filter((o) => o.side !== p.side && o.role !== 'gk')
    .map((o) => ({ o, d: Math.hypot(o.x - p.x, o.y - p.y) }))
    .sort((a, b) => a.d - b.d)[0]
  const mate = play.men
    .filter((o) => o !== p && o.side === p.side)
    .reduce((best, o) => Math.min(best, Math.hypot(o.x - p.x, o.y - p.y)), Infinity)
  /**
   * MOVING MEANS MOVING. This asked only whether his target was more
   * than a metre and a half away, so a man travelling at 3.5 m/s who
   * happened to be near his target was filed as idle -- all three of the
   * men this flagged in the penalty-area trace were doing 2 to 3.5 m/s.
   */
  const moving = Math.hypot(p.goX - p.x, p.goY - p.y) > 1.5 || p.speed > 1

  if (p.role === 'gk') return 'keeping goal'
  if (foe && foe.d < 7) return `marking ${foe.o.name} at ${foe.d.toFixed(0)}m`
  if (ball < 12) return 'closing the ball'
  if ((p.role === 'cb' || p.role === 'wb') && !moving) return 'holding the line'
  if (moving) return 'moving into position'
  if (mate > 10) return `holding shape, ball ${ball.toFixed(0)}m away`
  return 'NO REASON — close to a team-mate, idle'
}

function look(play: Play, title: string, ev: MatchEvent) {
  const act = play.actions[Math.min(play.at, play.actions.length - 1)]
  const named = new Set([act?.actor, act?.target].filter(Boolean) as string[])
  console.log(`\n=== ${title} ===`)
  console.log(`  minute ${ev.minute}'  ${ev.type}  —  ${ev.commentary}`)
  console.log(`  ball (${play.ball.x.toFixed(0)},${play.ball.y.toFixed(0)})  ` +
    `${play.holding} on it  ·  action: ${act?.kind} by ${act?.actor}`)
  console.log(`  offside line (second-last opponent): ${offsideLine(play, play.holding).toFixed(0)} m upfield`)

  let unexplained = 0
  for (const s of ['home', 'away'] as const) {
    const tag = s === play.holding ? 'ATTACKING' : 'DEFENDING'
    console.log(`  ${s} (${tag})`)
    for (const p of play.men.filter((x) => x.side === s)
      .sort((a, b) => a.role.localeCompare(b.role) || a.roleIndex - b.roleIndex)) {
      const why = reasonFor(play, p, named)
      if (why.startsWith('NO REASON')) unexplained++
      console.log(
        `    ${(p.role + (p.roleOf > 1 ? p.roleIndex : '')).padEnd(4)} ${p.position.padEnd(4)}` +
        ` (${p.x.toFixed(0).padStart(3)},${p.y.toFixed(0).padStart(2)})` +
        ` ${p.speed.toFixed(1)}m/s  ${why}`)
    }
  }
  console.log(`  >>> men with no football reason to be there: ${unexplained} of 22`)
  return unexplained
}

function main() {
  const play: Play = startPlay(lineupOf(m.home), lineupOf(m.away), m.home.tactic!, m.away.tactic!)

  // what each situation looks like, as a test on the account
  const wanted: { title: string; at: number; pick: (e: MatchEvent) => boolean }[] = [
    { title: '1. AN ORGANISED ATTACK NEAR THE PENALTY AREA', at: 0.75,
      pick: (e) => ['shot_saved', 'shot_blocked'].includes(e.type) },
    { title: '2. A SIDE DEFENDING ITS PENALTY AREA', at: 0.9,
      pick: (e) => e.type === 'corner' },
    { title: '3. A TURNOVER INTO A COUNTERATTACK', at: 0.55,
      pick: (e) => (e.sequence?.actions ?? []).some((a) => a.kind === 'recover') },
    { title: '4. A WIDE ATTACK WITH SUPPORT AND RUNS', at: 0.72,
      pick: (e) => (e.sequence?.actions ?? []).some((a) => a.kind === 'cross') },
    { title: '5. A SUSTAINED PASSAGE, OFF-BALL MEN ADJUSTING', at: 0.5,
      pick: (e) => (e.sequence?.actions ?? []).length >= 7 },
  ]
  const targets = wanted.map((w) => ({ ...w, ev: m.beats.find((b) => w.pick(b.ev))?.ev }))

  let bad = 0
  for (const b of m.beats) {
    const seq = b.ev.sequence!
    const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
    playSequence(play, seq, total)
    // two situations can land on the same passage; both deserve a look
    const hits = targets.filter((t) => t.ev === b.ev)
    const steps = Math.round(total * FPS)
    for (let f = 0; f < steps; f++) {
      stepPlay(play, 1 / FPS)
      for (const h of hits) if (f === Math.round(steps * h.at)) bad += look(play, h.title, b.ev)
    }
  }
  console.log(`\n=== ACROSS ALL FIVE: ${bad} men with no reason to be where they were ===`)
}
main()
