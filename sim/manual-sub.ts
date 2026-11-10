/**
 * Tactix FM — choosing your own substitute, by hand (lib/manualSub.ts)
 *
 *   npx --yes tsx sim/manual-sub.ts
 *
 * Pure function, no database, nothing written.
 *
 * WHAT MATTERS HERE (Ola, 10 November, narrated recording). He picked 4-3-3,
 * auto-pick stood a CAM at RW, and he wanted the striker on his bench there
 * instead. He tapped the man, he tapped the striker, and nothing happened --
 * the bench had no handler, and the proposal's own type said manual never
 * reaches it.
 *
 * So these checks are about an OVERRIDE and its limits:
 *
 *   the man you pick keeps his SLOT -- this overrules auto-pick's choice of
 *   player, never its shape;
 *
 *   what it costs is the number auto-pick would have printed, because a
 *   manager comparing the two must be reading the same scale;
 *
 *   it never invents a substitution he does not have left, and swapping one
 *   proposed substitute for another is ONE change, not two;
 *
 *   and it can be undone one man at a time, without throwing the proposal
 *   away.
 *
 * It does not, and must not, decide WHEN anything happens. Confirm queues;
 * the stoppage makes it. Nothing here touches that.
 */
import { bringOnFromBench, sendBackToBench, type Draft, type BenchMan } from '../lib/manualSub'
import { effectiveRating } from '../lib/arrangeXi'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

const man = (
  id: string, name: string, position: string, to: string, rating: number,
) => ({
  id, name, position, from: position, to,
  moved: position !== to, lineGap: 0,
  fit: effectiveRating(rating, position, to) / rating,
  note: null, rating,
  effective: effectiveRating(rating, position, to),
  freshness: 90,
})

/** The side from the recording: a CAM standing at RW in a 4-3-3. */
const draft: Draft = {
  placings: [
    man('gk', 'M. Okonkwo', 'GK', 'GK', 94),
    man('lb', 'I. Owusu', 'RB', 'LB', 94),
    man('cb1', 'O. Mensah', 'CB', 'CB', 99),
    man('cb2', 'E. Okonkwo', 'CB', 'CB', 94),
    man('rb', 'F. Okafor', 'RB', 'RB', 90),
    man('cm1', 'M. Dembele', 'LM', 'CM', 99),
    man('cm2', 'U. Diallo', 'CAM', 'CM', 93),
    man('cm3', 'S. Diallo', 'CAM', 'CM', 92),
    man('lw', 'A. Babatunde', 'LW', 'LW', 92),
    man('st', 'M. Mensah', 'ST', 'ST', 88),
    man('rw', 'O. Babatunde', 'CAM', 'RW', 80),
  ],
  subs: [],
}

const toure: BenchMan = {
  id: 'toure', name: 'K. Toure', position: 'ST', rating: 80, freshness: 100, injured: false,
}
const hurt: BenchMan = { ...toure, id: 'hurt', name: 'T. Diallo', injured: true }
const keeper: BenchMan = {
  id: 'gk2', name: 'S. Chukwu', position: 'GK', rating: 90, freshness: 100, injured: false,
}

rule('1. THE STRIKER GOES WHERE THE MAN HE REPLACES WAS STANDING')
const first = bringOnFromBench(draft, 'rw', toure, 5)
ok('the tap is accepted', first.ok === true, JSON.stringify(first))
if (!first.ok) { say('cannot go on'); process.exit(1) }

const at = first.placings.find((p) => p.id === 'toure')
ok('he is in the side', Boolean(at), JSON.stringify(first.placings.map((p) => p.id)))
ok('in the slot the man he replaced held, not a slot of his own',
  at?.to === 'RW', String(at?.to))
ok('and the CAM is gone from the eleven',
  !first.placings.some((p) => p.id === 'rw'))
ok('the eleven is still eleven', first.placings.length === 11, String(first.placings.length))
ok('he is marked as coming from the bench', at?.from === 'bench', String(at?.from))

rule('2. WHAT IT COSTS IS THE NUMBER AUTO-PICK WOULD HAVE PRINTED')
/**
 * AND IT IS THE ENGINE'S NUMBER, NOT A FLATTERING ONE.
 *
 * A striker at RW is no loss at all -- effectiveRating says 80 of 80 -- and
 * that is the whole of Ola's complaint in one figure: auto-pick stood a CAM
 * there, worth about 10% less, when the bench held a man who is worth his
 * full rating in that slot. The override must report that honestly in both
 * directions, so this checks the no-loss case AND a ruinous one.
 */
ok('his worth there is the engine\'s own reading of it',
  at?.effective === effectiveRating(80, 'ST', 'RW'),
  `${at?.effective} vs ${effectiveRating(80, 'ST', 'RW')}`)
ok('a striker at RW loses nothing, and is not pretended to',
  at?.effective === 80, String(at?.effective))
ok('the note still says what he is and where he is playing',
  at?.note === 'A ST playing RW.', String(at?.note))
ok('and claims no loss that the engine does not apply',
  !/gives about/.test(at?.note ?? ''), String(at?.note))

/* the man auto-pick actually chose, for comparison: a CAM in the same slot */
const cam = draft.placings.find((p) => p.id === 'rw')
ok('while the CAM auto-pick put there IS worth less',
  (cam?.effective ?? 0) < (cam?.rating ?? 0), `${cam?.effective} of ${cam?.rating}`)

/* and a ruinous choice is reported as one */
const silly = bringOnFromBench(draft, 'rw', keeper, 5)
ok('a goalkeeper at RW is allowed -- it is the manager\'s side', silly.ok === true)
if (silly.ok) {
  const gk = silly.placings.find((p) => p.id === 'gk2')
  ok('but he is worth far less there', (gk?.effective ?? 0) < 90, String(gk?.effective))
  ok('and the note says by how much',
    /^A GK playing RW\. He gives about \d+% less there\.$/.test(gk?.note ?? ''),
    String(gk?.note))
}

rule('3. IT IS ONE CHANGE, SAID ONCE, FOR THE QUEUE')
ok('exactly one change is wanted', first.subs.length === 1, JSON.stringify(first.subs))
ok('the right man goes off', first.subs[0]?.offId === 'rw', first.subs[0]?.offId)
ok('the right man comes on', first.subs[0]?.onId === 'toure', first.subs[0]?.onId)
ok('into the right slot', first.subs[0]?.slot === 'RW', first.subs[0]?.slot)
ok('with both names for the queue to read',
  first.subs[0]?.offName === 'O. Babatunde' && first.subs[0]?.onName === 'K. Toure',
  JSON.stringify(first.subs[0]))

rule('4. CHANGING YOUR MIND ABOUT A SUBSTITUTE IS NOT A SECOND SUBSTITUTION')
const second = bringOnFromBench(first, 'toure', keeper, 5)
ok('swapping one proposed substitute for another is allowed', second.ok === true,
  JSON.stringify(second))
if (second.ok) {
  ok('it is still ONE change', second.subs.length === 1, JSON.stringify(second.subs))
  ok('and the man going off is still the one who was on the pitch',
    second.subs[0]?.offId === 'rw', JSON.stringify(second.subs[0]))
  ok('not the substitute who never got on', second.subs[0]?.offId !== 'toure')
  ok('the newcomer takes the same slot', second.subs[0]?.slot === 'RW', second.subs[0]?.slot)
  ok('and K. Toure is out of the eleven again',
    !second.placings.some((p) => p.id === 'toure'))
}

rule('4b. A SUBSTITUTE AUTO-PICK IS ALREADY BRINGING ON CAN BE MOVED')
/**
 * Found on the bench, 10 November. Auto-pick's own 4-3-3 had already brought
 * the bench striker on at ST; tapping him for the man standing at LW could
 * only mean "put him there instead". Refusing with "he is already coming on"
 * was true and useless, and sending him back was worse -- it undid a change
 * the manager had not asked to undo.
 */
const atSt = bringOnFromBench(draft, 'st', toure, 5)
ok('the striker is first brought on at ST', atSt.ok === true)
if (atSt.ok) {
  const moved = bringOnFromBench(atSt, 'rw', toure, 5, {
    id: 'st', name: 'M. Mensah', position: 'ST', rating: 88, freshness: 90, plays: 'ST',
  })
  ok('and can then be moved to RW instead', moved.ok === true,
    moved.ok ? '' : moved.why)
  if (moved.ok) {
    ok('he is at RW now', moved.placings.find((p) => p.id === 'toure')?.to === 'RW',
      String(moved.placings.find((p) => p.id === 'toure')?.to))
    ok('the man he was standing in for at ST is back',
      moved.placings.find((p) => p.id === 'st')?.to === 'ST')
    ok('the man at RW is the one making way now',
      moved.subs.length === 1 && moved.subs[0].offId === 'rw', JSON.stringify(moved.subs))
    ok('and it is still ONE change', moved.subs.length === 1, JSON.stringify(moved.subs))
    ok('the eleven is still eleven', moved.placings.length === 11, String(moved.placings.length))
  }
  const blind = bringOnFromBench(atSt, 'rw', toure, 5)
  ok('without being told who he was replacing, it still refuses rather than guessing',
    blind.ok === false, blind.ok ? 'allowed' : blind.why)
}

rule('5. THE LIMITS IT MUST NEVER STEP OVER')
const injured = bringOnFromBench(draft, 'rw', hurt, 5)
ok('an injured substitute cannot come on', injured.ok === false,
  injured.ok ? 'allowed' : injured.why)
ok('and he is told why', !injured.ok && injured.why.includes('injured'),
  injured.ok ? '' : injured.why)

const twice = first.ok ? bringOnFromBench(first, 'st', toure, 5) : null
ok('the same man cannot come on twice', twice?.ok === false,
  twice && !twice.ok ? twice.why : 'allowed')

const none = bringOnFromBench(draft, 'rw', toure, 0)
ok('with no substitutions left, nothing is proposed', none.ok === false,
  none.ok ? 'allowed' : none.why)
ok('and the refusal says so plainly',
  !none.ok && none.why === 'You have no substitutions left.', none.ok ? '' : none.why)

/* one left: the first is allowed, a SECOND, different change is not */
const oneLeft = bringOnFromBench(draft, 'rw', toure, 1)
ok('one change is allowed when one is left', oneLeft.ok === true)
const overdrawn = oneLeft.ok ? bringOnFromBench(oneLeft, 'st', keeper, 1) : null
ok('a second one is refused', overdrawn?.ok === false,
  overdrawn && !overdrawn.ok ? overdrawn.why : 'allowed')
ok('and the refusal counts what is left',
  Boolean(overdrawn && !overdrawn.ok && overdrawn.why.includes('1 substitution left')),
  overdrawn && !overdrawn.ok ? overdrawn.why : '')
/* but changing the one he has already proposed still is */
const rethink = oneLeft.ok ? bringOnFromBench(oneLeft, 'toure', keeper, 1) : null
ok('while changing his mind about that one still is', rethink?.ok === true,
  rethink && !rethink.ok ? rethink.why : '')

const nobody = bringOnFromBench(draft, 'not-a-man', toure, 5)
ok('a man who is not in the side cannot be replaced', nobody.ok === false,
  nobody.ok ? 'allowed' : nobody.why)

rule('6. AND IT CAN BE TAKEN BACK, ONE MAN AT A TIME')
const back = first.ok
  ? sendBackToBench(first, 'toure', {
    id: 'rw', name: 'O. Babatunde', position: 'CAM', rating: 80, freshness: 90, plays: 'RW',
  })
  : null
ok('a substitute who has not gone on can be sent back', back?.ok === true,
  back && !back.ok ? back.why : '')
if (back?.ok) {
  ok('the man he was replacing is back in the side',
    back.placings.some((p) => p.id === 'rw'))
  ok('in the same slot', back.placings.find((p) => p.id === 'rw')?.to === 'RW')
  ok('the substitute is gone from the eleven',
    !back.placings.some((p) => p.id === 'toure'))
  ok('and no change is wanted any more', back.subs.length === 0, JSON.stringify(back.subs))
  ok('the eleven is still eleven', back.placings.length === 11, String(back.placings.length))
}
const notOn = sendBackToBench(draft, 'toure', {
  id: 'rw', name: 'O. Babatunde', position: 'CAM', rating: 80, freshness: 90, plays: 'RW',
})
ok('and sending back a man who was never coming on is refused', notOn.ok === false,
  notOn.ok ? 'allowed' : notOn.why)

rule('7. WHAT IT DOES NOT TOUCH')
/* The shape is auto-pick's; this only says who stands in it. Every other
   man, and every other slot, must come through untouched. */
if (first.ok) {
  const before = draft.placings.filter((p) => p.id !== 'rw')
    .map((p) => `${p.id}@${p.to}`).sort().join(',')
  const after = first.placings.filter((p) => p.id !== 'toure')
    .map((p) => `${p.id}@${p.to}`).sort().join(',')
  ok('nobody else moved an inch', before === after, `${before}\n   vs ${after}`)
  ok('and the draft it was given is unchanged',
    draft.subs.length === 0 && draft.placings.some((p) => p.id === 'rw'))
}

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
if (fail) process.exit(1)
