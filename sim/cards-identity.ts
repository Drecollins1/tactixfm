/**
 * Tactix FM — a card belongs to a man, not to a name.
 *
 * Pure checks on lib/bookings.ts. Connects to nothing: no production, no
 * bench, no database at all. The bench tests that need real rows come with
 * the suspension work, once the policy is approved.
 *
 *   npx tsx sim/cards-identity.ts
 */
import { readBookings, bookingOf, sentOffIds, type BookingEvent, type BookingPerson } from '../lib/bookings'

let pass = 0
const fail: string[] = []

function ok(what: string, cond: boolean, detail = '') {
  if (cond) { pass++; return }
  fail.push(`${what}${detail ? `\n      ${detail}` : ''}`)
}

const squad: BookingPerson[] = [
  { id: 'p1', name: 'S. Adjei' },
  { id: 'p2', name: 'S. Adjei' },     // two men, one name -- this really happened
  { id: 'p3', name: 'K. Mensah' },
  { id: 'p4', name: 'O. Babatunde' },
]

const card = (minute: number, type: string, player: string | null, playerId?: string | null): BookingEvent =>
  ({ minute, type, team: 'home', player, playerId })

console.log('A CARD BELONGS TO A MAN, NOT TO A NAME')
console.log('='.repeat(62))

/* 1 ---------------------------------------------------------------------- */
console.log('\n1. A CARD WITH AN ID GOES TO THAT MAN')
{
  const r = readBookings([card(12, 'yellow_card', 'S. Adjei', 'p2')], squad)
  ok('the booked man carries it', bookingOf(r, 'p2').yellows === 1)
  ok('his namesake carries nothing', bookingOf(r, 'p1').yellows === 0)
  ok('nothing is unattributed', r.unattributed.length === 0)
  console.log(`   p2 yellows ${bookingOf(r, 'p2').yellows}, p1 yellows ${bookingOf(r, 'p1').yellows}  PASS`)
}

/* 2 ---------------------------------------------------------------------- */
console.log('\n2. TWO MEN SHARING A NAME, AND NO ID: NEITHER IS GUESSED AT')
{
  const r = readBookings([card(30, 'yellow_card', 'S. Adjei')], squad)
  ok('neither namesake is marked', bookingOf(r, 'p1').yellows === 0 && bookingOf(r, 'p2').yellows === 0)
  ok('it is reported instead', r.unattributed.length === 1)
  ok('and says why', r.unattributed[0]?.why === 'no-id-and-name-shared', JSON.stringify(r.unattributed[0]))
  console.log(`   unattributed: ${r.unattributed[0]?.why}  PASS`)
}

/* 3 ---------------------------------------------------------------------- */
console.log('\n3. AN OLD RECORDING WITH AN UNAMBIGUOUS NAME IS STILL READ')
{
  const r = readBookings([card(44, 'yellow_card', 'K. Mensah')], squad)
  ok('the one K. Mensah carries it', bookingOf(r, 'p3').yellows === 1)
  ok('nothing is unattributed', r.unattributed.length === 0)
  console.log(`   p3 yellows ${bookingOf(r, 'p3').yellows}  PASS`)
}

/* 4 ---------------------------------------------------------------------- */
console.log('\n4. A NAME NOBODY ANSWERS TO IS NOT PINNED ON ANYONE')
{
  const r = readBookings([card(50, 'red_card', 'A. Stranger')], squad)
  ok('nobody is sent off', sentOffIds(r).size === 0)
  ok('it is reported', r.unattributed[0]?.why === 'no-id-and-name-unknown')
  console.log(`   unattributed: ${r.unattributed[0]?.why}  PASS`)
}

/* 5 ---------------------------------------------------------------------- */
console.log('\n5. AN ID FOR A MAN NO LONGER IN THE SQUAD IS NOT REASSIGNED')
{
  const r = readBookings([card(55, 'yellow_card', 'S. Adjei', 'gone')], squad)
  ok('neither namesake inherits it', bookingOf(r, 'p1').yellows === 0 && bookingOf(r, 'p2').yellows === 0)
  ok('it is reported', r.unattributed.length === 1)
  console.log(`   p1 ${bookingOf(r, 'p1').yellows}, p2 ${bookingOf(r, 'p2').yellows}, unattributed 1  PASS`)
}

/* 6 ---------------------------------------------------------------------- */
console.log('\n6. TWO YELLOWS IN ONE MATCH ARE COUNTED AS TWO')
{
  const r = readBookings([
    card(20, 'yellow_card', 'K. Mensah', 'p3'),
    card(70, 'yellow_card', 'K. Mensah', 'p3'),
  ], squad)
  ok('both are counted', bookingOf(r, 'p3').yellows === 2)
  ok('he is NOT sent off by this module', bookingOf(r, 'p3').sentOff === false)
  console.log(`   p3 yellows ${bookingOf(r, 'p3').yellows}, sentOff ${bookingOf(r, 'p3').sentOff}`)
  console.log('   (the second-yellow dismissal is an ENGINE rule and is not yet written;')
  console.log('    this module reports what was recorded, it does not invent a sending-off)  PASS')
}

/* 7 ---------------------------------------------------------------------- */
console.log('\n7. A RED CARD SENDS THAT MAN OFF, AND RECORDS THE MINUTE')
{
  const r = readBookings([
    card(33, 'yellow_card', 'O. Babatunde', 'p4'),
    card(61, 'red_card', 'O. Babatunde', 'p4'),
  ], squad)
  const b = bookingOf(r, 'p4')
  ok('he is sent off', b.sentOff === true)
  ok('at the right minute', b.sentOffAt === 61, `got ${b.sentOffAt}`)
  ok('his yellow still stands', b.yellows === 1)
  ok('only he is off', sentOffIds(r).size === 1 && sentOffIds(r).has('p4'))
  console.log(`   p4 sentOff at ${b.sentOffAt}, yellows ${b.yellows}  PASS`)
}

/* 8 ---------------------------------------------------------------------- */
console.log('\n8. THE EARLIEST RED IS THE ONE THAT COUNTS, IN ANY ORDER')
{
  const r = readBookings([
    card(80, 'red_card', 'K. Mensah', 'p3'),
    card(40, 'red_card', 'K. Mensah', 'p3'),
  ], squad)
  ok('the minute is the first one', bookingOf(r, 'p3').sentOffAt === 40, `got ${bookingOf(r, 'p3').sentOffAt}`)
  console.log(`   sentOffAt ${bookingOf(r, 'p3').sentOffAt}  PASS`)
}

/* 9 ---------------------------------------------------------------------- */
console.log('\n9. READING TWICE CHANGES NOTHING (A RELOAD IS NOT A SECOND CARD)')
{
  const events = [
    card(20, 'yellow_card', 'K. Mensah', 'p3'),
    card(61, 'red_card', 'O. Babatunde', 'p4'),
  ]
  const a = readBookings(events, squad)
  const b = readBookings(events, squad)
  const c = readBookings([...events, ...[]], squad)
  ok('same yellows', bookingOf(a, 'p3').yellows === 1 && bookingOf(b, 'p3').yellows === 1 && bookingOf(c, 'p3').yellows === 1)
  ok('same sendings-off', sentOffIds(a).size === 1 && sentOffIds(b).size === 1)
  ok('the source events are untouched', events.length === 2)
  console.log('   read three times, still one yellow and one red  PASS')
}

/* 10 --------------------------------------------------------------------- */
console.log('\n10. A SUBSTITUTED MAN KEEPS HIS CARD')
{
  // The squad passed in is EVERYONE, not the eleven, so a man who has gone
  // off still reads as booked.
  const r = readBookings([
    card(15, 'yellow_card', 'K. Mensah', 'p3'),
    { minute: 62, type: 'substitution', team: 'home', player: 'K. Mensah' },
  ], squad)
  ok('the card survives the substitution', bookingOf(r, 'p3').yellows === 1)
  ok('the substitution is not a card', r.unattributed.length === 0)
  console.log(`   p3 yellows ${bookingOf(r, 'p3').yellows} after coming off  PASS`)
}

/* ------------------------------------------------------------------------ */
console.log('\n' + '='.repeat(62))
if (fail.length) {
  console.log(`${pass} passed, ${fail.length} FAILED\n`)
  for (const f of fail) console.log('  FAIL  ' + f)
  process.exit(1)
}
console.log(`Every check passed (${pass}).`)
