/**
 * Tactix FM — what the card repair changed, and what it did not.
 *
 *   npx --yes tsx sim/engine-unchanged.ts
 *
 * "Both dice are thrown in the same order" is an argument, not evidence.
 * This is the evidence: the repaired engine and the one on main are played
 * side by side over the same seeds, and every difference between them is
 * sorted into one of three piles.
 *
 *   DECISIONS      who scores, who assists, who fouls, who is sent off, the
 *                  score, the shots, the corners, the possession. NOTHING
 *                  here may move.
 *   CARDS          a straight red no longer carries a yellow for its own
 *                  offence. Exactly that difference is expected, and no
 *                  other.
 *   THE ACCOUNT    the move each event is drawn as, and the words written
 *                  from it. This may differ only from a dismissal onwards:
 *                  removing a yellow removes one narration, and a dismissed
 *                  man no longer touches the ball.
 *
 * HOW THE BASELINE IS GOT. origin/main's own lib/engine/match-engine.ts is
 * written to a scratch file beside this one with its relative imports
 * repointed, imported, and deleted again. Nothing is committed, and the
 * comparison is against the published engine rather than a remembered one.
 */

import { execFileSync } from 'node:child_process'
import { writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { MatchEvent, Player, Team, Position } from '../lib/engine/types'
import { simulateMatch as repaired } from '../lib/engine/match-engine'

const HERE = join(import.meta.dirname ?? __dirname)
const BASELINE = join(HERE, 'baseline-engine.generated.ts')

function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

const SHAPE: Position[] = ['GK', 'CB', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'ST', 'ST']
const side = (name: string, tag: string): Team => ({
  name, formation: '4-4-2', tactic: 'balanced',
  players: SHAPE.map((position, i) => ({
    id: `${tag}-${i}`, name: `${tag.toUpperCase()}${i} ${position}`, position, rating: 70 + (i % 7),
  })) as Player[],
})

let fail = 0
const checks: string[] = []
const ok = (name: string, cond: boolean, got = '') => {
  checks.push(`    ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}
const title = (s: string) => checks.push('', `  ${s}`)
const note = (s: string) => checks.push(`      ${s}`)

/** the skeleton of a match: every decision, and nothing drawn */
const decisions = (events: MatchEvent[]) =>
  events
    .filter((e) => e.type !== 'yellow_card' && e.type !== 'red_card')
    .map((e) => [e.minute, e.type, e.team, e.player,
      (e as { playerId?: string | null }).playerId ?? null,
      (e as { assistId?: string | null }).assistId ?? null].join('|'))

const cards = (events: MatchEvent[]) =>
  events
    .filter((e) => e.type === 'yellow_card' || e.type === 'red_card')
    .map((e) => [e.minute, e.type, e.team,
      (e as { playerId?: string | null }).playerId ?? null,
      (e as { redKind?: string }).redKind ?? ''].join('|'))

;(async () => {
  const source = execFileSync('git', ['show', 'origin/main:lib/engine/match-engine.ts'],
    { cwd: join(HERE, '..'), encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .replace(/from (["'])\.\//g, 'from $1../lib/engine/')
  writeFileSync(BASELINE, source)

  try {
    /**
     * The specifier is a variable, so the typechecker does not try to resolve
     * a file that only exists while this is running -- the same trick
     * sim/pgTarget.ts uses for the pg driver.
     */
    const specifier = './baseline-engine.generated'
    const { simulateMatch: before } =
      (await import(specifier)) as typeof import('../lib/engine/match-engine')

    const play = (engine: typeof repaired, seed: number) => {
      const real = Math.random
      Math.random = seeded(seed)
      try { return engine(side('Home FC', 'h'), side('Away FC', 'a')) } finally { Math.random = real }
    }

    const SEEDS = 300
    let withRed = 0, withStraight = 0
    let decisionsMoved = 0, statsMoved = 0
    let cardDiffsExplained = 0, cardDiffsOther = 0
    let accountDiffBeforeRed = 0, identicalAccounts = 0

    for (let i = 1; i <= SEEDS; i++) {
      const seed = i * 104729
      const a = play(before, seed)
      const b = play(repaired, seed)

      // ------------------------------------------------- the decisions
      if (JSON.stringify(decisions(a.events)) !== JSON.stringify(decisions(b.events))) decisionsMoved++
      /* MatchResult carries stats.home / stats.away and the two scores.
         Getting these names wrong once made this check compare undefined
         with undefined and pass without looking at anything. */
      const bare = (s: { yellowCards: number }) => ({ ...s, yellowCards: 0 })
      if (JSON.stringify([bare(a.stats.home), bare(a.stats.away), a.homeScore, a.awayScore, a.winner])
        !== JSON.stringify([bare(b.stats.home), bare(b.stats.away), b.homeScore, b.awayScore, b.winner])) {
        statsMoved++
      }

      // ------------------------------------------------------ the cards
      const reds = a.events.filter((e) => e.type === 'red_card')
      const straights = reds.filter((e) => (e as { redKind?: string }).redKind === 'straight')
      if (reds.length > 0) withRed++
      if (straights.length > 0) withStraight++

      const ca = cards(a.events), cb = cards(b.events)
      if (JSON.stringify(ca) !== JSON.stringify(cb)) {
        /* the only card that may vanish is a yellow at the minute of a
           straight red, for the man the straight red dismissed */
        const removed = ca.filter((x) => !cb.includes(x))
        const added = cb.filter((x) => !ca.includes(x))
        const allExplained = added.length === 0 && removed.every((x) => {
          const [minute, type, , pid] = x.split('|')
          return type === 'yellow_card' && straights.some((s) =>
            String(s.minute) === minute && ((s as { playerId?: string | null }).playerId ?? null) === pid)
        })
        if (allExplained) cardDiffsExplained++; else cardDiffsOther++
      }

      // ---------------------------------------------------- the account
      const firstRed = b.events.findIndex((e) => e.type === 'red_card')
      const upTo = firstRed < 0 ? b.events.length : firstRed
      const accountA = a.events.slice(0, upTo).map((e) => JSON.stringify((e as { sequence?: unknown }).sequence ?? null))
      const accountB = b.events.slice(0, upTo).map((e) => JSON.stringify((e as { sequence?: unknown }).sequence ?? null))
      if (JSON.stringify(accountA) !== JSON.stringify(accountB)) accountDiffBeforeRed++
      if (firstRed < 0 && JSON.stringify(a.events) === JSON.stringify(b.events)) identicalAccounts++
    }

    title(`${SEEDS} matches played twice, once by each engine, on the same seeds`)
    note(`${withRed} had a dismissal, ${withStraight} of them a straight red`)

    ok('no decision moved in any match', decisionsMoved === 0, `${decisionsMoved} match(es) differed`)
    ok('no score, shot, corner, foul or possession figure moved', statsMoved === 0,
      `${statsMoved} match(es) differed`)
    note('stats are compared with yellowCards zeroed, because that count is')
    note('the intended change; everything else in them is untouched.')

    title('the only card difference is the one that was asked for')
    ok('every card difference is a yellow removed from a straight red',
      cardDiffsOther === 0, `${cardDiffsOther} unexplained`)
    ok('and that difference does occur', cardDiffsExplained > 0, 'no straight red in the sample')
    note(`${cardDiffsExplained} matches differ in cards, all explained`)

    title('the account is untouched until a man is sent off')
    ok('no drawn move changes before the first dismissal', accountDiffBeforeRed === 0,
      `${accountDiffBeforeRed} match(es) differed earlier`)
    ok('a match with no dismissal is identical, event for event',
      identicalAccounts > 0 && identicalAccounts === SEEDS - withRed,
      `${identicalAccounts} identical of ${SEEDS - withRed} without a dismissal`)
    note('after a dismissal the account is MEANT to differ: a yellow that is')
    note('no longer shown is one narration fewer, and the man who walked no')
    note('longer touches the ball.')
  } finally {
    rmSync(BASELINE, { force: true })
  }

  console.log('WHAT MOVED, AND WHAT DID NOT — the repaired engine against origin/main.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
