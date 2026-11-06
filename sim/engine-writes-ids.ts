/**
 * Tactix FM — the engine must write the scorer's row, not only his name.
 *
 *   npx --yes tsx sim/engine-writes-ids.ts
 *
 * 083 credits a goal by row when the event carries one. That is worth
 * nothing unless the engine actually puts one there, and worth less than
 * nothing if it puts one on the events that must never be counted.
 *
 * So this plays real matches -- enough of them to be sure of seeing goals,
 * penalties and own goals -- and checks the attribution on every event the
 * statistics pass reads, and on the one it must ignore.
 *
 * Nothing opens a connection to Supabase. No database at all.
 */

import { simulateMatch } from '../lib/engine/match-engine'
import type { Player, Team, MatchEvent } from '../lib/engine/types'
import type { Position, Tactic } from '../lib/engine/types'

const SHAPE: Position[] = ['GK', 'CB', 'CB', 'LB', 'RB', 'CM', 'CM', 'CAM', 'LM', 'ST', 'ST'] as Position[]

/** eleven men who all have rows, and eleven who deliberately have none */
function team(tag: string, withIds: boolean): Team {
  const players: Player[] = SHAPE.map((position, i) => ({
    ...(withIds ? { id: `${tag}-row-${i}` } : {}),
    name: `${tag} P${i}`,
    position,
    rating: 60 + (i % 7),
  }))
  return { name: tag, formation: '4-4-2', tactic: 'balanced' as Tactic, players }
}

let failures = 0
const ok = (name: string, pass: boolean, got = '') => {
  console.log('   ' + (pass ? 'PASS' : 'FAIL') + '  ' + name + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}

/** the name the engine used -> the id it should have written */
const idFor = (tag: string, name: string | null) =>
  name && name.startsWith(tag) ? `${tag}-row-${name.split('P')[1]}` : null

void (async () => {
  console.log('the engine, played for real')

  const scored: MatchEvent[] = []
  const pens: MatchEvent[] = []
  const owns: MatchEvent[] = []
  const assisted: MatchEvent[] = []
  let matches = 0

  for (let seed = 1; seed <= 400; seed++) {
    const r = simulateMatch(team('HOME', true), team('AWAY', true), { seed } as never)
    matches++
    for (const e of r.events as MatchEvent[]) {
      if (e.type === 'goal') { scored.push(e); if (e.assist) assisted.push(e) }
      if (e.type === 'penalty_goal') pens.push(e)
      if (e.type === 'own_goal') owns.push(e)
    }
  }
  console.log('   ' + matches + ' matches: ' + scored.length + ' goals, ' + pens.length
    + ' penalties, ' + owns.length + ' own goals, ' + assisted.length + ' assisted')

  ok('the run produced goals to inspect', scored.length > 0, String(scored.length))
  ok('and penalties', pens.length > 0, String(pens.length))
  ok('and own goals', owns.length > 0, String(owns.length))
  ok('and assisted goals', assisted.length > 0, String(assisted.length))

  const missing = [...scored, ...pens].filter((e) => !e.playerId)
  ok('every goal and penalty carries a playerId', missing.length === 0,
    missing.length + ' without one, e.g. ' + JSON.stringify(missing[0] ?? null))

  const mismatched = [...scored, ...pens].filter(
    (e) => e.playerId !== idFor(e.team === 'home' ? 'HOME' : 'AWAY', e.player))
  ok('and it is the row of the man the commentary names', mismatched.length === 0,
    mismatched.length + ' wrong, e.g. ' + JSON.stringify(mismatched[0] ?? null))

  const badAssist = assisted.filter(
    (e) => e.assistId !== idFor(e.team === 'home' ? 'HOME' : 'AWAY', e.assist ?? null))
  ok('an assist carries the provider\'s row', badAssist.length === 0,
    badAssist.length + ' wrong, e.g. ' + JSON.stringify(badAssist[0] ?? null))

  const ownWithId = owns.filter((e) => e.playerId)
  ok('an own goal carries NO row, so it can never start being counted',
    ownWithId.length === 0, ownWithId.length + ' had one')

  /* a side built without rows -- every sim/ harness does this -- must still play */
  const plain = simulateMatch(team('HOME', false), team('AWAY', false), { seed: 7 } as never)
  const plainGoals = (plain.events as MatchEvent[]).filter((e) => e.type === 'goal' || e.type === 'penalty_goal')
  ok('a team with no rows still plays', plain.events.length > 0, String(plain.events.length))
  ok('and its goals carry a null id rather than a broken one',
    plainGoals.every((e) => e.playerId === null || e.playerId === undefined),
    JSON.stringify(plainGoals[0] ?? null))

  console.log()
  console.log(failures === 0 ? 'Every check passed.' : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
