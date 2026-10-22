/**
 * Tactix FM — does the career read correctly?
 *
 *   npx --yes tsx sim/player-history.ts
 *
 * The cases are real ones, taken from the live game on 22 October, so the
 * sentences here are the sentences the Market screens will print.
 *
 * Nothing here touches a database or a browser.
 */

import { arrivalLine, spells, formerClubs, shortDate, longDate } from '../lib/playerHistory'
import type { Move } from '../lib/playerHistory'

const NOW = new Date('2026-10-22T12:00:00Z')

const move = (o: Partial<Move> & { at: string }): Move => ({
  kind: 'buy', fromClub: null, toClub: null, fee: 0, swapWith: null, ...o,
})

let fail = 0
const ok = (name: string, cond: boolean, got = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '\n          got: ' + got}`)
  if (!cond) fail++
}
const head = (s: string) => console.log(`\n${s}`)

// ----------------------------------------------------------- the real ones

head('F. Okafor — swapped in from Durban Rovers for 298,600 on 18 Oct')
{
  const moves: Move[] = [move({
    at: '2026-10-18T22:11:26Z', kind: 'swap', fromClub: 'Durban Rovers',
    toClub: 'Da Newbreed FC', fee: 298600, swapWith: 'L. Asante',
  })]
  ok('the list line names club, fee and date',
    arrivalLine(moves, 'Da Newbreed FC', NOW) === 'Durban Rovers · 298,600 · 18 Oct',
    arrivalLine(moves, 'Da Newbreed FC', NOW))
  const s = spells(moves, 'Da Newbreed FC')
  ok('two spells, newest first', s.length === 2 && s[0].club === 'Da Newbreed FC' && s[1].club === 'Durban Rovers',
    s.map((x) => x.club).join(' / '))
  ok('the current one is open-ended', s[0].current && s[0].to === null)
  ok('and says how he came',
    s[0].how === '298,600 coins, and L. Asante went the other way', s[0].how)
  ok('the old club ends when he joined this one',
    s[1].to === '2026-10-18T22:11:26Z', String(s[1].to))
  ok('Durban Rovers is a former club', formerClubs(moves, 'Da Newbreed FC').join() === 'Durban Rovers')
}

head('L. Asante — the man who went the other way, fee 0 on his row')
{
  const moves: Move[] = [move({
    at: '2026-10-18T22:11:26Z', kind: 'swap', fromClub: 'Da Newbreed FC',
    toClub: 'Durban Rovers', fee: 0, swapWith: 'F. Okafor',
  })]
  ok('no number is invented for him',
    arrivalLine(moves, 'Durban Rovers', NOW) === 'Da Newbreed FC · for F. Okafor · 18 Oct',
    arrivalLine(moves, 'Durban Rovers', NOW))
  ok('and the career says the same',
    spells(moves, 'Durban Rovers')[0].how === 'Exchanged for F. Okafor',
    spells(moves, 'Durban Rovers')[0].how)
}

head('A. Babatunde — a star bought out of the pool for 568,000')
{
  const moves: Move[] = [move({
    at: '2026-10-15T00:00:00Z', kind: 'star', fromClub: null, toClub: 'Da Newbreed FC', fee: 568000,
  })]
  ok('the pool is named as the pool',
    arrivalLine(moves, 'Da Newbreed FC', NOW) === 'Free agent · 568,000 · 15 Oct',
    arrivalLine(moves, 'Da Newbreed FC', NOW))
  ok('one spell only', spells(moves, 'Da Newbreed FC').length === 1)
  ok('how he came',
    spells(moves, 'Da Newbreed FC')[0].how === 'Signed from the free-agent pool for 568,000 coins',
    spells(moves, 'Da Newbreed FC')[0].how)
}

head('S. Adjei — taken for nothing')
{
  const moves: Move[] = [move({ at: '2026-10-18T00:00:00Z', fromClub: null, toClub: 'Da Newbreed FC', fee: 0 })]
  ok('no fee, so none is shown',
    arrivalLine(moves, 'Da Newbreed FC', NOW) === 'Free agent · signed 18 Oct',
    arrivalLine(moves, 'Da Newbreed FC', NOW))
}

head('a man the game has never moved')
{
  ok('says nothing rather than something', arrivalLine([], 'Da Newbreed FC', NOW) === '',
    arrivalLine([], 'Da Newbreed FC', NOW))
  ok('and has one spell with no start', spells([], 'Da Newbreed FC')[0].from === null)
}

head('a free agent nobody has ever owned')
{
  ok('reads as a free agent', arrivalLine([], null, NOW) === 'Free agent', arrivalLine([], null, NOW))
}

head('a free agent who was sold back into the pool')
{
  const moves: Move[] = [
    move({ at: '2026-09-20T00:00:00Z', fromClub: null, toClub: 'Lagos United', fee: 30000 }),
    move({ at: '2026-10-12T00:00:00Z', kind: 'sell', fromClub: 'Lagos United', toClub: null, fee: 21000 }),
  ]
  ok('the club that let him go is named',
    arrivalLine(moves, null, NOW) === 'Released by Lagos United · 12 Oct',
    arrivalLine(moves, null, NOW))
}

head('three clubs, in order')
{
  const moves: Move[] = [
    move({ at: '2026-09-14T00:00:00Z', fromClub: null, toClub: 'Jos City', fee: 10000 }),
    move({ at: '2026-10-01T00:00:00Z', fromClub: 'Jos City', toClub: 'Lagos United', fee: 40000 }),
    move({ at: '2026-10-19T00:00:00Z', fromClub: 'Lagos United', toClub: 'Da Newbreed FC', fee: 90000 }),
  ]
  const s = spells(moves, 'Da Newbreed FC')
  ok('three spells newest first',
    s.map((x) => x.club).join(' / ') === 'Da Newbreed FC / Lagos United / Jos City',
    s.map((x) => x.club).join(' / '))
  ok('each ends where the next begins',
    s[1].to === '2026-10-19T00:00:00Z' && s[2].to === '2026-10-01T00:00:00Z',
    `${s[1].to} ${s[2].to}`)
  ok('both old clubs count as former',
    formerClubs(moves, 'Da Newbreed FC').sort().join() === 'Jos City,Lagos United',
    formerClubs(moves, 'Da Newbreed FC').join())
}

head('a club the rollover has deleted')
{
  const moves: Move[] = [move({
    at: '2026-10-05T00:00:00Z', fromClub: null, fromGone: true, toClub: 'Da Newbreed FC', fee: 15000,
  })]
  ok('it does not pretend he came from the pool',
    arrivalLine(moves, 'Da Newbreed FC', NOW) === 'a club since dissolved · 15,000 · 5 Oct',
    arrivalLine(moves, 'Da Newbreed FC', NOW))
}

head('dates')
{
  ok('this year has no year', shortDate('2026-10-18T00:00:00Z', NOW) === '18 Oct',
    shortDate('2026-10-18T00:00:00Z', NOW))
  ok('another year does', shortDate('2025-03-04T00:00:00Z', NOW) === '4 Mar 2025',
    shortDate('2025-03-04T00:00:00Z', NOW))
  ok('the long form', longDate('2026-10-18T00:00:00Z') === '18 October 2026',
    longDate('2026-10-18T00:00:00Z'))
}

console.log('')
console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
process.exit(fail === 0 ? 0 : 1)
