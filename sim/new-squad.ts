/**
 * Tactix FM — the squad a new manager is given, built for real.
 *
 *   npx --yes tsx sim/new-squad.ts
 *
 * No database and no network: buildNewSquad is a pure function, so this runs
 * it hundreds of times and checks the things a manager would otherwise find
 * out when his first fixture refused to start.
 *
 * It is run across EVERY formation the game offers and every tier, because
 * a shape that cannot be filled is exactly the kind of fault that would sit
 * quietly until the one manager who chose 5-4-1 tried to play.
 */

import { buildNewSquad, assignRoles, linesFor, SQUAD_SIZE, XI_SIZE, BENCH_SIZE } from '../lib/newSquad'
import { generateSquad, type Tier } from '../lib/playerGenerator'
import { FORMATIONS } from '../lib/engine/match-engine'

const TIERS: Tier[] = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
const SHAPES = Object.keys(FORMATIONS)

let failures = 0
const ok = (name: string, pass: boolean, got = '') => {
  console.log('   ' + (pass ? 'PASS' : 'FAIL') + '  ' + name + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}

const DEF = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const MID = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const FWD = ['ST', 'CF', 'LW', 'RW']

void (async () => {
  console.log('the squad a new manager is given')
  console.log('   formations in the game: ' + SHAPES.join(', '))

  // ---- 1. every shape, every tier, many times -----------------------------
  let built = 0
  const trouble: string[] = []
  for (const tier of TIERS) {
    for (const shape of SHAPES) {
      for (let n = 0; n < 20; n++) {
        try {
          const squad = buildNewSquad(tier, shape)
          built++
          const xi = squad.filter((p) => p.squad_role === 'Starting XI')
          const bench = squad.filter((p) => p.squad_role === 'Bench')
          const res = squad.filter((p) => p.squad_role === 'Reserve')
          if (squad.length !== SQUAD_SIZE) trouble.push(`${tier} ${shape}: squad ${squad.length}`)
          if (xi.length !== XI_SIZE) trouble.push(`${tier} ${shape}: XI ${xi.length}`)
          if (bench.length !== BENCH_SIZE) trouble.push(`${tier} ${shape}: bench ${bench.length}`)
          if (res.length !== SQUAD_SIZE - XI_SIZE - BENCH_SIZE) trouble.push(`${tier} ${shape}: reserves ${res.length}`)
          if (xi.filter((p) => p.position === 'GK').length !== 1) trouble.push(`${tier} ${shape}: keepers in XI`)
          if (!bench.some((p) => p.position === 'GK')) trouble.push(`${tier} ${shape}: no bench keeper`)
        } catch (err) {
          trouble.push(`${tier} ${shape}: threw ${err instanceof Error ? err.message : err}`)
        }
      }
    }
  }
  console.log('   built ' + built + ' squads')
  ok('every squad is legal in every shape and tier', trouble.length === 0,
    trouble.length + ' problems, first: ' + (trouble[0] ?? ''))

  // ---- 2. the shape asked for is the shape fielded -------------------------
  const shapeTrouble: string[] = []
  for (const shape of SHAPES) {
    const lines = linesFor(shape)
    for (let n = 0; n < 20; n++) {
      const xi = buildNewSquad('Bronze', shape).filter((p) => p.squad_role === 'Starting XI')
      const d = xi.filter((p) => DEF.includes(p.position)).length
      const m = xi.filter((p) => MID.includes(p.position)).length
      const f = xi.filter((p) => FWD.includes(p.position)).length
      if (d !== lines.def || m !== lines.mid || f !== lines.fwd) {
        shapeTrouble.push(`${shape}: wanted ${lines.def}/${lines.mid}/${lines.fwd}, got ${d}/${m}/${f}`)
      }
    }
  }
  ok('the eleven is in the formation the club has chosen', shapeTrouble.length === 0,
    shapeTrouble.length + ' wrong, first: ' + (shapeTrouble[0] ?? ''))

  // ---- 3. a formation nobody can read still produces a side ---------------
  for (const bad of [null, undefined, '', 'nonsense', '9-9-9', '4-4']) {
    try {
      const xi = buildNewSquad('Bronze', bad as string).filter((p) => p.squad_role === 'Starting XI')
      ok('"' + String(bad) + '" falls back to a legal eleven', xi.length === XI_SIZE, String(xi.length))
    } catch (err) {
      ok('"' + String(bad) + '" falls back to a legal eleven', false,
        err instanceof Error ? err.message : String(err))
    }
  }

  // ---- 4. fair and consistent between managers ----------------------------
  const strengths: number[] = []
  for (let n = 0; n < 300; n++) {
    const xi = buildNewSquad('Bronze', '4-4-2').filter((p) => p.squad_role === 'Starting XI')
    strengths.push(xi.reduce((a, p) => a + p.overall_rating, 0) / xi.length)
  }
  strengths.sort((a, b) => a - b)
  const lo = strengths[0], hi = strengths[strengths.length - 1]
  const mid = strengths[Math.floor(strengths.length / 2)]
  console.log('   300 Bronze squads: starting XI average rating '
    + lo.toFixed(1) + ' to ' + hi.toFixed(1) + ', median ' + mid.toFixed(1))
  ok('no new manager gets a side far stronger than another', hi - lo < 6,
    'spread ' + (hi - lo).toFixed(1) + ' rating points')

  // ---- 5. the best men are the ones playing -------------------------------
  const sloppy: string[] = []
  for (let n = 0; n < 50; n++) {
    const squad = buildNewSquad('Silver', '4-3-3')
    const inXi = squad.filter((p) => p.squad_role === 'Starting XI')
    const out = squad.filter((p) => p.squad_role !== 'Starting XI')
    // for each line, nobody left out is better than the worst man picked
    for (const [label, list] of [['defence', DEF], ['midfield', MID], ['attack', FWD]] as [string, string[]][]) {
      const picked = inXi.filter((p) => list.includes(p.position))
      const left = out.filter((p) => list.includes(p.position))
      if (!picked.length || !left.length) continue
      const worstIn = Math.min(...picked.map((p) => p.overall_rating))
      const bestOut = Math.max(...left.map((p) => p.overall_rating))
      if (bestOut > worstIn) sloppy.push(`${label}: ${bestOut} left out, ${worstIn} picked`)
    }
  }
  ok('the strongest man in each line is the one in the side', sloppy.length === 0,
    sloppy.length + ' wrong, first: ' + (sloppy[0] ?? ''))

  // ---- 6. handed a real squad, it still behaves ---------------------------
  const real = generateSquad('Gold')
  const roled = assignRoles(real, '3-5-2')
  ok('assignRoles leaves the squad it was given the same size',
    roled.length === real.length, roled.length + ' vs ' + real.length)
  ok('and names everyone exactly once',
    new Set(roled.map((p) => p.name)).size === new Set(real.map((p) => p.name)).size)

  console.log()
  console.log(failures === 0 ? 'Every check passed.' : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
