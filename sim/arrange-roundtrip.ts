/**
 * Tactix FM — does a confirmed arrangement survive the round trip?
 *
 *   npx --yes tsx sim/arrange-roundtrip.ts
 *
 * READ-ONLY against production: it reads real squads and then does in
 * memory exactly what the route does to the match row. Nothing is written.
 *
 * Phases 1 and 2 are only worth anything if the arrangement STICKS. Ola's
 * conditions were that the confirmed formation, the assigned positions and
 * the engine's formation always agree, and that his saved squad is left
 * alone -- and both of those are claims about what is stored and what is
 * read back, not about what the arranger computes.
 *
 * So this follows one confirmation the whole way:
 *
 *   arrange -> checkArrangement -> ordersFor -> the `orders` jsonb the
 *   route writes to matches.home_orders -> the way teamFor reads it back
 *   -> shapeFor -> the formation the engine plays
 *
 * and then does it again, as a reload would, and as a second change on top
 * of the first would.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { shapeFor } from '../lib/lineup'
import { arrange, checkArrangement, ordersFor, ARRANGEABLE, type Man } from '../lib/arrangeXi'

type Orders = Record<string, { plays?: string | null; push?: number }>

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
  if (!c) fail++
}

/**
 * The route's write, exactly: a man in his own position carries a null
 * `plays`, every other man carries his slot, and anything already in the
 * orders (a push instruction) is kept.
 */
function writeOrders(was: Orders, assignment: Record<string, string>, xi: Man[]): Orders {
  const slots = ordersFor(assignment, xi)
  const orders: Orders = { ...was }
  for (const [id, slot] of Object.entries(slots)) {
    orders[id] = { ...(orders[id] ?? {}), plays: slot }
  }
  return orders
}

/**
 * teamFor's read, exactly (lib/liveMatch.ts): an order given during this
 * match wins over the player's standing setting.
 */
function readBack(xi: Man[], orders: Orders): { position: string; plays?: string | null }[] {
  return xi.map((p) => {
    const o = orders[p.id]
    const plays = o && 'plays' in o ? o.plays : p.plays
    return { position: p.position, plays: plays ?? undefined }
  })
}

;(async () => {
  say(`ARRANGEMENT ROUND TRIP   ${new Date().toISOString()}   (read-only)`)

  const { data: clubs } = await db.from('clubs')
    .select('id, name, selected_formation').not('claimed_by', 'is', null).order('name')

  const squads: { club: string; saved: string | null; xi: Man[] }[] = []
  for (const c of clubs ?? []) {
    const { data: p } = await db.from('players')
      .select('id, name, position, plays').eq('club_id', c.id).eq('squad_role', 'Starting XI')
    if ((p ?? []).length !== 11) continue
    squads.push({
      club: c.name as string,
      saved: c.selected_formation as string | null,
      xi: (p ?? []).map((x) => ({
        id: x.id as string, name: x.name as string,
        position: x.position as string, plays: x.plays as string | null,
      })),
    })
  }
  say(`   ${squads.length} human clubs with a full eleven`)

  rule('1. CONFIRM, STORE, READ BACK, PLAY')
  let wrong = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const a = arrange(s.xi, f)
      const assignment = Object.fromEntries(a.placings.map((p) => [p.id, p.to]))
      if (!checkArrangement(s.xi, f, assignment).ok) { wrong++; continue }
      const orders = writeOrders({}, assignment, s.xi)
      const played = shapeFor(readBack(s.xi, orders), f)
      if (played !== f) {
        wrong++
        say(`   FAIL  ${s.club} / ${f}: stored and read back as ${played}`)
      }
    }
  }
  ok(`all ${squads.length} clubs x ${ARRANGEABLE.length} shapes survive the round trip`,
    wrong === 0, `${wrong} lost`)

  rule('2. A RELOAD CHANGES NOTHING')
  let drift = 0
  for (const s of squads) {
    const a = arrange(s.xi, '4-5-1')
    const assignment = Object.fromEntries(a.placings.map((p) => [p.id, p.to]))
    const orders = writeOrders({}, assignment, s.xi)
    const first = shapeFor(readBack(s.xi, orders), '4-5-1')
    // the page is closed and opened again: the same row, read again
    const second = shapeFor(readBack(s.xi, JSON.parse(JSON.stringify(orders))), '4-5-1')
    if (first !== second || first !== '4-5-1') drift++
  }
  ok('reading the stored row twice gives the same side', drift === 0, `${drift} drifted`)

  rule('3. AND IT STILL HOLDS WITH NO FORMATION STORED')
  say('   A reconnecting page that has lost the pick still sees the men where')
  say('   they stand, so the engine plays the arrangement, not the old shape.')
  let amnesia = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const a = arrange(s.xi, f)
      const assignment = Object.fromEntries(a.placings.map((p) => [p.id, p.to]))
      const orders = writeOrders({}, assignment, s.xi)
      // chosen = null: shapeFor must work it out from the men alone
      const played = shapeFor(readBack(s.xi, orders), null)
      const want = (f === '4-5-1' || f === '4-2-3-1') ? f : f
      if (played !== want) {
        amnesia++
        if (amnesia <= 4) say(`   note  ${s.club} / ${f} reads back as ${played} with no pick stored`)
      }
    }
  }
  ok('the arrangement alone names the shape, with no stored pick',
    amnesia === 0, `${amnesia} differ`)

  rule('4. A SECOND CHANGE BUILDS ON THE FIRST')
  let stacked = 0
  for (const s of squads) {
    const one = arrange(s.xi, '4-5-1')
    const a1 = Object.fromEntries(one.placings.map((p) => [p.id, p.to]))
    const orders1 = writeOrders({}, a1, s.xi)

    // the manager changes his mind: the eleven is now where orders1 put it
    const now: Man[] = s.xi.map((p) => ({
      ...p, plays: (orders1[p.id]?.plays ?? p.plays) ?? null,
    }))
    const two = arrange(now, '5-3-2')
    const a2 = Object.fromEntries(two.placings.map((p) => [p.id, p.to]))
    if (!checkArrangement(now, '5-3-2', a2).ok) { stacked++; continue }
    const orders2 = writeOrders(orders1, a2, now)
    if (shapeFor(readBack(s.xi, orders2), '5-3-2') !== '5-3-2') stacked++
  }
  ok('changing shape twice lands on the second shape', stacked === 0, `${stacked} wrong`)

  rule('5. A PUSH INSTRUCTION SURVIVES A SHAPE CHANGE')
  const s0 = squads[0]
  const victim = s0.xi.find((m) => m.position !== 'GK')!
  const was: Orders = { [victim.id]: { push: 1 } }
  const a = arrange(s0.xi, '4-4-2')
  const assignment = Object.fromEntries(a.placings.map((p) => [p.id, p.to]))
  const after = writeOrders(was, assignment, s0.xi)
  ok('his push instruction is still there', after[victim.id]?.push === 1,
    JSON.stringify(after[victim.id]))
  ok('and he has been given a place too', 'plays' in (after[victim.id] ?? {}))

  rule('6. THE SAVED SQUAD IS NEVER TOUCHED')
  say('   Everything above writes to ONE object, which the route puts in')
  say('   matches.home_orders. Nothing here can reach clubs.selected_formation')
  say('   or players.plays: those columns are not written by this path at all.')
  let naturalsCarryOrders = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const ar = arrange(s.xi, f)
      const asg = Object.fromEntries(ar.placings.map((p) => [p.id, p.to]))
      const o = writeOrders({}, asg, s.xi)
      for (const m of s.xi) {
        if (asg[m.id] === m.position && o[m.id]?.plays !== null) naturalsCarryOrders++
      }
    }
  }
  ok('a man in his own position is stored with a null place, so full time '
    + 'restores him', naturalsCarryOrders === 0, `${naturalsCarryOrders} wrong`)

  rule('7. THE SHAPE ON SCREEN IS THE SHAPE BEING PLAYED')
  say('   control.formation reads m.home_formation; the engine reads shapeFor.')
  say('   Before phase 1 those were two different facts. Now:')
  let disagree = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const ar = arrange(s.xi, f)
      const asg = Object.fromEntries(ar.placings.map((p) => [p.id, p.to]))
      const o = writeOrders({}, asg, s.xi)
      const onScreen = f                                   // matches.home_formation
      const inEngine = shapeFor(readBack(s.xi, o), f)      // teamFor
      if (onScreen !== inEngine) disagree++
    }
  }
  ok(`${squads.length * ARRANGEABLE.length} confirmations, screen and engine agree every time`,
    disagree === 0, `${disagree} disagree`)

  say()
  say(fail === 0 ? 'Every check passed.' : `${fail} FAILED.`)
  say('Nothing was changed.')
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
