/**
 * Tactix FM — how strong is the squad a new manager is given, and does the
 * spread matter?
 *
 *   npx --yes tsx sim/new-squad-strength.ts
 *
 * Needs .env.test.local only to read the bench league's own clubs for one
 * comparison; everything else is pure functions and the match engine.
 *
 * Ola (7 November 2026): "report the distribution of squad strength rather
 * than concluding that a 3.2-point spread is automatically immaterial. We
 * previously established that a few rating points can affect results."
 *
 * So this does not argue from the number. It measures the distribution
 * properly and then plays the ends of it against each other through the real
 * engine -- toEngineTeam and simulateMatch, the two calls production uses --
 * against a like-for-like control, with an error bar on every line. What a
 * few rating points are worth is then a result, not an opinion.
 */

import fs from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'
import { buildNewSquad, type RoledPlayer } from '../lib/newSquad'
import { generateSquad, generateSelectionPool } from '../lib/playerGenerator'
import { toEngineTeam } from '../lib/playMatch'
import { simulateMatch } from '../lib/engine/match-engine'
import type { Team } from '../lib/engine/types'

/** the repo root, so this runs the same from anywhere */
const ROOT = join(import.meta.dirname ?? __dirname, '..')

/** the two shapes toEngineTeam takes, without exporting them from playMatch */
type EngineClub = Parameters<typeof toEngineTeam>[0]
type EnginePlayers = Parameters<typeof toEngineTeam>[1]

const env = Object.fromEntries(
  fs.readFileSync(join(ROOT, '.env.test.local'), 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }),
)

let failures = 0
const ok = (n: string, pass: boolean, got = '') => {
  console.log('   ' + (pass ? 'PASS' : 'FAIL') + '  ' + n + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}

const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))))]
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const sd = (a: number[]) => {
  const m = mean(a)
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length)
}
const f1 = (n: number) => n.toFixed(1)

function histogram(values: number[], width = 44) {
  const sorted = [...values].sort((a, b) => a - b)
  const lo = Math.floor(sorted[0]), hi = Math.ceil(sorted[sorted.length - 1])
  const bins = Math.max(1, Math.min(14, Math.round((hi - lo) * 2)))
  const step = (hi - lo) / bins
  const counts = new Array<number>(bins).fill(0)
  for (const v of values) counts[Math.min(bins - 1, Math.floor((v - lo) / step))]++
  const top = Math.max(...counts)
  const out: string[] = []
  for (let i = 0; i < bins; i++) {
    const a = lo + i * step
    out.push('      ' + f1(a).padStart(5) + ' to ' + f1(a + step).padStart(5) + '  '
      + '#'.repeat(Math.round((counts[i] / top) * width)).padEnd(width) + ' ' + counts[i])
  }
  return out.join('\n')
}

function describe(label: string, values: number[]) {
  const s = [...values].sort((a, b) => a - b)
  console.log('\n   ' + label + '   (n = ' + values.length + ')')
  console.log('      mean ' + f1(mean(s)) + '   sd ' + f1(sd(s))
    + '   min ' + f1(s[0]) + '   max ' + f1(s[s.length - 1])
    + '   full spread ' + f1(s[s.length - 1] - s[0]))
  console.log('      p1 ' + f1(pct(s, 1)) + '   p5 ' + f1(pct(s, 5)) + '   p25 ' + f1(pct(s, 25))
    + '   median ' + f1(pct(s, 50)) + '   p75 ' + f1(pct(s, 75)) + '   p95 ' + f1(pct(s, 95))
    + '   p99 ' + f1(pct(s, 99)))
  console.log('      the middle 90% spans ' + f1(pct(s, 95) - pct(s, 5)) + ' points')
  console.log(histogram(values))
  return s
}

/** the XI average of a squad, which is the number a manager would feel */
const xiAverage = (squad: { squad_role: string; overall_rating: number }[]) => {
  const xi = squad.filter((p) => p.squad_role === 'Starting XI')
  return mean(xi.map((p) => p.overall_rating))
}

/** the engine's own view of a side, built the way playMatch builds it */
function engineTeam(name: string, squad: RoledPlayer[], formation: string): Team {
  const club = {
    id: name, name,
    selected_formation: formation, selected_tactic: 'balanced',
    stadium_level: 1, claimed_by: null,
  } as unknown as EngineClub
  const rows = squad
    .filter((p) => p.squad_role === 'Starting XI' || p.squad_role === 'Bench')
    .map((p, i) => ({ ...p, id: name + '-' + i, club_id: name, freshness: 100, plays: null, push: 0 }))
  return toEngineTeam(club, rows as unknown as EnginePlayers)
}

interface Series { w: number; d: number; l: number; n: number; winPct: number; se: number; points: number; gap: number }

/** N matches between two sides, each built fresh, reported from home's view */
function series(label: string, homeOf: () => RoledPlayer[], awayOf: () => RoledPlayer[], n: number): Series {
  let w = 0, d = 0, l = 0, gf = 0, ga = 0
  const gaps: number[] = []
  for (let i = 0; i < n; i++) {
    const h = homeOf(), a = awayOf()
    gaps.push(xiAverage(h) - xiAverage(a))
    const r = simulateMatch(engineTeam('Home', h, '4-4-2'), engineTeam('Away', a, '4-4-2'))
    gf += r.homeScore; ga += r.awayScore
    if (r.homeScore > r.awayScore) w++
    else if (r.homeScore === r.awayScore) d++
    else l++
  }
  const points = (3 * w + d) / n
  /**
   * THE ERROR BAR, because without one these numbers lie. The first version
   * of this file ran 600 matches a line and reported the same comparison as
   * +2.8 points of win rate on one run and +5.2 on the next. Both were noise
   * around the same truth. A win rate over n matches carries a standard error
   * of sqrt(p(1-p)/n), and nothing here is worth saying unless it clears it.
   */
  const p = w / n
  const se = Math.sqrt((p * (1 - p)) / n) * 100
  console.log('      ' + label.padEnd(44)
    + ' W' + String(w).padStart(5) + ' D' + String(d).padStart(5) + ' L' + String(l).padStart(5)
    + '   win ' + f1(p * 100).padStart(5) + '% +/-' + se.toFixed(1)
    + '   pts/game ' + points.toFixed(3)
    + '   goals ' + (gf / n).toFixed(2) + '-' + (ga / n).toFixed(2)
    + '   rating gap ' + (mean(gaps) >= 0 ? '+' : '') + f1(mean(gaps)))
  return { w, d, l, n, winPct: p * 100, se, points, gap: mean(gaps) }
}

/** is the difference between two series bigger than the noise in them? */
function compare(label: string, a: Series, b: Series) {
  const diff = a.winPct - b.winPct
  const se = Math.sqrt(a.se ** 2 + b.se ** 2)
  const sigmas = Math.abs(diff) / se
  const season = (a.points - b.points) * 38
  console.log('      ' + label.padEnd(48)
    + (diff >= 0 ? '+' : '') + f1(diff) + ' win rate (+/-' + se.toFixed(1) + ', ' + sigmas.toFixed(1) + ' sigma)'
    + '   ' + (season >= 0 ? '+' : '') + season.toFixed(1) + ' league points a season'
    + '   ' + (sigmas >= 2 ? 'REAL' : 'lost in the noise'))
  return { diff, se, sigmas, season }
}

/** build squads until one lands in the wanted band, so the band is real */
const inBand = (lo: number, hi: number) => (): RoledPlayer[] => {
  for (let i = 0; i < 4000; i++) {
    const s = buildNewSquad('Bronze', '4-4-2')
    const a = xiAverage(s)
    if (a >= lo && a <= hi) return s
  }
  throw new Error('no squad found between ' + lo + ' and ' + hi)
}

/** a computer club's side: its best keeper and its ten best outfielders */
const aiSide = (): RoledPlayer[] => {
  const s = generateSquad('Bronze')
  const gk = s.filter((p) => p.position === 'GK').sort((a, b) => b.overall_rating - a.overall_rating)
  const out = s.filter((p) => p.position !== 'GK').sort((a, b) => b.overall_rating - a.overall_rating)
  const roles = new Map<string, string>()
  for (const p of s) roles.set(p.name, 'Reserve')
  if (gk[0]) roles.set(gk[0].name, 'Starting XI')
  for (const p of out.slice(0, 10)) roles.set(p.name, 'Starting XI')
  if (gk[1]) roles.set(gk[1].name, 'Bench')
  for (const p of out.slice(10, 16)) roles.set(p.name, 'Bench')
  return s.map((p) => ({ ...p, squad_role: roles.get(p.name) })) as RoledPlayer[]
}

/**
 * The retired picker at its best: a manager who chose perfectly from the
 * thirty he was shown. That is the fairest comparison to make, because the
 * new route always picks perfectly from what it has.
 */
const oldBest = (): RoledPlayer[] => {
  const pool = generateSelectionPool('Bronze')
  const gk = pool.filter((p) => p.position === 'GK').sort((a, b) => b.overall_rating - a.overall_rating)
  const out = pool.filter((p) => p.position !== 'GK').sort((a, b) => b.overall_rating - a.overall_rating)
  const xiMen = new Set([gk[0], ...out.slice(0, 10)].map((p) => p.name))
  const benchMen = new Set([gk[1], ...out.slice(10, 16)].filter(Boolean).map((p) => p.name))
  return pool
    .filter((p) => xiMen.has(p.name) || benchMen.has(p.name))
    .map((p) => ({ ...p, squad_role: xiMen.has(p.name) ? 'Starting XI' : 'Bench' })) as RoledPlayer[]
}

void (async () => {
  console.log('THE SQUAD A NEW MANAGER IS GIVEN: HOW STRONG, AND WHAT THAT IS WORTH')

  // ---- 1. the distribution ----------------------------------------------
  const N = 2000
  const newXi: number[] = []
  const newWhole: number[] = []
  for (let i = 0; i < N; i++) {
    const s = buildNewSquad('Bronze', '4-4-2')
    newXi.push(xiAverage(s))
    newWhole.push(mean(s.map((p) => p.overall_rating)))
  }
  const xi = describe('a new manager: STARTING XI average rating', newXi)
  describe('a new manager: all twenty-five', newWhole)

  // ---- 2. the same generator, as every computer club got it --------------
  const aiXi: number[] = []
  for (let i = 0; i < N; i++) aiXi.push(xiAverage(aiSide()))
  describe('a computer club from the SAME generator: its eleven', aiXi)

  // ---- 2b. and against the flow this replaces ---------------------------
  const oldXi: number[] = []
  for (let i = 0; i < N; i++) oldXi.push(xiAverage(oldBest()))
  const old = describe('the OLD picker at its best: best eleven out of thirty', oldXi)
  console.log('      against the new route’s median of ' + f1(pct(xi, 50))
    + ', that is ' + (pct(old, 50) - pct(xi, 50) >= 0 ? '+' : '') + f1(pct(old, 50) - pct(xi, 50))
    + ' rating points for a manager who chose perfectly.')

  // ---- 3. the clubs actually sitting in the bench league -----------------
  try {
    const db = new Client({ connectionString: String(env.TEST_PG) })
    await db.connect()
    const real = await db.query<{ name: string; avg: string }>(
      'select c.name, avg(p.overall_rating)::numeric(5,2)::text as avg' +
      '  from clubs c join players p on p.club_id = c.id' +
      "  where p.squad_role = 'Starting XI' group by c.name having count(*) = 11 order by 2")
    await db.end()
    if (real.rows.length > 2) {
      describe('the clubs actually in the bench league: their eleven', real.rows.map((r) => Number(r.avg)))
      console.log('      weakest ' + real.rows[0].name + ' ' + real.rows[0].avg
        + ', strongest ' + real.rows[real.rows.length - 1].name + ' ' + real.rows[real.rows.length - 1].avg)
      console.log('      NOTE: these have played a season. They are not what a freshly generated')
      console.log('      computer club looks like, and the gap is ageing and training, not this change.')
    }
  } catch (err) {
    console.log('\n   (no bench reading: ' + (err instanceof Error ? err.message : err) + ')')
  }

  // ---- 4. what the spread is worth, through the real engine --------------
  const MATCHES = 4000
  console.log('\n   WHAT IT IS WORTH ON THE PITCH')
  console.log('   ' + MATCHES.toLocaleString('en-GB')
    + ' matches per line, the real engine, both sides balanced, 4-4-2, level ground.\n')

  const band = (lo: number, hi: number) => '[' + f1(lo) + '-' + f1(hi) + ']'
  const midLo = pct(xi, 45), midHi = pct(xi, 55)
  const loLo = xi[0], loHi = pct(xi, 5)
  const hiLo = pct(xi, 95), hiHi = xi[xi.length - 1]

  const control = series('control: middle band ' + band(midLo, midHi) + ' both sides',
    inBand(midLo, midHi), inBand(midLo, midHi), MATCHES)
  const extremes = series('luckiest ' + band(hiLo, hiHi) + ' v unluckiest ' + band(loLo, loHi),
    inBand(hiLo, hiHi), inBand(loLo, loHi), MATCHES)
  const quartiles = series('top quarter v bottom quarter',
    inBand(pct(xi, 75), hiHi), inBand(loLo, pct(xi, 25)), MATCHES)
  const typical = series('a new manager v a computer club of the league',
    inBand(loLo, hiHi), aiSide, MATCHES)
  const versusOld = series('the OLD picker at its best v the NEW squad',
    oldBest, inBand(loLo, hiHi), MATCHES)

  console.log('\n   IS ANY OF IT BIGGER THAN THE NOISE?')
  console.log('      Measured against the control, which is two squads from the same middle band:')
  console.log('      whatever the engine gives there is home advantage and chance, not strength.\n')
  const dealt = compare('the luckiest new squad v the unluckiest', extremes, control)
  compare('top quarter v bottom quarter', quartiles, control)
  const vsAi = compare('a new manager v the computer clubs', typical, control)
  const vsOld = compare('the retired picker, played perfectly, v this', versusOld, control)

  console.log('\n   READ IT LIKE THIS')
  console.log('      Two new managers at opposite ends of the draw are ' + f1(extremes.gap)
    + ' rating points apart, and that is')
  console.log('      worth ' + (dealt.season >= 0 ? '+' : '') + dealt.season.toFixed(1)
    + ' league points over a 38-game season -- '
    + (dealt.sigmas >= 2 ? 'a real effect, and a small one.' : 'not separable from chance.'))
  console.log('      Against the computer clubs he will actually play: '
    + (vsAi.sigmas >= 2 ? f1(vsAi.diff) + ' points of win rate, a real difference.'
      : 'no measurable difference at all.'))
  console.log('      Against the screen this replaces, played perfectly: '
    + (vsOld.sigmas >= 2 ? f1(vsOld.diff) + ' points of win rate to the old picker.'
      : 'no measurable difference, so nobody has been made worse off.'))

  // the claims worth failing on, as thresholds rather than left to the eye
  ok('the middle 90% of new squads sits inside 4 rating points',
    pct(xi, 95) - pct(xi, 5) <= 4, f1(pct(xi, 95) - pct(xi, 5)) + ' points')
  ok('no new manager starts more than 6 rating points behind another',
    xi[xi.length - 1] - xi[0] <= 6, f1(xi[xi.length - 1] - xi[0]))
  ok('a new manager is not systematically stronger or weaker than the computer clubs',
    Math.abs(mean(newXi) - mean(aiXi)) < 1.5,
    'new ' + f1(mean(newXi)) + ' v computer ' + f1(mean(aiXi)))
  ok('and the draw is worth less than 5 league points across a season',
    Math.abs(dealt.season) < 5, dealt.season.toFixed(1) + ' points')
  ok('the old picker played perfectly is worth less than 4 league points over this',
    vsOld.season < 4, vsOld.season.toFixed(1) + ' points')

  console.log()
  console.log(failures === 0 ? 'Every check passed.' : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
