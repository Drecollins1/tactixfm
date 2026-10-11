/**
 * Tactix FM — does the kick-off list offer the right times?
 *
 * The control Ola could not work has been replaced by a list, and a list is
 * only an improvement if the times in it are ones the database will accept.
 * Every case here is a rejection a manager could otherwise have met.
 */

import './env'
import { kickoffSlots, LEAD_MS, SLOT_MS, MOST_SLOTS } from '../lib/kickoffSlots'

const at = (s: string) => new Date(s).getTime()
let bad = 0
function check(what: string, ok: boolean, saw = '') {
  if (!ok) bad++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}${saw ? '  ->  ' + saw : ''}`)
}

// tonight, for real: the deadline the API returns and a manager opening the
// page at twenty past five
const until = '2026-10-11T20:45:00.000Z'
const now = at('2026-10-11T16:28:00.000Z')
const slots = kickoffSlots(until, now)

console.log('=== THE LIST A MANAGER SEES TONIGHT ===')
console.log('  deadline :', until, '(21:45 WAT)')
console.log('  opened   : 17:28 WAT')
console.log('  slots    :', slots.length)
console.log('  first    :', slots[0]?.label, slots[0]?.value)
console.log('  last     :', slots[slots.length - 1]?.label, slots[slots.length - 1]?.value)

console.log('\n=== EVERY SLOT IS ONE THE DATABASE WILL TAKE ===')
check('none inside the 5-minute floor offer_friendly enforces',
  slots.every((s) => at(s.value) >= now + 5 * 60 * 1000))
check('none at or past the deadline (the "not enough time" rejection)',
  slots.every((s) => at(s.value) <= at(until)))
check('the first is at least the 20-minute lead away',
  slots.length > 0 && at(slots[0].value) >= now + LEAD_MS)
check('all on the quarter hour', slots.every((s) => at(s.value) % SLOT_MS === 0))
check('strictly increasing, no duplicates',
  slots.every((s, i) => i === 0 || at(s.value) > at(slots[i - 1].value)))
check('labels are Lagos time, not this machine\'s',
  slots[0]?.label === new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos', weekday: 'short', hour: '2-digit', minute: '2-digit',
  }).format(new Date(slots[0].value)),
  slots[0]?.label)

console.log('\n=== THE AWKWARD ENDS ===')
check('no deadline yet -> empty, not a crash', kickoffSlots(null, now).length === 0)
check('rubbish deadline -> empty', kickoffSlots('not a date', now).length === 0)
check('deadline already gone -> empty, so the page says so',
  kickoffSlots('2026-10-11T10:00:00.000Z', now).length === 0)
check('deadline inside the lead -> empty',
  kickoffSlots(new Date(now + 10 * 60 * 1000).toISOString(), now).length === 0)
// 17:00 is the first slot after the lead; a deadline exactly there must
// still be offered, since a match booked ON the deadline is in time
check('a deadline landing exactly on a slot still offers it',
  kickoffSlots('2026-10-11T17:00:00.000Z', now).length === 1,
  String(kickoffSlots('2026-10-11T17:00:00.000Z', now).length))
check('a deadline a minute short of that slot offers nothing',
  kickoffSlots('2026-10-11T16:59:00.000Z', now).length === 0,
  String(kickoffSlots('2026-10-11T16:59:00.000Z', now).length))
check('a far deadline is capped, not endless',
  kickoffSlots('2026-10-20T00:00:00.000Z', now).length === MOST_SLOTS,
  String(kickoffSlots('2026-10-20T00:00:00.000Z', now).length))

console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
process.exit(bad === 0 ? 0 : 1)
