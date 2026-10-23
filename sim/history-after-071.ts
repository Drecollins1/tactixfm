/**
 * Tactix FM — the read side, now that the names are stored.
 *
 *   npx --yes tsx sim/history-after-071.ts
 *
 * Ola, chat 80: "Test the changes against renamed clubs, dissolved clubs,
 * swap transfers, free-agent signings and former-club fixtures."
 *
 * One section each, in that order. No database and no fetching: these are
 * the pure functions the Market and the news feed call, given rows shaped
 * exactly as `transfers` now returns them.
 *
 * The cases are the real ones. Today's Lagos United played as Oshogbo City
 * while a DIFFERENT club carries the name Oshogbo City now, and today's Kano
 * Rovers played as Jos City. Both are taken from production on 23 October.
 */

import { moveFromRow, arrivalLine, spells, formerClubs, type TransferRow } from '../lib/playerHistory'
import { reunionsIn, beforeTheMatch, afterTheMatch } from '../lib/formerClub'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — got ' + got}`)
  if (!cond) fail++
}

/** the club that is called Lagos United today and played as Oshogbo City */
const RENAMED = 'club-renamed'
/** a different club that carries the name "Oshogbo City" NOW */
const DECOY = 'club-decoy'
const MINE = 'club-mine'
const KANO = 'club-kano'          // called Jos City in October

const row = (p: Partial<TransferRow>): TransferRow => ({
  at: '2026-10-15T12:00:00Z',
  kind: 'buy',
  fromClubId: null, fromClubName: null,
  toClubId: null, toClubName: null,
  fee: 0, swapWith: null, swapWithName: null,
  ...p,
})

/** every club that still exists, as the route's lookup would answer */
const liveNames: Record<string, string> = {
  [RENAMED]: 'Lagos United',
  [DECOY]: 'Oshogbo City',
  [MINE]: 'Da Newbreed FC',
  [KANO]: 'Kano Rovers',
}
const live = (id: string) => (id in liveNames ? liveNames[id] : null)

;(async () => {
  say('THE READ SIDE AFTER 071. Pure functions; no database, no fetching.')

  // ================================================================ 1
  rule('A RENAMED CLUB')
  {
    // he left the club on 15 October, when it was called Oshogbo City
    const m = moveFromRow(row({
      fromClubId: RENAMED, fromClubName: 'Oshogbo City',
      toClubId: MINE, toClubName: 'Da Newbreed FC',
      fee: 65450,
    }), live)
    say(`      fromClub "${m.fromClub}"  fromGone ${m.fromGone}`)
    ok('the career shows the name he actually left', m.fromClub === 'Oshogbo City', String(m.fromClub))
    ok('not the name the club carries today', m.fromClub !== 'Lagos United')
    ok('and it is not called dissolved, because it still exists', m.fromGone === false)

    const line = arrivalLine([m], 'Da Newbreed FC')
    say(`      "${line}"`)
    ok('the arrival line names the club of the day', line.includes('Oshogbo City'), line)
    ok('and says nothing about dissolution', !line.includes('dissolved'), line)
  }

  // ================================================================ 2
  rule('A DISSOLVED CLUB')
  {
    // the rollover deleted it: SET NULL took the id, 071 left the name
    const m = moveFromRow(row({
      fromClubId: null, fromClubName: 'Oshogbo City',
      toClubId: MINE, toClubName: 'Da Newbreed FC',
      fee: 65450,
    }), live)
    say(`      fromClub "${m.fromClub}"  fromGone ${m.fromGone}`)
    ok('the club is still named', m.fromClub === 'Oshogbo City', String(m.fromClub))
    ok('and it is marked as gone', m.fromGone === true)

    const line = arrivalLine([m], 'Da Newbreed FC')
    say(`      "${line}"`)
    ok('the line names it and says it has gone',
      line.includes('Oshogbo City') && line.includes('since dissolved'), line)
    ok('it is NOT reported as a free-agent signing',
      !/free agent/i.test(line), line)

    const career = spells([m], 'Da Newbreed FC')
    say(`      career: ${career.map((s) => s.club).join(' -> ')}`)
    ok('the career still opens at the club he came from',
      career.some((s) => s.club.includes('Oshogbo City')), career.map((s) => s.club).join(', '))
    ok('formerClubs lists it',
      formerClubs([m], 'Da Newbreed FC').some((c) => c.includes('Oshogbo City')))
  }

  // ================================================================ 3
  rule('A SWAP, AND A SWAP PARTNER WHO HAS BEEN DELETED')
  {
    const alive = moveFromRow(row({
      kind: 'swap',
      fromClubId: RENAMED, fromClubName: 'Oshogbo City',
      toClubId: MINE, toClubName: 'Da Newbreed FC',
      fee: 0, swapWith: 'p-musa', swapWithName: 'F. Musa',
    }), live)
    ok('the partner is named', alive.swapWith === 'F. Musa', String(alive.swapWith))
    const l1 = arrivalLine([alive], 'Da Newbreed FC')
    say(`      "${l1}"`)
    ok('a zero-fee swap is not called free', !/free/i.test(l1), l1)

    // his club was deleted, so he was too: SET NULL cleared swap_with
    const dead = moveFromRow(row({
      kind: 'swap',
      fromClubId: null, fromClubName: 'Oshogbo City',
      toClubId: MINE, toClubName: 'Da Newbreed FC',
      fee: 0, swapWith: null, swapWithName: 'F. Musa',
    }), live)
    say(`      swapWith "${dead.swapWith}"  fromClub "${dead.fromClub}" gone ${dead.fromGone}`)
    ok('the partner is still named after being deleted', dead.swapWith === 'F. Musa')
    ok('and his club is still named too',
      dead.fromClub === 'Oshogbo City' && dead.fromGone === true)
    const l2 = arrivalLine([dead], 'Da Newbreed FC')
    say(`      "${l2}"`)
    ok('the exchange still names the man who went the other way',
      l2.includes('for F. Musa'), l2)
  }

  // ================================================================ 4
  rule('A FREE-AGENT SIGNING')
  {
    const m = moveFromRow(row({
      fromClubId: null, fromClubName: null,
      toClubId: MINE, toClubName: 'Da Newbreed FC',
      fee: 12000,
    }), live)
    say(`      fromClub ${m.fromClub}  fromGone ${m.fromGone}`)
    ok('no club and no name is a genuine free agent', m.fromClub === null)
    ok('and it must NOT be called dissolved', m.fromGone === false)

    const line = arrivalLine([m], 'Da Newbreed FC')
    say(`      "${line}"`)
    ok('the line says nothing about a dissolved club', !line.includes('dissolved'), line)

    // and the other direction: sold back into the pool
    const out = moveFromRow(row({
      kind: 'sell', fromClubId: MINE, fromClubName: 'Da Newbreed FC',
      toClubId: null, toClubName: null, fee: 8400,
    }), live)
    ok('going back to the pool is not a dissolved club either', out.toGone === false)
  }

  // ================================================================ 5
  rule('A FORMER-CLUB FIXTURE, WHERE THE CLUB HAS BEEN RENAMED')
  {
    // He left KANO on 12 October, when it was called Jos City. The row says
    // "Jos City". The fixture is against a club now called Kano Rovers.
    const moves = [{
      playerId: 'p-toure', fromClubId: KANO, fromClub: 'Jos City',
      toClubId: MINE, toClub: 'Da Newbreed FC', fee: 40000, at: '2026-10-12T10:00:00Z',
    }]
    const players = [{ id: 'p-toure', name: 'O. Toure', clubId: MINE, rating: 63 }]
    const sides = [{ id: MINE, name: 'Da Newbreed FC' }, { id: KANO, name: 'Kano Rovers' }]

    const found = reunionsIn(players, moves, sides)
    say(`      reunions found: ${found.length}`)
    ok('the reunion is found despite the rename', found.length === 1)
    ok('and the opponent is named as it is called NOW',
      found[0]?.formerClub === 'Kano Rovers', String(found[0]?.formerClub))

    const before = beforeTheMatch(found, new Date('2026-10-24T10:00:00Z'))
    say(`      before: "${before}"`)
    ok('the pre-match line stays non-committal', Boolean(before) && /could face/i.test(String(before)), String(before))

    const after = afterTheMatch(found, {
      startedIds: ['p-toure'], cameOnNames: [], scorerNames: [],
      namesOnThePitch: ['O. Toure'],
    }, new Date('2026-10-24T10:00:00Z'))
    say(`      after:  "${after[0] ?? '(nothing)'}"`)
    ok('the post-match line says he started', after.some((l) => l.includes('started')), String(after[0]))

    // the old name-matching would have found nothing here
    const byNameOnly = reunionsIn(players, moves.map((m) => ({ ...m, fromClubId: undefined, toClubId: undefined })), sides)
    ok('matching on names alone would have MISSED it', byNameOnly.length === 0, String(byNameOnly.length))
  }

  // ================================================================ 6
  rule('THE DECOY: A FREED NAME NOW WORN BY SOMEBODY ELSE')
  {
    // He left RENAMED (then "Oshogbo City"). DECOY is called Oshogbo City
    // today. Facing DECOY is NOT a reunion, and a name match would say it is.
    const moves = [{
      playerId: 'p-asante', fromClubId: RENAMED, fromClub: 'Oshogbo City',
      toClubId: MINE, toClub: 'Da Newbreed FC', fee: 0, at: '2026-10-15T12:00:00Z',
    }]
    const players = [{ id: 'p-asante', name: 'M. Asante', clubId: MINE, rating: 70 }]
    const sides = [{ id: MINE, name: 'Da Newbreed FC' }, { id: DECOY, name: 'Oshogbo City' }]

    ok('facing the club that merely INHERITED the name is not a reunion',
      reunionsIn(players, moves, sides).length === 0)

    const byNameOnly = reunionsIn(
      players, moves.map((m) => ({ ...m, fromClubId: undefined, toClubId: undefined })), sides)
    ok('matching on names alone would have INVENTED one', byNameOnly.length === 1)

    // and against the club he really left, which is now Lagos United
    const real = reunionsIn(players, moves,
      [{ id: MINE, name: 'Da Newbreed FC' }, { id: RENAMED, name: 'Lagos United' }])
    ok('while the real former club is still recognised', real.length === 1)
    ok('and is called by its present name in the story',
      real[0]?.formerClub === 'Lagos United', String(real[0]?.formerClub))
  }

  // ================================================================ 7
  rule('THE CLUB HE IS AT WAS RENAMED AFTER HE JOINED IT')
  {
    // F. Musa, really: he joined on 15 October when the club was called
    // Oshogbo City, and it is called Lagos United today. Matching the
    // stored name against the current one finds no arrival at all, and he
    // silently loses the line saying how he got there. Caught by running
    // the real production rows through these functions (sim/real-lines.ts).
    const m = moveFromRow(row({
      kind: 'swap',
      fromClubId: MINE, fromClubName: 'Da Newbreed FC',
      toClubId: RENAMED, toClubName: 'Oshogbo City',
      fee: 0, swapWith: 'p-asante', swapWithName: 'M. Asante',
    }), live)

    const blind = arrivalLine([m], 'Lagos United')
    say(`      without the id: "${blind}"`)
    ok('matching on the name alone loses the line entirely', blind === '', blind)

    const line = arrivalLine([m], 'Lagos United', new Date('2026-10-23T12:00:00Z'), RENAMED)
    say(`      with the id   : "${line}"`)
    ok('with the id, the arrival is found', line !== '', line)
    ok('and it names the club he came FROM, not the one he joined',
      line.includes('Da Newbreed FC'), line)

    const career = spells([m], 'Lagos United', RENAMED)
    say(`      career: ${career.map((s) => `${s.club}${s.current ? ' (now)' : ''}`).join('  ->  ')}`)
    ok('the career has two spells, not three',
      career.length === 2, String(career.length))
    ok('the club he is at NOW is shown by its present name',
      career[0].club === 'Lagos United' && career[0].current === true, career[0].club)
    ok('and it is not also listed under its old name',
      !career.some((s) => s.club === 'Oshogbo City'), career.map((s) => s.club).join(', '))
    ok('his present club is not called a former club',
      !formerClubs([m], 'Lagos United', RENAMED).includes('Oshogbo City'),
      formerClubs([m], 'Lagos United', RENAMED).join(', '))
  }

  // ================================================================ 8
  rule('ROWS WRITTEN BEFORE 071, IF ANY EVER TURN UP')
  {
    const legacy = moveFromRow(row({
      fromClubId: RENAMED, fromClubName: null,
      toClubId: MINE, toClubName: null, fee: 500,
    }), live)
    ok('an unnamed row falls back to the live club', legacy.fromClub === 'Lagos United', String(legacy.fromClub))
    ok('and is not called dissolved', legacy.fromGone === false)

    const noLookup = moveFromRow(row({ fromClubId: RENAMED, fromClubName: null }))
    ok('with no lookup at all, nothing is claimed either way',
      noLookup.fromClub === null && noLookup.fromGone === false)
  }

  say('')
  say(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
