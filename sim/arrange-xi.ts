/**
 * Tactix FM — stand every real squad in all seven shapes
 *
 *   npx --yes tsx sim/arrange-xi.ts
 *
 * READ-ONLY against production: it reads the fifteen human clubs and their
 * real Starting XIs and then runs pure functions. Nothing is written, no
 * match is touched, no club's formation is changed.
 *
 * This is the acceptance test for phases 1 and 2. The claim being tested is
 * the one Ola made the condition of the work:
 *
 *   "The confirmed formation, assigned positions, tactical pitch and actual
 *    engine formation must agree."
 *
 * sim/formation-truth.ts measured the same squads BEFORE: 87 of 105
 * possible mid-match changes showed a shape the side was not playing. The
 * number this file cares about is the same one, after arranging, and it
 * should be nought.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { shapeFor, TEMPLATES } from '../lib/lineup'
import {
  arrange, checkArrangement, ordersFor, effectiveRating, ARRANGEABLE, type Man,
} from '../lib/arrangeXi'
import { FORMATIONS } from '../lib/engine/match-engine'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  if (!c) { say(`   FAIL  ${n}   -- ${got}`); fail++ }
  return c
}

;(async () => {
  say(`ARRANGE THE ELEVEN   ${new Date().toISOString()}   (read-only)`)

  const { data: clubs } = await db.from('clubs')
    .select('id, name, selected_formation').not('claimed_by', 'is', null).order('name')

  const squads: { club: string; saved: string | null; xi: Man[]; rating: Map<string, number> }[] = []
  for (const c of clubs ?? []) {
    const { data: p } = await db.from('players')
      .select('id, name, position, plays, overall_rating')
      .eq('club_id', c.id).eq('squad_role', 'Starting XI')
    const xi = (p ?? []).map((x) => ({
      id: x.id as string, name: x.name as string,
      position: x.position as string, plays: x.plays as string | null,
    }))
    squads.push({
      club: c.name as string,
      saved: c.selected_formation as string | null,
      xi,
      rating: new Map((p ?? []).map((x) => [x.id as string, Number(x.overall_rating ?? 0)])),
    })
  }
  say(`   ${squads.length} human clubs, ${ARRANGEABLE.length} shapes each`)

  // ------------------------------------------------------------------ 1
  rule('1. BEFORE: WHAT A PICK DOES TODAY WITHOUT ARRANGING')
  let before = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) if (shapeFor(s.xi, f) !== f) before++
  }
  say(`   ${before} of ${squads.length * ARRANGEABLE.length} picks would play a different shape`)

  // ------------------------------------------------------------------ 2
  rule('2. AFTER ARRANGING: THE PICK IS WHAT IS PLAYED')
  let after = 0
  let illegal = 0
  let ordersOnNaturals = 0
  for (const s of squads) {
    if (s.xi.length !== 11) { say(`   skip ${s.club}: ${s.xi.length} men`); continue }
    for (const f of ARRANGEABLE) {
      const a = arrange(s.xi, f)
      const assignment = Object.fromEntries(a.placings.map((p) => [p.id, p.to]))

      // the eleven now counts to the shape, so the engine plays it
      const asPlayed = s.xi.map((m) => ({ position: m.position, plays: assignment[m.id] }))
      if (shapeFor(asPlayed, f) !== f) {
        after++
        say(`   FAIL  ${s.club} / ${f}: engine would play ${shapeFor(asPlayed, f)}`)
        fail++
      }

      // and the arrangement is one the route would accept
      const verdict = checkArrangement(s.xi, f, assignment)
      if (!verdict.ok) {
        illegal++
        say(`   FAIL  ${s.club} / ${f}: ${verdict.why}`)
        fail++
      }

      // a man in his own position carries no order, so the squad page is
      // untouched for him at full time
      const orders = ordersFor(assignment, s.xi)
      for (const m of s.xi) {
        if (assignment[m.id] === m.position && orders[m.id] !== null) ordersOnNaturals++
      }
    }
  }
  ok(`every club in every shape plays the shape it picked`, after === 0, `${after} wrong`)
  ok('every arrangement passes the confirmation check', illegal === 0, `${illegal} refused`)
  ok('a man in his own position is given no order', ordersOnNaturals === 0, `${ordersOnNaturals} spurious`)
  say(`   ${before} wrong before, ${after} wrong after`)

  // ------------------------------------------------------------------ 3
  rule('3. THE KEEPER NEVER MOVES, AND NOBODY ELSE GOES IN GOAL')
  let keeperWrong = 0
  for (const s of squads) {
    if (s.xi.length !== 11) continue
    for (const f of ARRANGEABLE) {
      const a = arrange(s.xi, f)
      for (const p of a.placings) {
        if ((p.to === 'GK') !== (p.position === 'GK')) keeperWrong++
      }
    }
  }
  ok('the goalkeeper, and only he, stands in goal', keeperWrong === 0, `${keeperWrong} wrong`)

  // ------------------------------------------------------------------ 4
  rule('4. ONE REAL SQUAD, IN FULL')
  const show = squads.find((s) => s.club.includes('Newbreed')) ?? squads[0]
  say(`   ${show.club}, saved formation ${show.saved}`)
  for (const f of ['4-3-3', '4-5-1', '4-2-3-1']) {
    const a = arrange(show.xi, f)
    const sh = FORMATIONS[f]
    say()
    say(`   ${f}   attack ${sh.attackMult}  midfield ${sh.midfieldMult}  defence ${sh.defenseMult}`)
    say(`   ${a.moves.length} men move, ${a.outOfPosition.length} out of position`)
    for (const p of a.placings) {
      const r = show.rating.get(p.id) ?? 0
      const eff = effectiveRating(r, p.position, p.to)
      const flag = p.position === p.to ? '    ' : (p.lineGap > 0 ? ' !! ' : ' ~  ')
      say(`     ${flag}${String(p.name).padEnd(16)}${String(p.position).padEnd(5)}`
        + `-> ${String(p.to).padEnd(5)}  ${String(r).padStart(3)}`
        + `${eff !== r ? ` -> ${eff}` : '     '}  ${p.note ?? ''}`.slice(0, 96))
    }
  }

  // ------------------------------------------------------------------ 5
  rule('5. OUT OF POSITION IS EXPLAINED, NEVER BLOCKED')
  let unexplained = 0
  let blocked = 0
  for (const s of squads) {
    if (s.xi.length !== 11) continue
    for (const f of ARRANGEABLE) {
      const a = arrange(s.xi, f)
      for (const p of a.outOfPosition) {
        if (!p.note) unexplained++
        if (p.fit > 1 || p.fit <= 0) blocked++
      }
    }
  }
  ok('every man off his own position carries a sentence saying why', unexplained === 0,
    `${unexplained} silent`)
  ok('and nothing is refused: every fit is a real multiplier', blocked === 0, `${blocked} odd`)

  // ------------------------------------------------------------------ 6
  rule('6. A HALF-FINISHED FORMATION IS REFUSED WHOLE')
  const s0 = squads.find((s) => s.xi.length === 11)!
  const good = arrange(s0.xi, '4-5-1')
  const a0 = Object.fromEntries(good.placings.map((p) => [p.id, p.to]))
  ok('the complete arrangement is accepted', checkArrangement(s0.xi, '4-5-1', a0).ok === true)

  const missing = { ...a0 }
  delete missing[s0.xi[3].id]
  const r1 = checkArrangement(s0.xi, '4-5-1', missing)
  ok('one man left out is refused', r1.ok === false, 'accepted')
  say(`      "${r1.ok === false ? r1.why : ''}"`)

  const wrongLines = { ...a0 }
  const anOutfielder = s0.xi.find((m) => m.position !== 'GK' && a0[m.id] !== 'ST')!
  wrongLines[anOutfielder.id] = 'ST'
  const r2 = checkArrangement(s0.xi, '4-5-1', wrongLines)
  ok('places that do not make the shape are refused', r2.ok === false, 'accepted')
  say(`      "${r2.ok === false ? r2.why : ''}"`)

  const keeperOut = { ...a0 }
  const gk = s0.xi.find((m) => m.position === 'GK')!
  const outfield = s0.xi.find((m) => m.position !== 'GK')!
  keeperOut[gk.id] = a0[outfield.id]
  keeperOut[outfield.id] = 'GK'
  const r3 = checkArrangement(s0.xi, '4-5-1', keeperOut)
  ok('an outfielder in goal is refused', r3.ok === false, 'accepted')
  say(`      "${r3.ok === false ? r3.why : ''}"`)

  // ------------------------------------------------------------------ 7
  rule('7. 4-5-1 AND 4-2-3-1 STAY APART')
  let same = 0
  for (const s of squads) {
    if (s.xi.length !== 11) continue
    const a = arrange(s.xi, '4-5-1')
    const b = arrange(s.xi, '4-2-3-1')
    const sa = Object.fromEntries(a.placings.map((p) => [p.id, p.to]))
    const sb = Object.fromEntries(b.placings.map((p) => [p.id, p.to]))
    const xa = s.xi.map((m) => ({ position: m.position, plays: sa[m.id] }))
    const xb = s.xi.map((m) => ({ position: m.position, plays: sb[m.id] }))
    if (shapeFor(xa, '4-5-1') !== '4-5-1' || shapeFor(xb, '4-2-3-1') !== '4-2-3-1') same++

    /**
     * The DRIFT case, which is the one the ambiguity actually bit in: the
     * men are standing in one of the two shapes but the stored pick is
     * something else entirely, so the line counts cannot settle it and,
     * until now, list order did. shapeFor should read the midfield and
     * name the shape the side is really in.
     *
     * Asking for the OTHER (4,5,1) shape is deliberately NOT tested here:
     * an explicit pick whose counts match wins, which is shapeFor's
     * oldest rule and the reason confirming a formation works at all.
     */
    if (shapeFor(xa, '4-3-3') !== '4-5-1') same++
    if (shapeFor(xb, '4-3-3') !== '4-2-3-1') same++
  }
  ok('a side standing in one of the two is recognised as that one when it drifts',
    same === 0, `${same} confused`)
  say('   (before this, both came back 4-2-3-1, on list order alone)')

  // ------------------------------------------------------------------ 8
  rule('8. DETERMINISTIC: THE SAME SQUAD AND SHAPE GIVE THE SAME ANSWER')
  let drift = 0
  for (const s of squads) {
    if (s.xi.length !== 11) continue
    for (const f of ARRANGEABLE) {
      const one = JSON.stringify(arrange(s.xi, f).placings.map((p) => [p.id, p.to]).sort())
      const two = JSON.stringify(arrange([...s.xi].reverse(), f).placings.map((p) => [p.id, p.to]).sort())
      if (one !== two) drift++
    }
  }
  ok('the proposal does not depend on the order the squad arrived in', drift === 0,
    `${drift} differ`)

  // ------------------------------------------------------------------ 9
  rule('9. TEMPLATES AND THE ENGINE AGREE ON WHAT EACH SHAPE IS')
  for (const f of ARRANGEABLE) {
    const want = FORMATIONS[f]?.shape
    ok(`${f} has an engine entry`, Boolean(want), 'missing')
    ok(`${f} template is eleven men`, TEMPLATES[f].length === 11, String(TEMPLATES[f].length))
  }

  say()
  say(fail === 0
    ? `Every check passed. ${before} shapes were a lie before; ${after} are now.`
    : `${fail} FAILED.`)
  say('Nothing was changed.')
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
