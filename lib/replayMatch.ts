/**
 * Tactix FM — the preview match, built in one place
 *
 * /replay and the traces that investigate it must play the SAME match,
 * or a trace answers a question about a different afternoon. Ola asked
 * for the passage at 0:19 traced "using the actual seed and movement
 * state", and that is only possible if the two share this.
 */
import { simulateMatch, FORMATIONS, DEFAULT_FORMATION } from './engine/match-engine'
import type { MatchEvent, Player, Position, Tactic, Team } from './engine/types'

/** mulberry32: the same match every time, so a fault can be looked at twice */
function dice(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FIRST = ['K.', 'O.', 'C.', 'A.', 'S.', 'T.', 'Y.', 'I.', 'R.', 'M.', 'E.', 'V.']
const LAST = ['Okafor', 'Chukwu', 'Diallo', 'Mensah', 'Afolabi', 'Dlamini', 'Owusu', 'Keita',
  'Adeyemi', 'Mokoena', 'Eze', 'Musa', 'Taiwo', 'Ndlovu', 'Toure', 'Asante']

function squad(prefix: string, rating: number, formation: string, rnd: () => number): Player[] {
  const shape = (FORMATIONS[formation] ?? FORMATIONS[DEFAULT_FORMATION]).shape
  const slots: Position[] = ['GK']
  const def: Position[] = ['LB', 'CB', 'CB', 'RB', 'CB']
  const mid: Position[] = ['LM', 'CM', 'CDM', 'CM', 'RM', 'CAM']
  const fwd: Position[] = ['ST', 'ST', 'LW', 'RW']
  for (let i = 0; i < shape.def; i++) slots.push(def[i % def.length])
  for (let i = 0; i < shape.mid; i++) slots.push(mid[i % mid.length])
  for (let i = 0; i < shape.fwd; i++) slots.push(fwd[i % fwd.length])
  return slots.map((pos, i) => ({
    name: `${FIRST[Math.floor(rnd() * FIRST.length)]} ${LAST[(i * 3 + Math.floor(rnd() * 5)) % LAST.length]}`,
    position: pos,
    rating: Math.max(40, Math.min(95, Math.round(rating + (rnd() - 0.5) * 12))),
    freshness: 100,
    prefix,
  } as Player))
}



export interface Beat {
  ev: MatchEvent
  from: number
  to: number
  goalAt: number | null
}

export function buildReplay(seed: number) {
  const rnd = dice(seed)
  const home: Team = {
    name: 'Northside United', formation: '4-4-2', tactic: 'attacking' as Tactic,
    stadium: 4, players: squad('H', 74, '4-4-2', rnd),
  }
  const away: Team = {
    name: 'Rivertown Athletic', formation: '4-5-1', tactic: 'counter' as Tactic,
    stadium: 1, players: squad('A', 71, '4-5-1', rnd),
  }
  const original = Math.random
  Math.random = rnd
  let result
  try { result = simulateMatch(home, away) } finally { Math.random = original }

  const beats: Beat[] = []
  let t = 0
  for (const ev of result.events) {
    if (!ev.sequence || ev.sequence.actions.length === 0) continue
    const len = ev.sequence.actions.reduce((s, a) => s + a.seconds, 0)
    let goalAt: number | null = null
    let run = 0
    for (const a of ev.sequence.actions) {
      run += a.seconds
      if (a.kind === 'goal') { goalAt = t + run; break }
    }
    beats.push({ ev, from: t, to: t + len, goalAt })
    t += len
  }
  return { home, away, result, beats, length: t }
}

export const lineupOf = (t: Team) =>
  t.players.map((p) => ({ name: p.name, position: (p.plays ?? p.position) as string }))