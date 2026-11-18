/**
 * Tactix FM — one offence, one card; and a dismissed man leaves the pitch.
 *
 *   npx --yes tsx sim/one-offence-one-card.ts
 *
 * Pure engine. No database of any kind: it builds two sides in memory and
 * plays them, with Math.random replaced by a seeded generator so the same
 * football comes out every run.
 *
 * WHAT HAPPENED (round 13, 18 November). G. Afolabi conceded one foul in the
 * 29th minute and the engine showed him a YELLOW and a RED for it. The two
 * cards together read as a second-yellow dismissal; the ban that followed
 * was a straight red's three matches. His season yellows went up as well.
 *
 * And he kept playing: the account was built from the full side, so he was
 * passed to in the 38th, 43rd, 50th, 51st, 52nd, 71st and 92nd minutes of a
 * match he had left in the 29th.
 *
 * THE FOUR THINGS CHECKED HERE
 *
 *   1  a straight red shows no yellow for that same offence, and does not
 *      count one
 *   2  an EARLIER yellow, from a separate foul, survives a later straight red
 *   3  a second-yellow dismissal still shows the booking that caused it
 *   4  nobody touches the ball after his own dismissal -- and a man sent off
 *      later is still playing BEFORE it, so a card cannot show itself early
 *      on a screen whose clock has not reached it
 */

import { simulateMatch } from '../lib/engine/match-engine'
import type { MatchEvent, Player, Team, Position } from '../lib/engine/types'

/** a small, fast, seeded generator so a failure can be reproduced exactly */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const SHAPE: Position[] = ['GK', 'CB', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'ST', 'ST']

function side(name: string, tag: string): Team {
  return {
    name,
    formation: '4-4-2',
    tactic: 'balanced',
    players: SHAPE.map((position, i) => ({
      id: `${tag}-${i}`,
      name: `${tag.toUpperCase()}${i} ${position}`,
      position,
      rating: 70 + (i % 7),
    })) as Player[],
  }
}

let fail = 0
const checks: string[] = []
const ok = (name: string, cond: boolean, got = '') => {
  checks.push(`    ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}
const title = (s: string) => checks.push('', `  ${s}`)
const note = (s: string) => checks.push(`      ${s}`)

/** every match played here, as events */
function play(seed: number): MatchEvent[] {
  const real = Math.random
  Math.random = seeded(seed)
  try {
    return simulateMatch(side('Home FC', 'h'), side('Away FC', 'a')).events
  } finally {
    Math.random = real
  }
}

/** who is named anywhere inside an event's move */
function actorsIn(e: MatchEvent): string[] {
  const seq = (e as { sequence?: { actions?: { actor?: string; target?: string }[] } }).sequence
  const out: string[] = []
  for (const a of seq?.actions ?? []) {
    if (a.actor) out.push(a.actor)
    if (a.target) out.push(a.target)
  }
  return out
}

;(async () => {
  const MATCHES = 2500
  const games: MatchEvent[][] = []
  for (let s = 1; s <= MATCHES; s++) games.push(play(s * 7919))

  // --------------------------------------------- 1, 2 and 3: the cards
  title(`${MATCHES} matches played, and every card in them read back`)
  let reds = 0, straights = 0, seconds = 0
  let sameMinuteYellow = 0, secondWithoutBooking = 0, earlierYellowLost = 0
  let straightAfterBooking = 0

  for (const events of games) {
    const yellows = events.filter((e) => e.type === 'yellow_card')
    for (const red of events.filter((e) => e.type === 'red_card')) {
      reds++
      const id = (red as { playerId?: string | null }).playerId ?? null
      const kind = (red as { redKind?: string }).redKind
      const his = yellows.filter((y) => ((y as { playerId?: string | null }).playerId ?? null) === id)
      const atSameMinute = his.filter((y) => y.minute === red.minute)
      const earlier = his.filter((y) => y.minute < red.minute)

      if (kind === 'straight') {
        straights++
        // 1. no booking for the offence that dismissed him
        if (atSameMinute.length > 0) sameMinuteYellow++
        // 2. a yellow from an earlier, separate foul is still there
        if (earlier.length > 0) straightAfterBooking++
      } else if (kind === 'second-yellow') {
        seconds++
        // 3. the booking that caused it is shown
        if (atSameMinute.length !== 1) secondWithoutBooking++
        if (earlier.length < 1) earlierYellowLost++
      }
    }
  }

  note(`${reds} dismissals: ${straights} straight, ${seconds} second-yellow`)
  ok('every dismissal is one or the other', straights + seconds === reds, `${straights}+${seconds} of ${reds}`)
  ok('1. no straight red carries a yellow for the same offence', sameMinuteYellow === 0,
    `${sameMinuteYellow} did`)
  ok('2. straight reds after an earlier booking occur, and keep that booking',
    straightAfterBooking > 0, 'none occurred in this sample — raise MATCHES')
  ok('3. every second-yellow dismissal shows the booking that caused it',
    secondWithoutBooking === 0, `${secondWithoutBooking} did not`)
  ok('   and the earlier booking as well', earlierYellowLost === 0, `${earlierYellowLost} had none`)

  // -------------------------------------- the season count follows the card
  title('a straight red does not add to his season yellows')
  {
    let counted = 0
    for (const events of games) {
      for (const red of events.filter((e) => (e as { redKind?: string }).redKind === 'straight')) {
        const id = (red as { playerId?: string | null }).playerId ?? null
        counted += events.filter((e) => e.type === 'yellow_card'
          && ((e as { playerId?: string | null }).playerId ?? null) === id
          && e.minute === red.minute).length
      }
    }
    ok('no yellow is recorded at the minute of a straight red', counted === 0, `${counted} were`)
    note('apply_match_discipline counts yellow_card events, so this is what')
    note('keeps a straight red out of yellows_season as well.')
  }

  // ------------------------------------------- 4: he leaves the pitch
  title('nobody touches the ball after his own dismissal')
  {
    let after = 0, before = 0, dismissals = 0
    for (const events of games) {
      for (let i = 0; i < events.length; i++) {
        const e = events[i]
        if (e.type !== 'red_card') continue
        dismissals++
        const who = e.player as string
        // his own red card may name him; everything after it may not
        for (let j = i + 1; j < events.length; j++) {
          if (actorsIn(events[j]).includes(who)) after++
        }
        for (let j = 0; j < i; j++) {
          if (actorsIn(events[j]).includes(who)) before++
        }
      }
    }
    ok('he is in the match before he goes', before > 0, 'he never appeared at all')
    ok('and in nothing after it', after === 0, `${after} later involvement(s)`)
    note(`${dismissals} dismissals examined; ${before} involvements before them`)
  }

  // ---------------------------------- and no card shows itself early
  title('a dismissal does not reach the pitch before its own minute')
  {
    /**
     * The live code plays minutes ahead of the clock it reveals. If the
     * account dropped a man as soon as the ENGINE knew, a screen at the 45th
     * minute would show ten men for a card shown in the 50th. So the same
     * match is played twice -- once whole, once stopped before the
     * dismissal -- and the earlier minutes must read identically.
     */
    // the first seed in the run above that produced one, so this never
    // depends on a particular match being eventful
    let seed = 0
    let whole: MatchEvent[] = []
    for (let s = 1; s <= MATCHES && seed === 0; s++) {
      const evs = games[s - 1]
      if (evs.some((e) => e.type === 'red_card')) { seed = s * 7919; whole = evs }
    }
    const red = whole.find((e) => e.type === 'red_card')
    if (!red) {
      ok('a dismissal was found to test with', false, 'no red card in any of the matches')
    } else {
      const cut = Number(red.minute) - 1
      const real = Math.random
      Math.random = seeded(seed)
      const part = simulateMatch(side('Home FC', 'h'), side('Away FC', 'a'), { stopAfter: cut })
      Math.random = real
      const upTo = whole.filter((e) => Number(e.minute) <= cut)
      const same = JSON.stringify(part.events.map((e) => [e.minute, e.type, e.player]))
        === JSON.stringify(upTo.map((e) => [e.minute, e.type, e.player]))
      ok(`the minutes before the ${red.minute}' dismissal are unchanged by stopping short`, same)
      const stillThere = part.events.some((e) => actorsIn(e).includes(red.player as string))
      ok('and the man who will be sent off is still playing in them', stillThere,
        'he had already vanished')
    }
  }

  console.log('ONE OFFENCE, ONE CARD — pure engine, seeded, no database.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
