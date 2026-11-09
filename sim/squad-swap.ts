/**
 * Tactix FM — swapping two men's places, and sending one man somewhere else
 *
 *   npx --yes tsx sim/squad-swap.ts
 *
 * Pure functions. No database, nothing written, no browser.
 *
 * WHAT THIS IS FOR. A manager picked his 83-rated centre-back and his
 * 70-rated centre-back, pressed Swap Players, and neither of them moved
 * (Ola, 9 November, with a recording). The reason is in the old code: a
 * swap exchanged what the two men PLAY, and two centre-backs both play CB,
 * so it exchanged "CB" for "CB" and the drawing -- which was worked out
 * from what they play -- came back identical. The same was true of two
 * strikers, two full-backs, and any other pair of the same position.
 *
 * So a side now carries a second thing beside what each man plays: WHERE HE
 * STANDS. Section 1 is the case that was broken; the rest is everything
 * that had to keep working around it.
 *
 * NOTHING HERE IS A NEW MATCH ADVANTAGE. Section 7 shows that a swap of two
 * men of the same position changes not one value the engine reads -- the
 * arrangement is a drawing, and the drawing is not the team.
 */
import './env'
import {
  diffLineup, fitOf, lineupOf, placeOnPitch, playsValue, reshape, slotsFor,
  spotsOf, swapSpots, validSpots, wantOf,
} from '../lib/squadShape'
import type { Lineup, Man, Shape, Spots, Want } from '../lib/squadShape'
import { FORMATIONS } from '../lib/engine/match-engine'
import { generateAtPositions } from '../lib/playerGenerator'
import { FORMATION_XI, seedRandom } from './harness'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}
const same = (name: string, got: unknown, want: unknown) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want),
    `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)

const SHAPES: Record<string, Shape> = Object.fromEntries(
  Object.entries(FORMATIONS).map(([n, f]) => [n, (f as { shape: Shape }).shape]),
)
const slotsOf = (f: string) => slotsFor(f, SHAPES[f])

/** A side of exactly these positions, from the game's own generator. */
function squadAt(positions: string[]): Man[] {
  return generateAtPositions('Gold', positions as never).map((g, i) => ({
    id: `p${i}`,
    name: g.name,
    position: g.position,
    overall_rating: g.overall_rating,
  }))
}

const own = (xi: Man[]): Want => new Map(xi.map((p) => [p.id, p.position]))

/** Where each man is drawn: id -> the place he stands in, by name and side. */
const drawing = (xi: Man[], want: Want, f: string, spots: Spots | null = null) =>
  Object.fromEntries(
    placeOnPitch(xi, want, slotsOf(f), spots)
      .map((p) => [p.player.id, `${p.slot.pos}@${p.slot.x}`]),
  )

/**
 * What the page does when Swap Players is pressed on two men already in the
 * eleven. Written out here because there is no way to reach the page's own
 * handler without a browser, a session and a database -- but it is the same
 * three steps, in the same order, through the same exported functions.
 */
function swapTwo(xi: Man[], want: Want, f: string, spots: Spots | null, a: string, b: string) {
  const here = spots ?? spotsOf(placeOnPitch(xi, want, slotsOf(f)))
  const A = want.get(a) ?? ''
  const B = want.get(b) ?? ''
  const next: Want = new Map(want)
  next.set(a, B)
  next.set(b, A)
  return { want: next, spots: swapSpots(here, a, b) }
}

say('SWAPPING TWO MEN, AND SENDING ONE MAN SOMEWHERE ELSE')

const restore = seedRandom(11)
const XI = squadAt(FORMATION_XI['4-4-2'] as string[])
restore()

const F = '4-4-2'
const WANT = own(XI)
const CB = XI.filter((p) => p.position === 'CB')
const ST = XI.filter((p) => p.position === 'ST')
const before = drawing(XI, WANT, F)

/* ------------------------------------------------------------------- 1 */
rule('1. TWO CENTRE-BACKS CHANGE PLACES')
/**
 * The reported bug, exactly: two men of the SAME position, swapped. Before
 * this change the drawing came back byte for byte identical, which is what
 * the manager saw -- a button that did nothing at all.
 */
say(`   ${CB[0].name} (${CB[0].overall_rating}) and ${CB[1].name} (${CB[1].overall_rating}), both CB`)
const one = swapTwo(XI, WANT, F, null, CB[0].id, CB[1].id)
const afterOne = drawing(XI, one.want, F, one.spots)
say(`   ${CB[0].name}: ${before[CB[0].id]} -> ${afterOne[CB[0].id]}`)
say(`   ${CB[1].name}: ${before[CB[1].id]} -> ${afterOne[CB[1].id]}`)
ok('THEY ACTUALLY CHANGE PLACES', before[CB[0].id] !== afterOne[CB[0].id])
same('each takes the place the other had',
  [afterOne[CB[0].id], afterOne[CB[1].id]],
  [before[CB[1].id], before[CB[0].id]])

const movedOthers = XI.filter((p) => p.id !== CB[0].id && p.id !== CB[1].id)
  .filter((p) => before[p.id] !== afterOne[p.id])
ok('AND NOBODY ELSE MOVES', movedOthers.length === 0,
  movedOthers.map((p) => p.name).join(', '))

/* ------------------------------------------------------------------- 2 */
rule('2. TWO STRIKERS, THE SAME WAY')
const two = swapTwo(XI, WANT, F, null, ST[0].id, ST[1].id)
const afterTwo = drawing(XI, two.want, F, two.spots)
same('the two forwards exchange places',
  [afterTwo[ST[0].id], afterTwo[ST[1].id]],
  [before[ST[1].id], before[ST[0].id]])
ok('and nobody else moves',
  XI.filter((p) => p.id !== ST[0].id && p.id !== ST[1].id)
    .every((p) => before[p.id] === afterTwo[p.id]))

/* ------------------------------------------------------------------- 3 */
rule('3. A DEFENDER AND A FORWARD: PLACES AND POSITIONS BOTH')
/**
 * The other half of the recording. Here the two men play different
 * positions, so the swap changes what they play as well as where they
 * stand -- and the engine charges for it, two lines being 0.75.
 */
const back = CB[0]
const front = ST[0]
const three = swapTwo(XI, WANT, F, null, back.id, front.id)
const afterThree = drawing(XI, three.want, F, three.spots)
same('the defender now plays striker', three.want.get(back.id), 'ST')
same('and the striker now plays centre-back', three.want.get(front.id), 'CB')
same('they stand where the other stood',
  [afterThree[back.id], afterThree[front.id]],
  [before[front.id], before[back.id]])
same('two lines from home costs a quarter of a man', fitOf('CB', 'ST'), 0.75)
/**
 * ONE DECISION, TWO CHANGES, NOT THREE. Each man is named once, for the
 * position he was sent to. Adding "and they also changed places" counts
 * the same decision twice, which is what the first version of this did.
 */
{
  const was = lineupOf(XI, WANT, F, 'balanced', [],
    spotsOf(placeOnPitch(XI, WANT, slotsOf(F))))
  const now = lineupOf(XI, three.want, F, 'balanced', [], three.spots)
  const list = diffLineup(was, now)
  say(`   ${list.length} change(s): ${list.map((c) => c.kind).join(', ')}`)
  same('two changes, one for each man', list.length, 2)
  ok('and neither of them is counted twice', list.every((c) => c.kind === 'moved'))
}
say(`   ${back.name} ${back.overall_rating} -> ${Math.round(back.overall_rating * 0.75)}`
  + ` at striker, ${front.name} ${front.overall_rating}`
  + ` -> ${Math.round(front.overall_rating * 0.75)} at centre-back`)
ok('which is the arithmetic behind the numbers in the recording',
  Math.round(83 * fitOf('CB', 'ST')) === 62 && Math.round(75 * fitOf('ST', 'CB')) === 56)

/* ------------------------------------------------------------------- 4 */
rule('4. ONE MAN SENT SOMEWHERE ELSE, AND NOBODY ELSE DISTURBED')
/**
 * The "Plays as" grid. It changes what ONE man plays and touches nothing
 * else: not another man's position, not another man's place.
 */
const grid: Want = new Map(WANT)
const mid = XI.find((p) => p.position === 'CM')!
grid.set(mid.id, 'CAM')
const held = spotsOf(placeOnPitch(XI, WANT, slotsOf(F)))
const afterGrid = drawing(XI, grid, F, held)
same('he plays where he was sent', grid.get(mid.id), 'CAM')
ok('every other man still plays what he played',
  XI.filter((p) => p.id !== mid.id).every((p) => grid.get(p.id) === WANT.get(p.id)))
ok('AND EVERY MAN STANDS WHERE HE STOOD, INCLUDING HIM',
  XI.every((p) => before[p.id] === afterGrid[p.id]))
same('a move inside his own line is free', fitOf('CM', 'CAM'), 1)

/* ------------------------------------------------------------------- 5 */
rule('5. SAVE, RELOAD, UNDO')
/**
 * A pure change of places changes nothing a save used to store, so it has
 * to be something a save stores now -- or Save would be greyed out and the
 * arrangement would die with the page.
 */
const savedLine: Lineup = lineupOf(XI, WANT, F, 'balanced', [], held)
const nowLine: Lineup = lineupOf(XI, one.want, F, 'balanced', [], one.spots)
const changes = diffLineup(savedLine, nowLine)
say(`   ${changes.length} change(s): ${changes.map((c) => c.kind).join(', ')}`)
ok('A SWAP OF TWO CENTRE-BACKS IS SOMETHING TO SAVE', changes.length === 1)
ok('and it is named as a change of places, not of position',
  changes[0]?.kind === 'stand')
same('naming exactly the two men who moved',
  changes[0]?.kind === 'stand' ? [...changes[0].ids].sort() : [],
  [CB[0].id, CB[1].id].sort())

// reloading: the eleven comes back with the places that were stored
const reloaded = drawing(XI, one.want, F, new Map(Object.entries(nowLine.spots)))
same('RELOADING PUTS EVERY MAN BACK WHERE HE WAS SAVED', reloaded, afterOne)
same('and there is then nothing left to save',
  diffLineup(nowLine, lineupOf(XI, one.want, F, 'balanced', [],
    new Map(Object.entries(nowLine.spots)))).length, 0)

// Undo all is a reload of what was stored
same('UNDO ALL IS THE ARRANGEMENT THAT WAS STORED',
  drawing(XI, WANT, F, new Map(Object.entries(savedLine.spots))), before)

/* ------------------------------------------------------------------- 6 */
rule('6. A CHANGE OF SHAPE STILL WORKS')
/**
 * Slot numbers belong to a shape. 4-4-2's slot 5 is a midfielder's place
 * and 3-5-2's is not, so an arrangement cannot be carried across -- it is
 * dropped, and the drawing is worked out again, which is what it did
 * before any of this existed.
 */
for (const f of ['3-5-2', '4-3-3', '4-2-3-1', '4-5-1', '5-3-2', '5-4-1']) {
  const out = reshape(XI, one.want, slotsOf(f))
  const drawn = placeOnPitch(XI, out.want, slotsOf(f), null)
  ok(`${f}: all eleven are drawn`, drawn.length === 11, String(drawn.length))
  const places = new Set(drawn.map((p) => p.index))
  ok(`${f}: no two men in one place`, places.size === 11, String(places.size))
}

/* ------------------------------------------------------------------- 7 */
rule('7. A CHANGE OF PLACES IS NOT A CHANGE TO THE TEAM')
/**
 * Ola: "Don't introduce new match-engine advantages for left/right
 * placement." The engine reads `plays` and nothing else; a swap of two men
 * of the same position leaves every one of those values untouched.
 */
same('not one value the engine reads has changed',
  lineupOf(XI, one.want, F, 'balanced').plays,
  lineupOf(XI, WANT, F, 'balanced').plays)
ok('because both men play what they always played',
  playsValue(CB[0].position, wantOf(CB[0], one.want)) === null &&
  playsValue(CB[1].position, wantOf(CB[1], one.want)) === null)

/* ------------------------------------------------------------------- 8 */
rule('8. A NONSENSE ARRANGEMENT IS IGNORED, NOT OBEYED')
/**
 * Stored places can go stale -- a man sold, a side changed by another
 * route, a row written before this existed. An arrangement is therefore
 * all or nothing: it is used only when it is a complete, one-to-one answer
 * for exactly these men, and otherwise the drawing is worked out the way it
 * always was.
 */
const good = spotsOf(placeOnPitch(XI, WANT, slotsOf(F)))
ok('a complete arrangement is usable', validSpots(XI, WANT, slotsOf(F), good))
const dup: Spots = new Map(good)
dup.set(CB[0].id, good.get(CB[1].id)!)
ok('two men in one place is not', !validSpots(XI, WANT, slotsOf(F), dup))
const short: Spots = new Map(good)
short.delete(CB[0].id)
ok('a man with nowhere to stand is not', !validSpots(XI, WANT, slotsOf(F), short))
const far: Spots = new Map(good)
far.set(CB[0].id, 99)
ok('a place that does not exist is not', !validSpots(XI, WANT, slotsOf(F), far))
const gk = XI.find((p) => p.position === 'GK')!
const outfield = XI.find((p) => p.position === 'CM')!
const swapped: Spots = new Map(good)
swapped.set(gk.id, good.get(outfield.id)!)
swapped.set(outfield.id, good.get(gk.id)!)
ok('and a keeper out of his goal is not', !validSpots(XI, WANT, slotsOf(F), swapped))
same('an unusable arrangement draws exactly what no arrangement draws',
  drawing(XI, WANT, F, dup), before)

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
say('Nothing was written.')
if (fail) process.exit(1)
