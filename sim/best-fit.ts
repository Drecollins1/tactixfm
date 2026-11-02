/**
 * Tactix FM — does Auto-pick Best Fit pick a sensible side?
 *
 *   npx --yes tsx sim/best-fit.ts
 *
 * READ-ONLY against production: it reads the fifteen human clubs, their
 * elevens and their benches, then runs pure functions. Nothing is written,
 * no substitution is made, no match is touched.
 *
 * Ola, chat 92: "Automatically propose the strongest suitable XI and
 * positional arrangement using the current players and eligible
 * substitutes. Consider effective ratings, natural positions, positional
 * penalties and fitness." And, separately and more firmly: "Never silently
 * use a substitution."
 *
 * So the things worth proving are that it is STRONGER, that it is LEGAL,
 * and that it never proposes more changes than the manager has left.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { shapeFor, TEMPLATES } from '../lib/lineup'
import {
  bestFit, arrange, checkArrangement, worthAt, ARRANGEABLE,
  type Candidate, type Man,
} from '../lib/arrangeXi'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  if (!c) { say(`   FAIL  ${n}   -- ${got}`); fail++ }
  return c
}

interface Row {
  id: string; name: string; position: string; plays: string | null
  overall_rating: number | null; freshness: number | null; injured_for: number | null
}

const asCandidate = (p: Row, onBench: boolean): Candidate => ({
  id: p.id, name: p.name, position: p.position, plays: p.plays ?? null,
  rating: Number(p.overall_rating ?? 0),
  freshness: typeof p.freshness === 'number' ? p.freshness : 100,
  injured: (p.injured_for ?? 0) > 0,
  onBench,
})

;(async () => {
  say(`AUTO-PICK BEST FIT   ${new Date().toISOString()}   (read-only)`)

  const { data: clubs } = await db.from('clubs')
    .select('id, name').not('claimed_by', 'is', null).order('name')

  const squads: { club: string; pitch: Candidate[]; bench: Candidate[] }[] = []
  for (const c of clubs ?? []) {
    const { data: p } = await db.from('players')
      .select('id, name, position, plays, overall_rating, freshness, injured_for, squad_role')
      .eq('club_id', c.id).in('squad_role', ['Starting XI', 'Bench'])
    const pitch = (p ?? []).filter((x) => x.squad_role === 'Starting XI').map((x) => asCandidate(x, false))
    const bench = (p ?? []).filter((x) => x.squad_role === 'Bench').map((x) => asCandidate(x, true))
    if (pitch.length === 11) squads.push({ club: c.name as string, pitch, bench })
  }
  say(`   ${squads.length} clubs, ${ARRANGEABLE.length} shapes, benches of `
    + `${Math.min(...squads.map((s) => s.bench.length))}-${Math.max(...squads.map((s) => s.bench.length))}`)

  // ------------------------------------------------------------------ 1
  rule('1. WITH NO SUBSTITUTIONS LEFT IT USES THE MEN ON THE PITCH')
  let strayed = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const r = bestFit(s.pitch, s.bench, f, 0)
      if (r.subs.length !== 0) { strayed++; continue }
      const ids = Object.keys(r.assignment).sort().join(',')
      const want = s.pitch.map((p) => p.id).sort().join(',')
      if (ids !== want) strayed++
    }
  }
  ok('it proposes no change it has not been allowed', strayed === 0, `${strayed} strayed`)

  // ------------------------------------------------------------------ 2
  rule('2. THE SIDE IT PICKS IS A LEGAL ONE')
  let illegal = 0
  let keeperWrong = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      for (const left of [0, 1, 3, 5]) {
        const r = bestFit(s.pitch, s.bench, f, left)
        const slots = Object.values(r.assignment).sort().join(',')
        if (slots !== [...TEMPLATES[f]].sort().join(',')) { illegal++; continue }
        const inGoal = r.chosen.filter((c) => c.slot === 'GK')
        if (inGoal.length !== 1 || inGoal[0].position !== 'GK') keeperWrong++
      }
    }
  }
  ok('every pick fills the template exactly', illegal === 0, `${illegal} wrong`)
  ok('one goalkeeper, and he is a goalkeeper', keeperWrong === 0, `${keeperWrong} wrong`)

  // ------------------------------------------------------------------ 3
  rule('3. IT NEVER PROPOSES MORE CHANGES THAN ARE LEFT')
  let overspent = 0
  let usedInjured = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      for (const left of [0, 1, 2, 3, 5]) {
        const r = bestFit(s.pitch, s.bench, f, left)
        if (r.subs.length > left) overspent++
        for (const c of r.chosen) {
          const man = s.bench.find((b) => b.id === c.id)
          if (man?.injured) usedInjured++
        }
      }
    }
  }
  ok('the number of substitutions never exceeds what is left', overspent === 0, `${overspent} over`)
  ok('an injured substitute is never proposed', usedInjured === 0, `${usedInjured} used`)

  // ------------------------------------------------------------------ 4
  rule('4. IT IS ACTUALLY STRONGER')
  let weaker = 0
  const gains: number[] = []
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const none = bestFit(s.pitch, s.bench, f, 0)
      const three = bestFit(s.pitch, s.bench, f, 3)
      if (three.worth < none.worth) weaker++
      gains.push(three.worth - none.worth)
    }
  }
  ok('three substitutions is never worse than none', weaker === 0, `${weaker} worse`)
  const avg = gains.reduce((a, b) => a + b, 0) / gains.length
  say(`   average gain from three changes: ${avg.toFixed(1)} rating points`)
  say(`   best case ${Math.max(...gains)}, worst ${Math.min(...gains)}`)

  // ------------------------------------------------------------------ 5
  rule('5. AND BETTER THAN SIMPLY REARRANGING WHAT IS THERE')
  let notBetter = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const plain = arrange(s.pitch as Man[], f)
      const plainWorth = plain.placings.reduce((sum, p) => {
        const c = s.pitch.find((x) => x.id === p.id)!
        return sum + worthAt(c, p.to)
      }, 0)
      const picked = bestFit(s.pitch, s.bench, f, 0)
      if (picked.worth < Math.round(plainWorth) - 1) notBetter++
    }
  }
  ok('with no changes allowed it is at least as good as the plain arranger',
    notBetter === 0, `${notBetter} worse`)

  // ------------------------------------------------------------------ 6
  rule('6. DETERMINISTIC')
  let drift = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const a = JSON.stringify(bestFit(s.pitch, s.bench, f, 3).assignment)
      const b = JSON.stringify(bestFit([...s.pitch].reverse(), [...s.bench].reverse(), f, 3).assignment)
      if (a !== b) drift++
    }
  }
  ok('the same squad and shape give the same side', drift === 0, `${drift} differ`)

  // ------------------------------------------------------------------ 7
  rule('7. THE SHAPE IT PICKS IS THE SHAPE THE ENGINE WOULD PLAY')
  let mismatched = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const r = bestFit(s.pitch, s.bench, f, 3)
      const all = [...s.pitch, ...s.bench]
      const xi = Object.entries(r.assignment).map(([id, slot]) => ({
        position: all.find((p) => p.id === id)!.position, plays: slot,
      }))
      if (shapeFor(xi, f) !== f) mismatched++
    }
  }
  ok('every picked side reads back as the shape asked for', mismatched === 0, `${mismatched} wrong`)

  // ------------------------------------------------------------------ 8
  rule('8. ONE REAL CLUB, IN FULL')
  const show = squads.find((s) => s.club.includes('Newbreed')) ?? squads[0]
  for (const f of ['4-3-3', '3-5-2']) {
    const none = bestFit(show.pitch, show.bench, f, 0)
    const three = bestFit(show.pitch, show.bench, f, 3)
    say()
    say(`   ${show.club}, ${f}`)
    say(`   no changes allowed:   worth ${none.worth}`)
    say(`   three allowed:        worth ${three.worth}  (+${three.worth - none.worth})`)
    for (const sub of three.subs) {
      say(`      OFF ${String(sub.offName).padEnd(16)} ON ${String(sub.onName).padEnd(16)} at ${sub.slot}`)
    }
    for (const c of three.chosen) {
      say(`      ${c.onBench ? '>' : ' '} ${String(c.slot).padEnd(4)} ${String(c.name).padEnd(16)}`
        + `${String(c.position).padEnd(5)}${String(c.rating).padStart(3)}`
        + (c.effective !== c.rating ? ` -> ${c.effective}` : ''))
    }
  }

  // ------------------------------------------------------------------ 9
  rule('9. AN ARRANGEMENT OF THE MEN ON THE PITCH IS STILL CONFIRMABLE')
  say('   Best Fit may want substitutions, which are QUEUED. What is')
  say('   confirmed at once is the shape for the men out there now, so the')
  say('   side is never left counting to something it is not.')
  let unconfirmable = 0
  for (const s of squads) {
    for (const f of ARRANGEABLE) {
      const a = arrange(s.pitch as Man[], f)
      const asg = Object.fromEntries(a.placings.map((p) => [p.id, p.to]))
      if (!checkArrangement(s.pitch as Man[], f, asg).ok) unconfirmable++
    }
  }
  ok('the immediate arrangement always passes the confirmation check',
    unconfirmable === 0, `${unconfirmable} refused`)

  say()
  say(fail === 0 ? 'Every check passed.' : `${fail} FAILED.`)
  say('Nothing was changed. No substitution was made.')
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })

/**
 * TWO KEEPERS IN THE ELEVEN (chat 92).
 *
 * This used to be a switch on /dev/tactics. It is not a thing a manager
 * needs on his screen -- Ola: "Remove the One Keeper and Two Keepers
 * buttons from the manager-facing experience. Keep those scenarios
 * available in development tests" -- but it is very much a thing the
 * arranger has to survive, because it is what found the bug where the
 * picker proposed an eleven its own checker then refused.
 */
;(async () => {
  const say2 = (s = '') => console.log(s)
  say2()
  say2('TWO KEEPERS, THE CASE THAT USED TO BREAK IT')
  say2('-------------------------------------------')
  const mk = (id: string, name: string, position: string, rating: number, onBench: boolean): Candidate =>
    ({ id, name, position, plays: null, rating, freshness: 100, injured: false, onBench })
  const xi: Candidate[] = [
    mk('k1', 'First Keeper', 'GK', 82, false),
    mk('k2', 'Second Keeper', 'GK', 70, false),
    mk('d1', 'Back One', 'CB', 80, false), mk('d2', 'Back Two', 'CB', 79, false),
    mk('d3', 'Back Three', 'LB', 78, false), mk('d4', 'Back Four', 'RB', 77, false),
    mk('m1', 'Mid One', 'CM', 76, false), mk('m2', 'Mid Two', 'CM', 75, false),
    mk('m3', 'Mid Three', 'LM', 74, false),
    mk('f1', 'Front One', 'ST', 73, false), mk('f2', 'Front Two', 'ST', 72, false),
  ]
  const bench: Candidate[] = [mk('b1', 'Spare Mid', 'CM', 81, true)]

  let bad = 0
  for (const f of ARRANGEABLE) {
    for (const left of [0, 1, 3]) {
      const r = bestFit(xi, bench, f, left)
      const inGoal = r.chosen.filter((c) => c.slot === 'GK')
      if (inGoal.length !== 1 || inGoal[0].position !== 'GK') {
        console.log(`   FAIL  ${f}/${left}: ${inGoal.length} in goal`)
        bad++
      }
      // and the side it picks must be one the route would accept
      const asMen = r.chosen.map((c) => ({
        id: c.id, name: c.name, position: c.position, plays: null,
      }))
      const asg = Object.fromEntries(r.chosen.map((c) => [c.id, c.slot]))
      const verdict = checkArrangement(asMen, f, asg)
      if (!verdict.ok) {
        console.log(`   FAIL  ${f}/${left}: the picker proposed what the checker refuses -- ${verdict.why}`)
        bad++
      }
    }
  }
  const one = bestFit(xi, bench, '4-4-2', 0)
  const surplus = one.chosen.find((c) => c.position === 'GK' && c.slot !== 'GK')
  console.log(`   the better keeper keeps the goal: `
    + `${one.chosen.find((c) => c.slot === 'GK')!.name}`)
  console.log(`   the other one stands at ${surplus ? surplus.slot : '(nowhere -- he was dropped)'}`)
  console.log(bad === 0
    ? '   PASS  one keeper in goal, and the arrangement is always acceptable'
    : `   ${bad} FAILED`)
  if (bad > 0) process.exit(1)
})()
