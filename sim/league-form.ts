/**
 * Tactix FM — the form strip, checked without a browser.
 *
 *   npx --yes tsx sim/league-form.ts
 *
 * Ola, chat 86: "Calculate W/D/L from each club's five most recent completed
 * league matches, newest on the right... No friendlies or unplayed matches."
 *
 * The awkward cases are the point: a club with two results, a club with
 * none, a season not started, two matches at the same instant, and a row
 * with no score in it.
 */

import { formByClub, formLabel, FORM_LENGTH, type PlayedMatch } from '../lib/leagueForm'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}T12:00:00Z`
const m = (home: string, away: string, hs: number | null, as: number | null, d: number): PlayedMatch =>
  ({ homeClubId: home, awayClubId: away, homeScore: hs, awayScore: as, at: day(d) })

;(async () => {
  say('THE FORM STRIP. Pure functions; no database, no browser.')

  // ---------------------------------------------------------------- 1
  rule('ORDER: NEWEST ON THE RIGHT')
  {
    // A beats B on the 1st, draws on the 2nd, loses on the 3rd
    const run = formByClub([
      m('A', 'B', 2, 0, 1),
      m('B', 'A', 1, 1, 2),
      m('A', 'B', 0, 3, 3),
    ])
    say(`      A: ${run.get('A')?.join(' ')}`)
    say(`      B: ${run.get('B')?.join(' ')}`)
    ok('A reads oldest to newest', run.get('A')?.join('') === 'WDL', String(run.get('A')))
    ok('and B is its mirror', run.get('B')?.join('') === 'LDW', String(run.get('B')))
    ok('so the last box is the most recent match',
      run.get('A')?.[run.get('A')!.length - 1] === 'L')
  }

  // ---------------------------------------------------------------- 2
  rule('AT MOST FIVE, AND IT IS THE LAST FIVE')
  {
    const seven: PlayedMatch[] = [
      m('A', 'X', 1, 0, 1), m('A', 'X', 1, 0, 2), m('A', 'X', 0, 1, 3),
      m('A', 'X', 0, 1, 4), m('A', 'X', 1, 1, 5), m('A', 'X', 1, 1, 6),
      m('A', 'X', 3, 0, 7),
    ]
    const run = formByClub(seven).get('A') ?? []
    say(`      seven played, shown: ${run.join(' ')}`)
    ok('five boxes', run.length === FORM_LENGTH, String(run.length))
    ok('the two oldest wins are dropped', run.join('') === 'LLDDW', run.join(''))
  }

  // ---------------------------------------------------------------- 3
  rule('FEWER THAN FIVE')
  {
    const run = formByClub([m('A', 'B', 2, 1, 1), m('A', 'B', 0, 0, 2)])
    ok('a club with two results shows two', run.get('A')?.length === 2, String(run.get('A')))
    ok('and they are in order', run.get('A')?.join('') === 'WD', String(run.get('A')))
  }

  // ---------------------------------------------------------------- 4
  rule('NOTHING PLAYED')
  {
    const run = formByClub([])
    ok('no matches means no clubs', run.size === 0, String(run.size))
    ok('a club nobody has a record of is absent, not empty', run.get('A') === undefined)
    ok('and the label says so', formLabel([]) === 'No matches played', formLabel([]))
  }

  // ---------------------------------------------------------------- 5
  rule('A ROW WITH NO SCORE IS NOT A RESULT')
  {
    // belt and braces: the caller filters on status, but a null score must
    // never be read as a nil-nil draw
    const run = formByClub([
      m('A', 'B', 2, 1, 1),
      m('A', 'B', null, null, 2),
      m('A', 'B', null, 3, 3),
    ])
    say(`      A: ${run.get('A')?.join(' ')}`)
    ok('only the played match counts', run.get('A')?.join('') === 'W', String(run.get('A')))
    ok('a half-filled score is ignored too', run.get('A')?.length === 1)
  }

  // ---------------------------------------------------------------- 6
  rule('TWO MATCHES AT THE SAME INSTANT')
  {
    const a = formByClub([
      { homeClubId: 'A', awayClubId: 'B', homeScore: 1, awayScore: 0, at: day(4) },
      { homeClubId: 'C', awayClubId: 'A', homeScore: 2, awayScore: 0, at: day(4) },
    ])
    const b = formByClub([
      { homeClubId: 'C', awayClubId: 'A', homeScore: 2, awayScore: 0, at: day(4) },
      { homeClubId: 'A', awayClubId: 'B', homeScore: 1, awayScore: 0, at: day(4) },
    ])
    say(`      read one way: ${a.get('A')?.join('')}, the other: ${b.get('A')?.join('')}`)
    ok('the order does not depend on which row came back first',
      a.get('A')?.join('') === b.get('A')?.join(''), `${a.get('A')} vs ${b.get('A')}`)
  }

  // ---------------------------------------------------------------- 7
  rule('A WHOLE LEAGUE')
  {
    // 4 clubs, a double round robin: everyone ends with 6 results
    const clubs = ['A', 'B', 'C', 'D']
    const ms: PlayedMatch[] = []
    let d = 1
    for (const h of clubs) for (const a of clubs) {
      if (h === a) continue
      ms.push(m(h, a, h === 'A' ? 2 : 1, 1, d++))
    }
    const run = formByClub(ms)
    ok('every club has a run', clubs.every((c) => (run.get(c)?.length ?? 0) > 0))
    ok('nobody shows more than five', clubs.every((c) => (run.get(c)?.length ?? 0) <= FORM_LENGTH))
    ok('A, who won at home every time, never shows five losses',
      run.get('A')?.includes('W') === true, String(run.get('A')))
    say(`      A ${run.get('A')?.join('')}  B ${run.get('B')?.join('')}  C ${run.get('C')?.join('')}  D ${run.get('D')?.join('')}`)
  }

  // ---------------------------------------------------------------- 7b
  rule('A FIXTURE THAT WAS NOT PLAYED OUT (chat 60)')
  {
    /**
     * Ola: "If scores are stored as 0-0, it must not count or display as
     * an ordinary draw." A grey D in a form strip is exactly that
     * display, so the strip needs a letter of its own -- and an abandoned
     * match has to follow the score it was AWARDED, or the strip and the
     * table tell two different stories about one fixture.
     */
    const both = formByClub([
      { ...m('A', 'B', 0, 0, 1), forfeit: 'both', awardedHome: 0, awardedAway: 0 },
    ])
    say(`      neither club could play:  A ${both.get('A')?.join('')}  B ${both.get('B')?.join('')}`)
    ok('a double forfeit is F for both clubs',
      both.get('A')?.join('') === 'F' && both.get('B')?.join('') === 'F',
      `${both.get('A')} / ${both.get('B')}`)
    ok('AND IT IS NOT A D', !both.get('A')?.includes('D') && !both.get('B')?.includes('D'))

    const away = formByClub([
      { ...m('A', 'B', 0, 0, 2), forfeit: 'away', awardedHome: 3, awardedAway: 0 },
    ])
    say(`      away could not play:      A ${away.get('A')?.join('')}  B ${away.get('B')?.join('')}`)
    ok('a walkover is an ordinary W and L: somebody did win it',
      away.get('A')?.join('') === 'W' && away.get('B')?.join('') === 'L')

    // abandoned at 2-1 and awarded 3-0: a W either way, but the strip must
    // follow the AWARD, which is the case that would hide a bug
    const stillW = formByClub([
      { ...m('A', 'B', 2, 1, 3), forfeit: 'away', awardedHome: 3, awardedAway: 0 },
    ])
    ok('abandoned at 2-1 and awarded 3-0 is a W', stillW.get('A')?.join('') === 'W')

    // THE ONE THAT MATTERS: played 0-2, awarded 3-0. The played score says
    // L and the award says W, so the strip proves which it follows.
    const flipped = formByClub([
      { ...m('A', 'B', 0, 2, 4), forfeit: 'away', awardedHome: 3, awardedAway: 0 },
    ])
    say(`      played 0-2, awarded 3-0:  A ${flipped.get('A')?.join('')}  B ${flipped.get('B')?.join('')}`)
    ok('THE STRIP FOLLOWS THE AWARD, NOT THE SCORE PLAYED',
      flipped.get('A')?.join('') === 'W' && flipped.get('B')?.join('') === 'L',
      `${flipped.get('A')} / ${flipped.get('B')}`)

    // and played 2-2 abandoned, awarded 3-0: a D would be wrong
    const drawToWin = formByClub([
      { ...m('A', 'B', 2, 2, 5), forfeit: 'away', awardedHome: 3, awardedAway: 0 },
    ])
    ok('a 2-2 abandoned and awarded 3-0 is a W, not a D',
      drawToWin.get('A')?.join('') === 'W', String(drawToWin.get('A')))

    // AND NOTHING CHANGES for a match with no forfeit fields at all, which
    // is every match in the game today
    const plain = formByClub([m('A', 'B', 2, 1, 6), m('B', 'A', 0, 0, 7)])
    say(`      no forfeit fields:        A ${plain.get('A')?.join('')}  B ${plain.get('B')?.join('')}`)
    ok('an ordinary win and an ordinary draw read exactly as they do today',
      plain.get('A')?.join('') === 'WD' && plain.get('B')?.join('') === 'LD',
      `${plain.get('A')} / ${plain.get('B')}`)
  }

  // ---------------------------------------------------------------- 8
  rule('THE LABEL A SCREEN READER HEARS')
  {
    say(`      "${formLabel(['W', 'W', 'L'])}"`)
    ok('it names each result in order',
      formLabel(['W', 'W', 'L']) === 'Last 3: won, won, lost', formLabel(['W', 'W', 'L']))
  }

  say('')
  say(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
