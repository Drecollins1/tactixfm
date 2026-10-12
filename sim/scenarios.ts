/**
 * Tactix FM — the seven scenarios, with all twenty-two inspected
 *
 * Ola's list, each one taken from a REAL passage of a real simulated
 * match rather than a contrived fixture, so what is measured is what a
 * manager would be watching.
 *
 * Every scenario prints the whole pitch at its decisive moment -- both
 * sides, by role, with how far each man is from the ball -- and then
 * asks the questions that scenario is about. A check that reads well on
 * the three men near the ball and badly on the other nineteen is the
 * failure this is built to catch.
 *
 *   npx tsx sim/scenarios.ts [formation] [tactic]
 */

import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { PITCH_X, PITCH_Y } from '../lib/engine/narrative'
import { startPlay, playSequence, step as stepPlay, offsideLine, type Play, type PlayMan, type Slot } from '../lib/pitchPlay'
import type { MatchEvent, Player, Position, Tactic, Team } from '../lib/engine/types'

const FPS = 30

function side(name: string, r: number, f: string, t: Tactic, st = 1): Team {
  const slots = FORMATION_XI[f] as Position[]
  return {
    name, formation: f, tactic: t, stadium: st,
    players: slots.map((pos, i) => ({
      name: `${name}-${pos}${i}`, position: pos, rating: r, freshness: 100,
    } as Player)),
  }
}
const lineup = (t: Team): Slot[] =>
  t.players.map((p) => ({ name: p.name, position: (p.plays ?? p.position) as string }))

const upFor = (s: string, x: number) => (s === 'home' ? x : PITCH_X - x)

let bad = 0
function say(what: string, ok: boolean, detail = '') {
  if (!ok) bad++
  console.log(`    ${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? '  ->  ' + detail : ''}`)
}

/** the whole pitch, at this instant */
function snapshot(play: Play, who: string) {
  const b = play.ball
  console.log(`    the ball is at (${b.x.toFixed(0)}, ${b.y.toFixed(0)}), ${who} have it`)
  for (const s of ['home', 'away'] as const) {
    const men = play.men.filter((m) => m.side === s)
    const tag = s === play.holding ? 'ON THE BALL' : 'defending  '
    const line = men
      .sort((p, q) => p.role.localeCompare(q.role) || p.roleIndex - q.roleIndex)
      .map((m) => `${m.role}${m.roleOf > 1 ? m.roleIndex : ''}:${Math.hypot(m.x - b.x, m.y - b.y).toFixed(0)}m`)
      .join('  ')
    console.log(`      ${s.padEnd(4)} ${tag}  ${line}`)
  }
}

/**
 * AND MEASURED OVER A PASSAGE, NOT AT ONE FRAME.
 *
 * The first version asked its questions at a single instant, and picked
 * the instant where a twenty-metre-a-second pass had just outrun eleven
 * eight-metre-a-second men: nobody was ahead of the ball because the
 * ball had only just got there. That is correct football and a useless
 * question. A passage is the unit -- did the side get men ahead of it,
 * did the far side stay occupied -- so the checks take the best moment
 * of the passage rather than an arbitrary one.
 */
function overPassage(
  play: Play, evs: MatchEvent[], target: MatchEvent,
  look: (p: Play) => number,
): number {
  let best = 0
  for (const ev of evs) {
    const seq = ev.sequence!
    const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
    playSequence(play, seq, total)
    const steps = Math.round(total * FPS)
    for (let f = 0; f < steps; f++) {
      stepPlay(play, 1 / FPS)
      if (ev === target && f % 5 === 0) best = Math.max(best, look(play))
    }
    if (ev === target) return best
  }
  return best
}

/**
 * THE MATCH IS PLAYED ONCE, FROM THE START.
 *
 * The first version jumped the pitch from one chosen event to the next,
 * which meant every scenario was measured while twenty-two men were
 * still sprinting across the pitch from wherever the last one left them.
 * It reported two men ahead of the ball when five were on their way
 * there. A viewer never sees that, because a viewer sees the match in
 * order, so the harness plays it in order too and simply looks when the
 * moment arrives.
 */
function playUpTo(play: Play, evs: MatchEvent[], target: MatchEvent, at: number) {
  for (const ev of evs) {
    const seq = ev.sequence!
    const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
    playSequence(play, seq, total)
    const frac = ev === target ? at : 1
    const steps = Math.round(total * FPS * frac)
    for (let f = 0; f < steps; f++) stepPlay(play, 1 / FPS)
    if (ev === target) return total
  }
  return 0
}

function main() {
  const formation = process.argv[2] ?? '3-5-2'
  const tactic = (process.argv[3] ?? 'attacking') as Tactic
  const restore = seedRandom(7)
  const home = side('H', 74, formation, tactic, 3)
  const away = side('A', 71, '4-4-2', 'balanced')
  let r
  try { r = simulateMatch(home, away) } finally { restore() }
  const evs = r.events.filter((e) => e.sequence)

  console.log(`=== ${formation} ${tactic} v 4-4-2 balanced, seed 7 ===`)

  // walk the whole match once so every scenario starts from a real position
  const pick = (test: (e: MatchEvent) => boolean) => evs.find(test)
  let play: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
  const fresh = () => {
    play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
    return play
  }

  // ---------------------------------------------------------------- 1
  console.log('\n1. BUILDING FROM THE BACK')
  {
    const ev = pick((e) => {
      const a = e.sequence!.actions
      return a.length >= 3 && a.some((x) => x.actorPos === 'CB' && x.kind === 'pass')
    })
    if (!ev) say('a passage starting with a defender was found', false)
    else {
      const ahead = overPassage(fresh(), evs, ev, (p) => {
        const h = p.holding
        return p.men.filter((m) => m.side === h && m.role !== 'gk' &&
          upFor(h, m.x) > upFor(h, p.ball.x) + 4).length
      })
      snapshot(play, play.holding)
      const hold = play.holding
      const mine = play.men.filter((m) => m.side === hold && m.role !== 'gk')
      const near = mine.filter((m) => Math.hypot(m.x - play.ball.x, m.y - play.ball.y) < 22).length
      say('there are men ahead of the ball to pass to', ahead >= 4, `${ahead}`)
      say('somebody is close enough for a short one', near >= 2 && near <= 6, `${near} within 22 m`)
    }
  }

  // ---------------------------------------------------------------- 2
  console.log('\n2. ATTACK DOWN THE WING')
  {
    const ev = pick((e) => e.sequence!.actions.some((a) => a.kind === 'cross'))
    if (!ev) say('a cross was found', false)
    else {
      playUpTo(fresh(), evs, ev, 0.8)
      snapshot(play, play.holding)
      const hold = play.holding
      const mine = play.men.filter((m) => m.side === hold)
      const wide = mine.filter((m) => m.y < 14 || m.y > PITCH_Y - 14).length
      const inBox = mine.filter(
        (m) => upFor(hold, m.x) > PITCH_X - 20 && Math.abs(m.y - PITCH_Y / 2) < 18,
      ).length
      const farSide = overPassage(fresh(), evs, ev, (p) => {
        const h = p.holding
        return p.men.filter((m) => m.side === h &&
          Math.sign(m.y - PITCH_Y / 2) !== Math.sign(p.ball.y - PITCH_Y / 2)).length
      })
      say('somebody is holding the touchline', wide >= 1, `${wide} men wide`)
      say('somebody has got into the box', inBox >= 1, `${inBox}`)
      say('the far side is not deserted', farSide >= 3, `${farSide} men`)
    }
  }

  // ---------------------------------------------------------------- 3
  console.log('\n3. THE THROUGH-BALL')
  {
    /**
     * A through-ball IN AN ATTACKING MOVE. Any old through will not do:
     * once crosses were classified properly the first one in the match
     * became a ball played inside a side-s own half during a passage
     * that ended with them hooking it out for a corner. Judging a
     * striker-s run against that is judging the wrong thing.
     */
    const ev = pick((e) => ['goal', 'shot_saved', 'shot_missed'].includes(e.type) &&
      e.sequence!.actions.some((a) => a.kind === 'through'))
    if (!ev) say('a through-ball was found', false)
    else {
      const seq = ev.sequence!
      const ball = seq.actions.find((a) => a.kind === 'through')!
      const idx = seq.actions.indexOf(ball)
      const whole = seq.actions.reduce((t, a) => t + a.seconds, 0)
      const atPass = seq.actions.slice(0, idx).reduce((t, a) => t + a.seconds, 0) / whole
      const atArrival = seq.actions.slice(0, idx + 1).reduce((t, a) => t + a.seconds, 0) / whole

      /**
       * A RUN IS A MOVEMENT, so it is judged at two instants rather than
       * one. When the pass is played the runner should be level with or
       * just behind the last defender -- onside, on his shoulder. By the
       * time the ball arrives he should have gone past him.
       *
       * The old check asked only where he stood at one frame, and could
       * not tell a striker timing a run from one loitering offside.
       */
      // the second-last opponent, from lib/pitchPlay, so the test and the
      // renderer cannot disagree about what offside means

      playUpTo(fresh(), evs, ev, atPass)
      const hold = play.holding
      const runnerA = play.men.find((m) => m.name === ball.target)
      say('it was played to a real man', Boolean(runnerA), ball.target ?? '-')
      snapshot(play, hold)
      if (runnerA) {
        const gap = offsideLine(play, hold as 'home' | 'away') - upFor(hold, runnerA.x)
        const wasAt = upFor(hold, runnerA.x)
        say(
          'when the pass is played he is on the shoulder, and onside',
          gap >= -1 && gap <= 10,
          `${gap.toFixed(0)} m behind the last man`,
        )

        playUpTo(fresh(), evs, ev, atArrival)
        const runnerB = play.men.find((m) => m.name === ball.target)!
        const moved = upFor(hold, runnerB.x) - wasAt
        say('and he runs as the ball travels', moved > 1.5, `${moved.toFixed(0)} m forward`)
      }
    }
  }

  // ---------------------------------------------------------------- 4
  console.log('\n4. ORGANISED DEFENCE')
  {
    const ev = pick((e) => e.type === 'shot_saved')
    if (ev) {
      playUpTo(fresh(), evs, ev, 0.6)
      snapshot(play, play.holding)
      const them = play.men.filter((m) => m.side !== play.holding && m.role !== 'gk')
      const ups = them.map((m) => upFor(m.side, m.x))
      const backs = them.filter((m) => m.role === 'cb').map((m) => upFor(m.side, m.x))
      say('the block is compact', Math.max(...ups) - Math.min(...ups) < 50,
        `${(Math.max(...ups) - Math.min(...ups)).toFixed(0)} m`)
      say('the back line is together', Math.max(...backs) - Math.min(...backs) < 12,
        `${(Math.max(...backs) - Math.min(...backs)).toFixed(0)} m apart`)
      const middle = them.filter((m) => Math.abs(m.y - PITCH_Y / 2) < 20).length
      say('the middle is protected', middle >= 4, `${middle} men central`)
    }
  }

  // ---------------------------------------------------------------- 5
  console.log('\n5. THE COUNTERATTACK')
  {
    // the turnover branch pushes the PRESS that wins it before the
    // recovery itself, so actions[0] is 'press'
    const ev = pick((e) => e.sequence!.actions.some((a) => a.kind === 'recover'))
    if (!ev) say('a turnover was found', false)
    else {
      /**
       * AFTER the recovery, not before it. Measuring at 15% of the
       * passage caught the press that wins the ball still running, so
       * the clock had not reset because possession had not changed yet.
       * It read 103 seconds, which was the truth about the wrong moment.
       */
      const seq = ev.sequence!
      const rec = seq.actions.findIndex((a) => a.kind === 'recover')
      const whole = seq.actions.reduce((t, a) => t + a.seconds, 0)
      const after = seq.actions.slice(0, rec + 1).reduce((t, a) => t + a.seconds, 0) / whole
      playUpTo(fresh(), evs, ev, after)
      const justWon = play.holding
      snapshot(play, justWon)
      say('the transition clock has reset', play.sinceTurnover < 3, `${play.sinceTurnover.toFixed(1)} s`)
      const before = play.men.map((m) => ({ n: m.name, x: m.x }))
      playUpTo(fresh(), evs, ev, 1)
      const moved = play.men.filter((m, i) => Math.abs(m.x - before[i].x) > 6).length
      say('the pitch reacted to the turnover', moved >= 6, `${moved} of 22 moved over 6 m`)
    }
  }

  // ---------------------------------------------------------------- 6
  console.log('\n6. THE CORNER')
  {
    const ev = pick((e) => e.type === 'corner')
    if (!ev) say('a corner was found', false)
    else {
      playUpTo(fresh(), evs, ev, 1)
      snapshot(play, play.holding)
      const b = play.ball
      const onFlag =
        (b.x < 4 || b.x > PITCH_X - 4) && (b.y < 4 || b.y > PITCH_Y - 4)
      say('the ball finished on a corner flag', onFlag, `(${b.x.toFixed(0)}, ${b.y.toFixed(0)})`)
    }
  }

  // ---------------------------------------------------------------- 7
  console.log('\n7. THE GOAL AND THE RESTART')
  {
    const ev = pick((e) => e.type === 'goal')
    if (!ev) say('a goal was found', false)
    else {
      const seq = ev.sequence!
      const goalAct = seq.actions.findIndex((a) => a.kind === 'goal')
      const upTo = seq.actions.slice(0, goalAct + 1).reduce((s, a) => s + a.seconds, 0)
      const total = seq.actions.reduce((s, a) => s + a.seconds, 0)
      playUpTo(fresh(), evs, ev, upTo / total)
      const goalX = play.holding === 'home' ? PITCH_X : 0
      say('the ball is on the goal line when it is given',
        Math.abs(play.ball.x - goalX) < 4 && play.scored,
        `ball x ${play.ball.x.toFixed(0)}, flagged ${play.scored}`)
      playUpTo(fresh(), evs, ev, 1)
      say('and then it is back on the centre spot',
        Math.hypot(play.ball.x - PITCH_X / 2, play.ball.y - PITCH_Y / 2) < 4,
        `(${play.ball.x.toFixed(0)}, ${play.ball.y.toFixed(0)})`)
      say('the goal flag has gone out again', !play.scored)
    }
  }

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exit(bad === 0 ? 0 : 1)
}
main()
