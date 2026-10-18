/**
 * STAGE 1: the 61'-67' gap, filled with football.
 *
 * BEFORE: the real 61' passage, then the shape breathing around a ball
 *         that never moves.
 * AFTER:  the real 61' passage, then five idle passages -- one for each
 *         empty minute 62..66 -- then the handover to the real 67'.
 *
 * Offline. Nothing in match-engine.ts calls narrateIdle; this script
 * calls it directly to see what it writes.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
import {
  narrate, narrateIdle, layOutBoth, PITCH_X, PITCH_Y,
  type Carry, type Sequence,
} from '../lib/engine/narrative'
import { startPlay, playSequence, step, finished, type Play, type Slot } from '../lib/pitchPlay'
import type { Team, Player, Position, Tactic } from '../lib/engine/types'
import { writeFileSync } from 'node:fs'

const FPS = 30
const MINUTE_S = 4
const GAP_MINUTES = [62, 63, 64, 65, 66]

async function teamOf(clubId: string, name: string, tactic: string, formation: string): Promise<Team> {
  const { data } = await supabaseAdmin
    .from('players').select('name, position, overall_rating')
    .eq('club_id', clubId).eq('squad_role', 'Starting XI')
  const players = (data ?? []).map((p) => ({
    name: String(p.name),
    position: String(p.position) as Position,
    rating: Number(p.overall_rating),
    freshness: 100,
  })) as Player[]
  return { name, formation, tactic: tactic as Tactic, stadium: 3, players } as Team
}

async function main() {
  const { data: clubs } = await supabaseAdmin
    .from('clubs').select('id, name, selected_tactic, selected_formation')
  const H = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!
  const A = (clubs ?? []).find((c) => c.name === 'Jos City')!
  const home = await teamOf(String(H.id), 'Da Newbreed FC',
    String(H.selected_tactic ?? 'balanced'), String(H.selected_formation ?? '3-5-2'))
  const away = await teamOf(String(A.id), 'Jos City',
    String(A.selected_tactic ?? 'balanced'), String(A.selected_formation ?? '4-4-2'))

  const { data: m } = await supabaseAdmin
    .from('matches').select('engine_state')
    .or('home_club_id.eq.' + H.id + ',away_club_id.eq.' + H.id)
    .eq('round', 25).maybeSingle()
  const evs = ((m?.engine_state as { events?: Record<string, unknown>[] })?.events ?? [])
  const ev61 = evs.find((e) => Number(e.minute) === 61 && e.sequence)
  const ev67 = evs.find((e) => Number(e.minute) === 67 && e.sequence)
  if (!ev61 || !ev67) { console.log('need accounts at 61 and 67'); return }
  const seq61 = ev61.sequence as Sequence
  const men = layOutBoth(home, away)

  let carry: Carry = { ball: seq61.ball, possession: seq61.possession, dead: seq61.dead }
  console.log('after the real 61st-minute passage: ball at ('
    + carry.ball.x.toFixed(1) + ', ' + carry.ball.y.toFixed(1) + '), '
    + carry.possession + ' in possession, ' + (carry.dead ? 'DEAD' : 'alive') + '\n')

  const BANNED = new Set(['shot', 'header', 'save', 'block', 'goal', 'wide', 'offside', 'foul'])
  const fillers: Sequence[] = []
  let bad = 0
  const fail = (s: string) => { bad++; console.log('  FAIL  ' + s) }

  for (const minute of GAP_MINUTES) {
    const opens = { ...carry.ball }
    const seq = narrateIdle(minute, home, away, men, carry)
    fillers.push(seq)

    const a0 = seq.actions[0]
    if (a0 && (Math.abs(a0.from.x - opens.x) > 0.01 || Math.abs(a0.from.y - opens.y) > 0.01)) {
      fail(minute + ": opens at " + a0.from.x.toFixed(1) + ", not " + opens.x.toFixed(1))
    }
    for (let i = 1; i < seq.actions.length; i++) {
      const p = seq.actions[i - 1], c = seq.actions[i]
      if (c.kind !== 'press' &&
          (Math.abs(c.from.x - p.to.x) > 0.01 || Math.abs(c.from.y - p.to.y) > 0.01)) {
        fail(minute + ': ' + p.kind + ' to ' + c.kind + ' jumps the ball')
      }
    }
    // The rule is that filler never PUTS the ball in a box. Where it finds
    // the ball is the engine's business -- this passage opens with it in the
    // away box because a save left it there -- so only `to` is judged.
    for (const a of seq.actions) {
      if (BANNED.has(a.kind)) fail(minute + ': emitted ' + a.kind)
      const s = a.to
      if (s.x < 16.5 && Math.abs(s.y - PITCH_Y / 2) < 20.16) fail(minute + ': put the ball in a box')
      if (s.x > PITCH_X - 16.5 && Math.abs(s.y - PITCH_Y / 2) < 20.16) fail(minute + ': put the ball in a box')
    }
    if (seq.dead) fail(minute + ': ended dead')

    const secs = seq.actions.reduce((s, a) => s + a.seconds, 0)
    console.log('  ' + minute + "'  " + String(seq.actions.length).padStart(2) + ' touches, '
      + secs.toFixed(1) + 's   ' + seq.actions.map((a) => a.kind).join(' ')
      + '   -> ' + seq.possession)
    carry = { ball: seq.ball, possession: seq.possession, dead: seq.dead }
  }

  const before67 = { ...carry.ball }
  const re67 = narrate(ev67 as never, home, away, men, carry)
  const h0 = re67.actions[0]
  console.log('\nhandover to the real 67th minute (' + ev67.type + '):')
  console.log('  filler left the ball at (' + before67.x.toFixed(1) + ', ' + before67.y.toFixed(1)
    + '), ' + carry.possession + ' in possession')
  // A press runs a man AT the ball, so its `from` is his own position and
  // its `to` is the ball. Every other opening starts on the ball itself.
  const onBall = h0.kind === 'press' ? h0.to : h0.from
  console.log('  the 67th opens with ' + h0.kind + ' by ' + h0.side
    + ', reaching the ball at (' + onBall.x.toFixed(1) + ', ' + onBall.y.toFixed(1) + ')')
  if (Math.abs(onBall.x - before67.x) > 0.01 || Math.abs(onBall.y - before67.y) > 0.01) {
    fail('the 67th does not pick the ball up where the filler left it')
  }
  const recovers = re67.actions.find((a) => a.kind === 'recover')
  if (recovers) console.log('  then ' + recovers.side + ' recovers it, which is the home attack the engine recorded')
  console.log('  outcome untouched: type ' + ev67.type + ', team ' + ev67.team
    + ', player ' + (ev67.player ?? '-'))
  console.log(bad === 0 ? '\nALL INTEGRITY CHECKS PASSED' : '\n' + bad + ' CHECKS FAILED')

  const lineup = (t: Team): Slot[] =>
    t.players.map((p) => ({ name: p.name, position: p.position as string }))
  const snap = (p: Play, f: number[][]) => f.push(
    p.men.flatMap((x) => [Math.round(x.x * 10) / 10, Math.round(x.y * 10) / 10])
      .concat([Math.round(p.ball.x * 10) / 10, Math.round(p.ball.y * 10) / 10]))

  function track(withFiller: boolean) {
    const p: Play = startPlay(lineup(home), lineup(away), home.tactic, away.tactic)
    const f: number[][] = []
    const dt = 1 / FPS
    playSequence(p, seq61 as never, MINUTE_S)
    let g = 0
    while (!finished(p) && g++ < 4000) { step(p, dt); snap(p, f) }
    const played = f.length
    if (withFiller) {
      for (const seq of fillers) {
        playSequence(p, seq as never, MINUTE_S)
        for (let i = 0; i < MINUTE_S * FPS; i++) { step(p, dt); snap(p, f) }
      }
    } else {
      for (let i = 0; i < GAP_MINUTES.length * MINUTE_S * FPS; i++) { step(p, dt); snap(p, f) }
    }
    return { frames: f, played }
  }

  const before = track(false)
  const after = track(true)
  const ballMoved = (f: number[][], from: number) => {
    let d = 0
    for (let i = from + 1; i < f.length; i++) {
      d += Math.hypot(f[i][44] - f[i - 1][44], f[i][45] - f[i - 1][45])
    }
    return d
  }
  const stillPct = (f: number[][], from: number) => {
    let n = 0, t = 0
    for (let i = from + 1; i < f.length; i++) {
      t++
      let d = 0
      for (let k = 0; k < 46; k += 2) d += Math.hypot(f[i][k] - f[i - 1][k], f[i][k + 1] - f[i - 1][k + 1])
      if (d < 0.05) n++
    }
    return (100 * n) / t
  }
  console.log('\nover the ' + GAP_MINUTES.length * MINUTE_S + ' second gap:')
  console.log('  ball travel   before ' + ballMoved(before.frames, before.played).toFixed(1)
    + ' m,  after ' + ballMoved(after.frames, after.played).toFixed(1) + ' m')
  console.log('  still frames  before ' + stillPct(before.frames, before.played).toFixed(1)
    + '%,  after ' + stillPct(after.frames, after.played).toFixed(1) + '%')

  writeFileSync('idle-data.json', JSON.stringify({
    before: before.frames, after: after.frames, played: before.played, fps: FPS,
  }))
  console.log('wrote idle-data.json')
}
main()
