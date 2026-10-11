/**
 * Tactix FM — read the account of a match in words and coordinates
 *
 * The replay log Ola asked for: "add debugging or replay logging where
 * needed so we can trace an event to the ball location, relevant players,
 * animation and commentary timestamp."
 *
 * Plays one match with the REAL engine and prints, for every minute that
 * had football in it, the commentary line and the sequence it was written
 * from -- every action, who did it, from where to where, and how long it
 * took. If the line says Owusu finished it and the actions say Dlamini
 * shot, that is visible here rather than on a manager's phone.
 *
 *   npx tsx sim/account.ts                 a generated 73 v 64
 *   npx tsx sim/account.ts <matchId>       a real fixture from the database
 */

import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { seedRandom, FORMATION_XI } from './harness'
import { PITCH_X, PITCH_Y } from '../lib/engine/narrative'
import type { Action, Sequence } from '../lib/engine/narrative'
import type { Player, Position, Tactic, Team } from '../lib/engine/types'

function side(name: string, rating: number, formation: string, tactic: Tactic, stadium = 1): Team {
  const slots = FORMATION_XI[formation] as Position[]
  const players: Player[] = slots.map((pos, i) => ({
    name: `${name.slice(0, 3)}-${pos}${i}`,
    position: pos,
    rating,
    freshness: 100,
  }))
  return { name, formation, tactic, stadium, players }
}

const m = (s: { x: number; y: number }) => `(${s.x.toFixed(0)},${s.y.toFixed(0)})`

function showAction(a: Action) {
  const to = a.target ? ` -> ${a.target}` : ''
  return (
    `      ${a.kind.padEnd(8)} ${a.side === 'home' ? 'H' : 'A'} ` +
    `${String(a.actor).padEnd(12)} ${String(a.actorPos).padEnd(4)} ` +
    `${m(a.from)} to ${m(a.to)}  ${a.seconds.toFixed(1)}s${to}`
  )
}

/** every check that can be made on an account without watching it */
function audit(seqs: { minute: number; type: string; seq: Sequence }[]) {
  let bad = 0
  const say = (what: string, ok: boolean, detail = '') => {
    if (!ok) bad++
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? '  ->  ' + detail : ''}`)
  }

  /**
   * 1. the ball never jumps between one sequence and the next.
   *
   * This first checked actions[0].from, which was wrong: a sequence often
   * opens with a man RUNNING to the ball -- a press or a recovery -- whose
   * `from` is where he was standing, not where the ball is. For those it is
   * `to` that must meet the ball. Only a ball-moving action starts at it.
   */
  const BALL_STARTS_AT_FROM = new Set([
    'restart', 'carry', 'pass', 'through', 'cross', 'dribble', 'shot', 'header',
    'offside', 'goal', 'wide',
  ])
  let jumps = 0
  let worst = 0
  for (let i = 1; i < seqs.length; i++) {
    const prev = seqs[i - 1].seq
    const opens = seqs[i].seq.actions[0]
    if (!opens) continue
    const meets = BALL_STARTS_AT_FROM.has(opens.kind) ? opens.from : opens.to
    const gap = Math.hypot(meets.x - prev.ball.x, meets.y - prev.ball.y)
    worst = Math.max(worst, gap)
    if (gap > 0.01) jumps++
  }
  say('no sequence starts anywhere but where the last one left the ball',
    jumps === 0, `${jumps} jumps, worst ${worst.toFixed(1)} m`)

  // 2. a change of possession is always shown, never assumed
  let unexplained = 0
  for (let i = 1; i < seqs.length; i++) {
    const prev = seqs[i - 1].seq
    const next = seqs[i].seq
    const opens = next.actions[0]
    if (!opens) continue
    const changed = next.actions.some((a) => a.kind !== 'press') &&
      prev.possession !== (next.actions.find((a) => a.kind !== 'press')?.side ?? prev.possession)
    if (!changed) continue
    const shown = opens.kind === 'recover' || opens.kind === 'restart' ||
      next.actions.some((a) => a.kind === 'recover' || a.kind === 'restart')
    if (!shown) unexplained++
  }
  say('every change of hands is a recovery or a restart, never a jump cut',
    unexplained === 0, `${unexplained} unexplained`)

  // 3. nothing leaves the pitch
  let off = 0
  for (const s of seqs) {
    for (const a of s.seq.actions) {
      for (const p of [a.from, a.to]) {
        if (p.x < -1 || p.x > PITCH_X + 1 || p.y < -1 || p.y > PITCH_Y + 1) off++
      }
    }
  }
  say('every action happens on the pitch', off === 0, `${off} off it`)

  // 4. a goal is always preceded by a shot or a header from the scorer
  let silentGoals = 0
  for (const s of seqs) {
    const goal = s.seq.actions.find((a) => a.kind === 'goal')
    if (!goal) continue
    const strike = s.seq.actions.find(
      (a) => (a.kind === 'shot' || a.kind === 'header') && a.actor === goal.actor,
    )
    if (!strike) silentGoals++
  }
  say('every goal has the scorer striking the ball first', silentGoals === 0,
    `${silentGoals} goals with no shot`)

  // 5. a shot always ends at the goal it is aimed at
  let wrongWay = 0
  for (const s of seqs) {
    for (const a of s.seq.actions) {
      if (a.kind !== 'shot' && a.kind !== 'header') continue
      const towardsHome = a.to.x < PITCH_X / 2
      if ((a.side === 'home') === towardsHome) wrongWay++
    }
  }
  say('every shot travels towards the right goal', wrongWay === 0, `${wrongWay} the wrong way`)

  /**
   * 6. nobody moves faster than a person can. A press, a recovery run, a
   * dribble and a keeper's dive are all a MAN travelling; a pass, a cross
   * and a shot are the BALL. The first version had a centre-back covering
   * twenty-five metres in 0.8s.
   */
  const ON_FOOT = new Set(['press', 'recover', 'dribble', 'save', 'block', 'restart', 'carry'])
  let tooFast = 0
  let fastest = 0
  let fastestWhat = ''
  for (const s of seqs) {
    for (const a of s.seq.actions) {
      if (!ON_FOOT.has(a.kind)) continue
      const d = Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y)
      if (d < 1) continue
      const speed = d / a.seconds
      if (speed > fastest) {
        fastest = speed
        fastestWhat = `${a.kind} ${a.actor} ${d.toFixed(0)}m in ${a.seconds.toFixed(1)}s`
      }
      if (speed > 11) tooFast++
    }
  }
  say('no man moves faster than 11 m/s', tooFast === 0,
    `${tooFast} over; fastest ${fastest.toFixed(1)} m/s (${fastestWhat})`)

  // 7. a pass is a ball being kicked, not teleported
  let silly = 0
  let hardest = 0
  for (const s of seqs) {
    for (const a of s.seq.actions) {
      if (!['pass', 'through', 'cross', 'shot', 'header'].includes(a.kind)) continue
      const d = Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y)
      const speed = d / a.seconds
      hardest = Math.max(hardest, speed)
      if (speed > 35) silly++
    }
  }
  say('no ball travels faster than 35 m/s', silly === 0,
    `${silly} over; hardest ${hardest.toFixed(1)} m/s`)

  // 8. a keeper only ever acts in his own half
  let strayKeeper = 0
  for (const s of seqs) {
    for (const a of s.seq.actions) {
      if (a.actorPos !== 'GK') continue
      const ownHalf = a.side === 'home' ? a.from.x < PITCH_X / 2 : a.from.x > PITCH_X / 2
      if (!ownHalf) strayKeeper++
    }
  }
  say('keepers stay in their own half', strayKeeper === 0, `${strayKeeper} strayed`)

  return bad
}

async function main() {
  const id = process.argv[2]
  let home: Team, away: Team

  if (id) {
    const { supabaseAdmin: db } = await import('../lib/supabaseAdmin')
    const { toEngineTeam } = await import('../lib/playMatch')
    const { moraleForClubs } = await import('../lib/clubMorale')
    const COLS =
      'id, club_id, name, position, overall_rating, squad_role, profile, freshness, plays, push, ' +
      'pace, shooting, passing, defending, dribbling, physical, finishing, crossing, tackling, ' +
      'composure, decisions, leadership, work_rate, positioning, agility, stamina, strength, ' +
      'jumping, handling, reflexes, kicking'
    const { data: match } = await db.from('matches')
      .select('id, home_club_id, away_club_id').eq('id', id).maybeSingle()
    if (!match) throw new Error('no such match')
    const { data: clubs } = await db.from('clubs')
      .select('id, name, selected_formation, selected_tactic, stadium_level')
      .in('id', [match.home_club_id, match.away_club_id])
    const { data: all } = await db.from('players').select(COLS)
      .in('club_id', [match.home_club_id, match.away_club_id])
      .in('squad_role', ['Starting XI', 'Bench'])
    const rows = (all ?? []) as unknown as Record<string, unknown>[]
    const xi = (c: string) => rows.filter((p) => p.club_id === c && p.squad_role === 'Starting XI')
    const morale = await moraleForClubs(match.id as string, [match.home_club_id as string, match.away_club_id as string])
    const h = clubs!.find((c) => c.id === match.home_club_id)!
    const a = clubs!.find((c) => c.id === match.away_club_id)!
    /* eslint-disable @typescript-eslint/no-explicit-any */
    home = toEngineTeam(h as any, xi(h.id) as any, morale[h.id])
    away = toEngineTeam(a as any, xi(a.id) as any, morale[a.id])
    /* eslint-enable @typescript-eslint/no-explicit-any */
  } else {
    home = side('Northside', 73, '3-5-2', 'attacking', 3)
    away = side('Rivertown', 64, '4-4-2', 'balanced', 1)
  }

  const restore = seedRandom(Number(process.argv[3] ?? 7))
  let result
  try {
    result = simulateMatch(home, away)
  } finally {
    restore()
  }

  console.log(`=== ${home.name} ${result.homeScore}-${result.awayScore} ${away.name} ===`)
  console.log(`    ${home.formation} ${home.tactic}   v   ${away.formation} ${away.tactic}`)
  console.log(`    coordinates are metres on a ${PITCH_X} x ${PITCH_Y} pitch, home attacking +x\n`)

  const seqs: { minute: number; type: string; seq: Sequence }[] = []
  for (const ev of result.events) {
    if (!ev.sequence) continue
    seqs.push({ minute: ev.minute, type: ev.type, seq: ev.sequence })
  }

  // print the goals in full, and a sample of everything else
  const interesting = new Set(['goal', 'own_goal', 'penalty_goal', 'shot_saved', 'corner'])
  let shown = 0
  for (const ev of result.events) {
    if (!ev.sequence) continue
    const big = interesting.has(ev.type)
    if (!big && shown > 6) continue
    if (!big) shown++
    console.log(`  ${String(ev.minute).padStart(3)}'  [${ev.type}]  ${ev.commentary}`)
    for (const a of ev.sequence.actions) console.log(showAction(a))
    console.log(
      `      ends: ball ${m(ev.sequence.ball)}  with ${ev.sequence.possession}` +
        `${ev.sequence.dead ? ' (dead)' : ''}`,
    )
    console.log('')
  }

  console.log(`=== THE ACCOUNT, AUDITED  (${seqs.length} narrated minutes) ===`)
  const bad = audit(seqs)
  const actions = seqs.reduce((s, x) => s + x.seq.actions.length, 0)
  console.log(`\n  ${actions} actions across ${seqs.length} sequences ` +
    `(${(actions / seqs.length).toFixed(1)} each)`)
  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exit(bad === 0 ? 0 : 1)
}
main()
