/**
 * The trial gate: off unless the match is named.
 */
import './env'
import { simulateMatch } from '../lib/engine/match-engine'
import { backgroundFootballFor } from '../lib/liveMatch'
import { seedRandom, FORMATION_XI } from './harness'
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
const run = (bg: boolean) => {
  const restore = seedRandom(7)
  const r = simulateMatch(
    side('H', 74, '3-5-2', 'attacking', 3),
    side('A', 71, '4-4-2', 'counter'),
    { backgroundFootball: bg },
  )
  restore()
  const ev = r.events as MatchEvent[]
  return {
    filler: ev.filter((e) => e.filler).length,
    real: ev.filter((e) => !e.filler).length,
    score: `${r.homeScore}-${r.awayScore}`,
    shots: r.stats.home.shots + r.stats.away.shots,
    cards: r.stats.home.yellowCards + r.stats.away.yellowCards,
  }
}

let bad = 0
const ok = (w: string, pass: boolean, d = '') => { if (!pass) bad++; console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

const off = run(false)
const on = run(true)
console.log('=== THE SWITCH ===')
ok('off by default: no filler at all', off.filler === 0, `${off.filler} filler`)
ok('on when asked: filler appears', on.filler > 0, `${on.filler} filler`)

console.log('\n=== AND IT CHANGES NOTHING ELSE ===')
ok('same score', off.score === on.score, `${off.score} / ${on.score}`)
ok('same real events', off.real === on.real, `${off.real} / ${on.real}`)
ok('same shots', off.shots === on.shots, `${off.shots} / ${on.shots}`)
ok('same cards', off.cards === on.cards, `${off.cards} / ${on.cards}`)

console.log('\n=== THE ALLOWLIST ===')
const A = '11111111-1111-1111-1111-111111111111'
const B = '22222222-2222-2222-2222-222222222222'
delete process.env.BACKGROUND_FOOTBALL_MATCHES
ok('unset: every match is off', !backgroundFootballFor(A) && !backgroundFootballFor(B))
process.env.BACKGROUND_FOOTBALL_MATCHES = ''
ok('empty: every match is off', !backgroundFootballFor(A))
process.env.BACKGROUND_FOOTBALL_MATCHES = A
ok('the named match is on', backgroundFootballFor(A))
ok('and only that one', !backgroundFootballFor(B))
process.env.BACKGROUND_FOOTBALL_MATCHES = ` ${A} , ${B} `
ok('spaces and several ids are handled', backgroundFootballFor(A) && backgroundFootballFor(B))

console.log('\n=== THE GLOBAL SWITCH ===')
process.env.BACKGROUND_FOOTBALL_MATCHES = 'all'
ok('"all" turns it on everywhere', backgroundFootballFor(A) && backgroundFootballFor(B))
process.env.BACKGROUND_FOOTBALL_MATCHES = ' ALL '
ok('case and spacing do not matter', backgroundFootballFor(A))
process.env.BACKGROUND_FOOTBALL_MATCHES = A
ok('back to one id: only that match', backgroundFootballFor(A) && !backgroundFootballFor(B))
process.env.BACKGROUND_FOOTBALL_MATCHES = ''
ok('cleared: off everywhere again', !backgroundFootballFor(A) && !backgroundFootballFor(B))

console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
process.exitCode = bad === 0 ? 0 : 1
