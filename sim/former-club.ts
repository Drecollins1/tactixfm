/**
 * Tactix FM — does the game only say what it can prove?
 *
 *   npx --yes tsx sim/former-club.ts
 *
 * The cases are the live 22 October fixture, Da Newbreed FC v Durban Rovers,
 * where F. Okafor and L. Asante were the two halves of one deal four days
 * earlier -- plus every way the story must NOT be told.
 *
 * Nothing here touches a database.
 */

import { reunionsIn, beforeTheMatch, afterTheMatch, whenLeft } from '../lib/formerClub'
import type { Reunion, Played } from '../lib/formerClub'

const NOW = new Date('2026-10-22T14:00:00Z')
/* a Tactix FM season is seven real days, so the stories count seasons now */
const SEASON = 12
const HOME = { id: 'c-new', name: 'Da Newbreed FC' }
const AWAY = { id: 'c-rov', name: 'Durban Rovers' }
const SIDES = [HOME, AWAY]

const OKAFOR = { id: 'p-okafor', name: 'F. Okafor', clubId: HOME.id, rating: 85 }
const ASANTE = { id: 'p-asante', name: 'L. Asante', clubId: AWAY.id, rating: 66 }

const DEAL = [
  { playerId: OKAFOR.id, fromClub: AWAY.name, toClub: HOME.name, fee: 298600, season: SEASON, at: '2026-10-18T22:11:26Z' },
  { playerId: ASANTE.id, fromClub: HOME.name, toClub: AWAY.name, fee: 0, season: SEASON, at: '2026-10-18T22:11:26Z' },
]

const played = (o: Partial<Played>): Played => ({
  startedIds: [], cameOnNames: [], scorerNames: [], namesOnThePitch: [], ...o,
})

let fail = 0
const ok = (name: string, cond: boolean, got = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '\n          got: ' + got}`)
  if (!cond) fail++
}
const head = (s: string) => console.log(`\n${s}`)

// ------------------------------------------------------------ who they are

head('spotting the reunion')
{
  const r = reunionsIn([OKAFOR, ASANTE], DEAL, SIDES)
  ok('both men are found', r.length === 2, String(r.length))
  ok('the better one leads', r[0].playerName === 'F. Okafor', r[0].playerName)
  ok('each is matched to the right old club',
    r[0].formerClub === 'Durban Rovers' && r[1].formerClub === 'Da Newbreed FC',
    r.map((x) => x.formerClub).join(' / '))
  ok('the fee comes from the row that carries it',
    r[0].fee === 298600 && r[1].fee === 0, `${r[0].fee} / ${r[1].fee}`)
}

head('a man with no past at the opponent')
{
  const stranger = { id: 'p-x', name: 'K. Toure', clubId: HOME.id, rating: 83 }
  ok('is not a story', reunionsIn([stranger], DEAL, SIDES).length === 0)
}

head('a former club that is not in this fixture')
{
  const moves = [{ playerId: OKAFOR.id, fromClub: 'Jos City', toClub: HOME.name, fee: 1000, season: SEASON, at: '2026-10-01T00:00:00Z' }]
  ok('is not a story either', reunionsIn([OKAFOR], moves, SIDES).length === 0)
}

// -------------------------------------------------------- before kickoff

head('before the match, nobody has played')
{
  const r = reunionsIn([OKAFOR, ASANTE], DEAL, SIDES)
  const line = beforeTheMatch(r, SEASON)
  ok('it says COULD, never will', Boolean(line && line.includes('could') && !/ will /.test(line)), String(line))
  ok('both halves of one deal are told as one story',
    line === 'F. Okafor could face Durban Rovers and L. Asante could go back the other way, earlier this season, in the same deal.',
    String(line))
}

head('one man only, with a fee on the record')
{
  const r: Reunion[] = [{
    playerId: 'x', playerName: 'M. Asante', club: 'BARCA KINGS FC', formerClub: 'Lagos United',
    leftOn: '2026-10-15T00:00:00Z', leftSeason: SEASON - 1, fee: 56600,
  }]
  ok('the fee is named',
    beforeTheMatch(r, SEASON) === 'M. Asante could face Lagos United, who sold him for 56,600 last season.',
    String(beforeTheMatch(r, SEASON)))
}

head('one man, no fee the record can prove')
{
  const r: Reunion[] = [{
    playerId: 'x', playerName: 'L. Asante', club: 'Durban Rovers', formerClub: 'Da Newbreed FC',
    leftOn: '2026-10-18T22:11:26Z', leftSeason: SEASON, fee: 0,
  }]
  ok('no number is invented',
    beforeTheMatch(r, SEASON) === 'L. Asante could face Da Newbreed FC, the club he left earlier this season.',
    String(beforeTheMatch(r, SEASON)))
}

head('nobody with a past')
{
  ok('says nothing at all', beforeTheMatch([], SEASON) === null, String(beforeTheMatch([], SEASON)))
}

// ---------------------------------------------------------- after the whistle

const R = reunionsIn([OKAFOR, ASANTE], DEAL, SIDES)

head('he started')
{
  const lines = afterTheMatch(R, played({
    startedIds: [OKAFOR.id], namesOnThePitch: ['F. Okafor'],
  }), SEASON)
  ok('one line, and it says started',
    lines.length === 1 && lines[0] === 'F. Okafor started against Durban Rovers, the club he left earlier this season.',
    lines.join(' | '))
}

head('he came off the bench')
{
  const lines = afterTheMatch(R, played({
    cameOnNames: ['F. Okafor'], namesOnThePitch: ['F. Okafor'],
  }), SEASON)
  ok('it says he came on, not that he started',
    lines.length === 1 && lines[0].includes('came off the bench'), lines.join(' | '))
}

head('he was named among the substitutes and never came on')
{
  const lines = afterTheMatch(R, played({ startedIds: ['someone-else'] }), SEASON)
  ok('NOTHING is written', lines.length === 0, lines.join(' | '))
}

head('he scored')
{
  const lines = afterTheMatch(R, played({
    startedIds: [OKAFOR.id], scorerNames: ['F. Okafor'], namesOnThePitch: ['F. Okafor'],
  }), SEASON)
  ok('the goal is the story',
    lines[0] === 'F. Okafor scored against Durban Rovers, the club he left earlier this season.', lines[0])
}

head('two men of the same name were on the pitch')
{
  const lines = afterTheMatch(R, played({
    startedIds: [OKAFOR.id],
    scorerNames: ['F. Okafor'],
    namesOnThePitch: ['F. Okafor', 'F. Okafor'],
  }), SEASON)
  ok('the goal is not pinned on either of them',
    lines.length === 1 && lines[0].includes('started') && !lines[0].includes('scored'), lines[0])
}

head('both men played')
{
  const lines = afterTheMatch(R, played({
    startedIds: [OKAFOR.id, ASANTE.id], namesOnThePitch: ['F. Okafor', 'L. Asante'],
  }), SEASON)
  ok('each gets his own line', lines.length === 2, lines.join(' | '))
  ok('and they name the right clubs',
    lines[0].includes('Durban Rovers') && lines[1].includes('Da Newbreed FC'), lines.join(' | '))
}

// ------------------------------------------------------------------ time

head('how long ago')
{
  ok('this season', whenLeft(12, 12) === 'earlier this season', String(whenLeft(12, 12)))
  ok('last season', whenLeft(11, 12) === 'last season', String(whenLeft(11, 12)))
  ok('older than that names the season', whenLeft(9, 12) === 'in season 9', String(whenLeft(9, 12)))
  ok('a row with no season says nothing', whenLeft(null, 12) === null, String(whenLeft(null, 12)))
  ok('and nor does an unknown present', whenLeft(11, null) === null, String(whenLeft(11, null)))
  ok('two seasons back names the season, not "last season"',
    whenLeft(10, 12) === 'in season 10', String(whenLeft(10, 12)))
  ok('"last season" is ONLY exactly one season back',
    [whenLeft(12, 12), whenLeft(10, 12), whenLeft(9, 12), whenLeft(1, 12)]
      .every((x) => x !== 'last season'),
    JSON.stringify([whenLeft(12, 12), whenLeft(10, 12), whenLeft(9, 12), whenLeft(1, 12)]))
  ok('a season later than the one being played says nothing',
    whenLeft(13, 12) === null, String(whenLeft(13, 12)))
  ok('a season number that is not a whole number says nothing',
    whenLeft(11.5, 12) === null, String(whenLeft(11.5, 12)))
  ok('season zero says nothing', whenLeft(0, 12) === null, String(whenLeft(0, 12)))
}

console.log('')
console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
process.exit(fail === 0 ? 0 : 1)
