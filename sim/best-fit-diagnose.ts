/**
 * Tactix FM — is Auto-pick Best Fit actually picking the best side?
 *
 *   npx --yes tsx sim/best-fit-diagnose.ts
 *
 * READ-ONLY. Pure functions over the real squads and over the /dev/tactics
 * fixture. Nothing written.
 *
 * Ola: "Auto-pick Best Fit does not work as expected. I want it to actually
 * select and propose the best XI for my chosen formation, including better
 * eligible substitutes where appropriate -- not just rearrange the existing
 * players." And: "Show exactly which players it replaces, why they're better
 * suited, and the proposed effective ratings. If no improvement is possible,
 * explain that clearly."
 *
 * So this does not ask whether bestFit returns something plausible. It asks
 * whether it returns the BEST thing, by comparing it against the true
 * optimum computed a different way:
 *
 *   HUNGARIAN -- a proper maximum-weight assignment of eleven slots to the
 *   candidates, which cannot be beaten. If bestFit is below it, bestFit is
 *   leaving rating on the table and the gap is the bug.
 *
 * It also checks LOCAL optimality, which is a sharper tool for finding the
 * cause: if a single swap or a single replacement would improve the side
 * that bestFit settled on, then its own improvement passes are not doing
 * what they claim.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { TEMPLATES } from '../lib/lineup'
import { bestFit, worthAt, ARRANGEABLE, type Candidate } from '../lib/arrangeXi'

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let fail = 0

/**
 * Maximum-weight assignment of slots to candidates, exactly.
 *
 * Jonker-style augmenting path on a dense cost matrix -- the textbook
 * Hungarian, written out because eleven slots against twenty candidates is
 * small and being provably right matters more here than being short. It
 * takes COSTS, so worth is negated going in.
 */
function hungarian(cost: number[][]): number[] {
  const n = cost.length
  const m = cost[0].length
  const INF = Number.POSITIVE_INFINITY
  const u = new Array(n + 1).fill(0)
  const v = new Array(m + 1).fill(0)
  const p = new Array(m + 1).fill(0)
  const way = new Array(m + 1).fill(0)

  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Array(m + 1).fill(INF)
    const usedCol = new Array(m + 1).fill(false)
    do {
      usedCol[j0] = true
      const i0 = p[j0]
      let delta = INF
      let j1 = 0
      for (let j = 1; j <= m; j++) {
        if (usedCol[j]) continue
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j]
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0 }
        if (minv[j] < delta) { delta = minv[j]; j1 = j }
      }
      for (let j = 0; j <= m; j++) {
        if (usedCol[j]) { u[p[j]] += delta; v[j] -= delta }
        else minv[j] -= delta
      }
      j0 = j1
    } while (p[j0] !== 0)
    do {
      const j1 = way[j0]
      p[j0] = p[j1]
      j0 = j1
    } while (j0)
  }
  // slot index -> candidate index
  const out = new Array(n).fill(-1)
  for (let j = 1; j <= m; j++) if (p[j] > 0) out[p[j] - 1] = j - 1
  return out
}

/** The best possible side for this template, ignoring the substitution cap. */
function optimum(slots: string[], cands: Candidate[]) {
  const n = slots.length
  const BIG = 1e6
  const cost: number[][] = slots.map((s) => cands.map((c) => {
    // the same rule the picker uses: only a keeper in goal, and a surplus
    // keeper outfield is dear rather than forbidden
    if (s === 'GK' && c.position !== 'GK') return BIG
    return -worthAt(c, s)
  }))
  const pick = hungarian(cost)
  let total = 0
  const chosen: { slot: string; c: Candidate }[] = []
  for (let i = 0; i < n; i++) {
    const c = cands[pick[i]]
    if (!c) continue
    chosen.push({ slot: slots[i], c })
    total += worthAt(c, slots[i])
  }
  return { total, chosen }
}

const asCandidate = (p: {
  id: string; name: string; position: string; plays: string | null
  overall_rating: number | null; freshness: number | null; injured_for: number | null
}, onBench: boolean): Candidate => ({
  id: p.id, name: p.name, position: p.position, plays: p.plays ?? null,
  rating: Number(p.overall_rating ?? 0),
  freshness: typeof p.freshness === 'number' ? p.freshness : 100,
  injured: (p.injured_for ?? 0) > 0,
  onBench,
})

/** The eleven and the bench the /dev/tactics fixture uses, to the letter. */
const FIXTURE_XI: Candidate[] = [
  { id: 'p1', name: 'M. Okonkwo', position: 'GK', plays: null, rating: 82, freshness: 88, injured: false, onBench: false },
  { id: 'p2', name: 'G. Afolabi', position: 'LB', plays: null, rating: 78, freshness: 91, injured: false, onBench: false },
  { id: 'p3', name: 'O. Mensah', position: 'CB', plays: null, rating: 84, freshness: 93, injured: false, onBench: false },
  { id: 'p4', name: 'T. Diallo', position: 'LB', plays: 'CB', rating: 75, freshness: 86, injured: false, onBench: false },
  { id: 'p5', name: 'F. Okafor', position: 'RB', plays: null, rating: 80, freshness: 90, injured: false, onBench: false },
  { id: 'p6', name: 'S. Adjei', position: 'LM', plays: null, rating: 86, freshness: 74, injured: false, onBench: false },
  { id: 'p7', name: 'S. Chukwu', position: 'CM', plays: null, rating: 83, freshness: 81, injured: false, onBench: false },
  { id: 'p8', name: 'S. Diallo', position: 'CAM', plays: null, rating: 88, freshness: 62, injured: false, onBench: false },
  { id: 'p9', name: 'A. Babatunde', position: 'LW', plays: null, rating: 85, freshness: 79, injured: false, onBench: false },
  { id: 'p10', name: 'G. Keita', position: 'ST', plays: null, rating: 87, freshness: 84, injured: false, onBench: false },
  { id: 'p11', name: 'K. Toure', position: 'ST', plays: null, rating: 72, freshness: 95, injured: false, onBench: false },
]
const FIXTURE_BENCH: Candidate[] = [
  { id: 'b1', name: 'U. Diallo', position: 'CAM', plays: null, rating: 84, freshness: 100, injured: false, onBench: true },
  { id: 'b2', name: 'K. Okonkwo', position: 'CM', plays: null, rating: 79, freshness: 100, injured: false, onBench: true },
  { id: 'b3', name: 'K. Okafor', position: 'CB', plays: null, rating: 76, freshness: 100, injured: false, onBench: true },
  { id: 'b4', name: 'C. Keita', position: 'RM', plays: null, rating: 73, freshness: 100, injured: false, onBench: true },
  { id: 'b5', name: 'Y. Dlamini', position: 'ST', plays: null, rating: 71, freshness: 100, injured: false, onBench: true },
  { id: 'b6', name: 'P. Nwachukwu', position: 'ST', plays: null, rating: 77, freshness: 100, injured: true, onBench: true },
  { id: 'b7', name: 'A. Keita', position: 'GK', plays: null, rating: 68, freshness: 100, injured: false, onBench: true },
]

;(async () => {
  say(`AUTO-PICK, DIAGNOSED   ${new Date().toISOString()}   (read-only)`)

  // ------------------------------------------------------------------ 1
  rule('1. THE FIXTURE ON /dev/tactics, SHAPE BY SHAPE')
  say('   bestFit against the provable optimum for the same eleven slots.')
  say('   "cap 5" is what the screen actually asks for.')
  say()
  for (const f of ARRANGEABLE) {
    const slots = TEMPLATES[f]
    const eligible = [...FIXTURE_XI, ...FIXTURE_BENCH.filter((b) => !b.injured)]
    const best = optimum(slots, eligible)
    const got = bestFit(FIXTURE_XI, FIXTURE_BENCH, f, 5)
    const none = bestFit(FIXTURE_XI, FIXTURE_BENCH, f, 0)
    const gap = best.total - got.worth
    if (gap > 1) fail++
    say(`   ${f.padEnd(8)} leave alone ${String(none.worth).padStart(4)}`
      + `   auto ${String(got.worth).padStart(4)}`
      + `   best possible ${String(Math.round(best.total)).padStart(4)}`
      + `   ${gap > 1 ? `SHORT BY ${Math.round(gap)}` : 'optimal'}`
      + `   ${got.subs.length} change(s)`)
  }

  // ------------------------------------------------------------------ 2
  rule('2. IS IT EVEN LOCALLY OPTIMAL?')
  say('   After it settles, would a single swap or a single replacement')
  say('   still improve the side? If so its own improvement passes are')
  say('   not doing what they claim.')
  let localMiss = 0
  for (const f of ARRANGEABLE) {
    const slots = TEMPLATES[f]
    const got = bestFit(FIXTURE_XI, FIXTURE_BENCH, f, 5)
    const all = [...FIXTURE_XI, ...FIXTURE_BENCH.filter((b) => !b.injured)]
    const inSide = new Map(Object.entries(got.assignment).map(([id, slot]) => [id, slot]))
    for (const [id, slot] of inSide) {
      const here = all.find((c) => c.id === id)!
      for (const other of all) {
        if (inSide.has(other.id)) continue
        if ((slot === 'GK') !== (other.position === 'GK')) continue
        const benchNow = [...inSide.keys()].filter((x) => all.find((c) => c.id === x)?.onBench).length
        const after = benchNow - (here.onBench ? 1 : 0) + (other.onBench ? 1 : 0)
        if (after > 5) continue
        if (worthAt(other, slot) > worthAt(here, slot) + 0.01) {
          localMiss++
          if (localMiss <= 6) {
            say(`   ${f}: ${other.name} (${other.rating}) would beat ${here.name} `
              + `(${here.rating}) at ${slot} -- `
              + `${worthAt(other, slot).toFixed(1)} against ${worthAt(here, slot).toFixed(1)}`)
          }
        }
      }
    }
    void slots
  }
  say(`   ${localMiss} single improvements still available`)
  if (localMiss > 0) fail++

  // ------------------------------------------------------------------ 3
  rule('3. WHAT IT PROPOSES FOR 4-3-3, IN FULL')
  const f = '4-3-3'
  const got = bestFit(FIXTURE_XI, FIXTURE_BENCH, f, 5)
  const all = [...FIXTURE_XI, ...FIXTURE_BENCH]
  for (const sub of got.subs) {
    const off = all.find((c) => c.id === sub.offId)!
    const on = all.find((c) => c.id === sub.onId)!
    say(`   OFF ${String(off.name).padEnd(14)} ${String(off.position).padEnd(4)} ${off.rating} `
      + `at ${off.freshness}% legs`)
    say(`   ON  ${String(on.name).padEnd(14)} ${String(on.position).padEnd(4)} ${on.rating} `
      + `at ${on.freshness}% legs, into ${sub.slot}`)
    say(`       worth ${worthAt(off, sub.slot).toFixed(1)} -> ${worthAt(on, sub.slot).toFixed(1)}`)
  }
  if (got.subs.length === 0) say('   it proposes no changes at all')

  // ------------------------------------------------------------------ 4
  rule('4. AND AGAINST THE FIFTEEN REAL SQUADS')
  const { data: clubs } = await db.from('clubs')
    .select('id, name').not('claimed_by', 'is', null).order('name')
  let short = 0
  let checked = 0
  let worstGap = 0
  for (const c of clubs ?? []) {
    const { data: p } = await db.from('players')
      .select('id, name, position, plays, overall_rating, freshness, injured_for, squad_role')
      .eq('club_id', c.id).in('squad_role', ['Starting XI', 'Bench'])
    const pitch = (p ?? []).filter((x) => x.squad_role === 'Starting XI').map((x) => asCandidate(x, false))
    const bench = (p ?? []).filter((x) => x.squad_role === 'Bench').map((x) => asCandidate(x, true))
    if (pitch.length !== 11) continue
    for (const shape of ARRANGEABLE) {
      checked++
      const eligible = [...pitch, ...bench.filter((b) => !b.injured)]
      const best = optimum(TEMPLATES[shape], eligible)
      const got2 = bestFit(pitch, bench, shape, 5)
      const gap = best.total - got2.worth
      if (gap > 1) { short++; worstGap = Math.max(worstGap, gap) }
    }
  }
  say(`   ${short} of ${checked} picks are below the best possible side`)
  if (short > 0) say(`   worst gap ${Math.round(worstGap)} rating points`)
  if (short > 0) fail++

  say()
  say(fail === 0
    ? 'Auto-pick is picking the best side available.'
    : `${fail} FAULT(S) FOUND -- see above.`)
  say('Nothing was changed.')
})().catch((e) => { console.error(e); process.exit(1) })
