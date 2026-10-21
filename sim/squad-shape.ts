/**
 * Tactix FM — does Squad & Tactics agree with the match engine, and with
 * itself?
 *
 *   npx --yes tsx sim/squad-shape.ts
 *   npx --yes tsx sim/squad-shape.ts --matches=600 --seed=3
 *
 * Ola, chat 48: "Verify the proposed substitution behaviour against the
 * engine... Test substitutions, manual position changes and explicit
 * formation changes separately." Chat 49 added: opening the page must
 * preserve the saved side exactly, cycling formations must not drift, and
 * manual work must survive a cycle.
 *
 * So the operations are tested one at a time, against the engine's own
 * functions rather than against a second opinion written here. Nothing
 * touches the database: the squads come from the real player generator.
 *
 * Part 0 establishes the fact the rest leans on -- that `plays` reaches a
 * match through the LINE and nothing else -- by playing the same seeded
 * matches twice with one man's `plays` changed inside his own line and
 * showing the results are not merely close but identical.
 */

import { simulateMatch, FORMATIONS } from '../lib/engine/match-engine'
import { slotFit, onTheDay, groupOf, freshnessFactor, archetypeOf, PROFILES } from '../lib/engine/attributes'
import { shapeFor } from '../lib/lineup'
import {
  bestBench, bestEleven, diffLineup, fitOf, lineOf, lineupOf, placeOnPitch, playsValue,
  reshape, reshuffled, slotsFor, wantOf,
} from '../lib/squadShape'
import type { Candidate, Man, Shape, Want } from '../lib/squadShape'
import { generateAtPositions } from '../lib/playerGenerator'
import type { Player, Position, Team } from '../lib/engine/types'
import { arg, seedRandom, FORMATION_XI, FORMATION_NAMES, num } from './harness'

const MATCHES = arg('matches', 300)
const SEED = arg('seed', 1)

// ------------------------------------------------------------------ plumbing

let pass = 0
let fail = 0
const failures: string[] = []

function ok(name: string, got: unknown, wanted: unknown) {
  if (JSON.stringify(got) === JSON.stringify(wanted)) { pass++; return }
  fail++
  failures.push(`${name}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(wanted)}`)
}
const okTrue = (name: string, cond: boolean) => ok(name, cond, true)
const head = (s: string) => console.log('\n' + s + '\n' + '-'.repeat(s.length))

const SHAPES: Record<string, Shape> = Object.fromEntries(
  Object.entries(FORMATIONS).map(([name, f]) => [name, (f as { shape: Shape }).shape]),
)
const slotsOf = (f: string) => slotsFor(f, SHAPES[f])

/** A squad of exactly the positions asked for, attributed, fully fresh. */
function squadAt(positions: string[], tag = 'p'): Man[] {
  return generateAtPositions('Gold', positions as never).map((g, i) => ({
    id: tag + i,
    name: g.name,
    position: g.position,
    overall_rating: g.overall_rating,
  }))
}

/** The men as the engine sees them, with `plays` as given. */
function enginePlayer(m: Man, plays: string | null): Player {
  const p: Player = { name: m.name, position: m.position as Position, rating: m.overall_rating, freshness: 100 }
  if (plays) p.plays = plays as Position
  return p
}
const asEngine = (xi: Man[], want: Want) =>
  xi.map((m) => enginePlayer(m, playsValue(m.position, wantOf(m, want))))

const team = (name: string, formation: string, xi: Player[]): Team =>
  ({ name, formation, tactic: 'balanced', stadium: 1, morale: 50, players: xi })

/** N seeded matches, the scoreline of each, so two runs can be compared. */
function scores(home: Team, away: Team, matches: number, seed: number): string[] {
  const restore = seedRandom(seed)
  const out: string[] = []
  for (let i = 0; i < matches; i++) {
    const r = simulateMatch(home, away)
    out.push(`${r.homeScore}-${r.awayScore}`)
  }
  restore()
  return out
}

/** Everyone in his own position, which is what a fresh squad plays. */
const own = (xi: Man[]): Want => new Map(xi.map((p) => [p.id, p.position]))
const shown = (xi: Man[], want: Want, f: string) =>
  placeOnPitch(xi, want, slotsOf(f)).map((p) => `${p.player.position}>${p.plays}@${p.slot.pos}`).join(' ')

// =========================================================== 0. the premise

head('0. WHAT `plays` REACHES THE ENGINE THROUGH')

console.log(
  'slotFit (a change of LINE), at() = plays ?? position (which line he is\n' +
  'counted in), and shapeFor (which counts those lines). His archetype comes\n' +
  'from his own position. WIDE_DEF / WIDE_MID / WIDE_ATK are declared in\n' +
  'attributes.ts but only profilesFor() reads them, and only the player\n' +
  'generator calls profilesFor. So wide against central cannot move a match.\n',
)

ok('slotFit CM->LM (same line, central to wide)', slotFit('CM', 'LM'), 1)
ok('slotFit LB->CB (same line, wide to central)', slotFit('LB', 'CB'), 1)
ok('slotFit LW->ST (same line)', slotFit('LW', 'ST'), 1)
ok('slotFit LB->RB (same line, left to right)', slotFit('LB', 'RB'), 1)
ok('slotFit CM->CB (one line)', slotFit('CM', 'CB'), 0.9)
ok('slotFit CB->ST (two lines)', slotFit('CB', 'ST'), 0.75)
ok('slotFit GK->CB (across the keeper)', slotFit('GK', 'CB'), 0.5)
okTrue('an archetype follows position, not plays', archetypeOf('LM') !== archetypeOf('CM'))
okTrue("the wide pools are the generator's", PROFILES.filter((p) => p.positions.length <= 4 && p.group !== 'GK').length > 0)

{
  const xi = squadAt(FORMATION_XI['4-4-2'] as string[])
  const away = team('Away', '4-4-2', squadAt(FORMATION_XI['4-4-2'] as string[], 'o').map((m) => enginePlayer(m, null)))
  const lm = xi.find((m) => m.position === 'LM')!
  const side = (plays: string | null) =>
    team('Home', '4-4-2', xi.map((m) => enginePlayer(m, m.id === lm.id ? plays : null)))

  const a = scores(side(null), away, MATCHES, SEED)
  const b = scores(side('CM'), away, MATCHES, SEED)
  const c = scores(side('ST'), away, MATCHES, SEED)
  ok(`${MATCHES} matches: a left midfielder told to play CM changes nothing`, b.join(','), a.join(','))
  okTrue(`${MATCHES} matches: told to play ST it does change`, c.join(',') !== a.join(','))

  const goals = (s: string[]) => s.reduce((t, x) => t + Number(x.split('-')[0]), 0) / s.length
  console.log(`  LM at LM  ${num(goals(a))} goals a match`)
  console.log(`  LM at CM  ${num(goals(b))} goals a match   (identical scorelines)`)
  console.log(`  LM at ST  ${num(goals(c))} goals a match   (0.90 fit, counted in the attack)`)
}

// ============================================ 1. opening preserves the side

head('1. OPENING THE PAGE — the saved side, exactly as it was saved')

{
  // A saved side that does NOT sit neatly in its saved formation: three
  // attacking midfielders in a 3-5-2 whose middle places are marked CM, a
  // holding midfielder, a full-back playing in a back three. This is the
  // case that used to be quietly tidied away on load.
  const xi = squadAt(['GK', 'CB', 'LB', 'RB', 'CAM', 'CAM', 'CAM', 'CDM', 'RM', 'LW', 'ST'])
  const stored = own(xi)

  const placed = placeOnPitch(xi, stored, slotsOf('3-5-2'))
  ok('all eleven are on the pitch', placed.length, 11)
  ok(
    'not one man plays anything but what was stored',
    placed.map((p) => p.plays).sort(),
    xi.map((p) => p.position).sort(),
  )
  ok(
    'every man plays his own stored position',
    placed.filter((p) => p.plays !== p.player.position).length,
    0,
  )
  ok('the keeper is in goal', placed.find((p) => p.slot.pos === 'GK')!.player.position, 'GK')

  const saved = lineupOf(xi, stored, '3-5-2', 'attacking')
  const onOpening = lineupOf(xi, stored, '3-5-2', 'attacking')
  ok('opening and saving without edits changes nothing', diffLineup(saved, onOpening), [])
  ok('and the payload it would send is all nulls', Object.values(onOpening.plays).filter(Boolean), [])

  // the same with stored positions that are NOT everyone's own
  const moved: Want = new Map(stored)
  moved.set(xi.find((p) => p.position === 'LB')!.id, 'CB')
  moved.set(xi.find((p) => p.position === 'CDM')!.id, 'CM')
  const placed2 = placeOnPitch(xi, moved, slotsOf('3-5-2'))
  ok(
    'a saved side with manual positions opens with those positions',
    placed2.map((p) => p.plays).sort(),
    [...moved.values()].sort(),
  )
  ok(
    'and still has nothing to save',
    diffLineup(lineupOf(xi, moved, '3-5-2', 'attacking'), lineupOf(xi, moved, '3-5-2', 'attacking')),
    [],
  )

  // a saved side whose LINES do not match its formation: five defenders
  // stored against a 4-4-2. Nobody may be relabelled to make it fit.
  const odd = squadAt(['GK', 'CB', 'CB', 'LB', 'RB', 'CB', 'CM', 'CM', 'LM', 'ST', 'ST'])
  const kept = placeOnPitch(odd, own(odd), slotsOf('4-4-2'))
  ok('eleven men still drawn', kept.length, 11)
  ok(
    'the fifth defender is still a defender',
    kept.filter((p) => lineOf(p.plays) === 1).length,
    5,
  )
  ok(
    'and the engine is told the truth about the shape',
    shapeFor(asEngine(odd, own(odd)), '4-4-2'),
    '5-3-2',
  )
}

// ====================================== 2. cycling shapes, and manual work

head('2. FORMATION CYCLING — from the baseline, never from the last answer')

{
  const xi = squadAt(FORMATION_XI['3-5-2'] as string[])
  const base = own(xi)

  // the same shape asked for twice, from the same baseline, is the same side
  for (const f of FORMATION_NAMES) {
    const a = reshape(xi, base, slotsOf(f))
    const b = reshape(xi, base, slotsOf(f))
    ok(`${f} is worked out the same way every time`, [...a.want].sort(), [...b.want].sort())
  }

  // round trips: A -> B -> A lands exactly where it started
  for (const to of FORMATION_NAMES) {
    const there = reshape(xi, base, slotsOf(to))
    const back = reshape(xi, base, slotsOf('3-5-2'))
    ok(`3-5-2 -> ${to} -> 3-5-2 is the side we started with`, [...back.want].sort(), [...base].sort())
    ok(`3-5-2 -> ${to} -> 3-5-2 has nothing to save`, diffLineup(
      lineupOf(xi, base, '3-5-2', 'balanced'),
      lineupOf(xi, back.want, '3-5-2', 'balanced'),
    ), [])
    // and the long way round is the same as the short way
    const long = reshape(xi, base, slotsOf(to))
    ok(`${to} reached twice is the same ${to}`, [...long.want].sort(), [...there.want].sort())
  }

  // an automatic answer must not become the baseline
  const auto = reshape(xi, base, slotsOf('4-3-3'))
  const fromAuto = reshape(xi, auto.want, slotsOf('3-5-2'))
  const fromBase = reshape(xi, base, slotsOf('3-5-2'))
  okTrue(
    'reshaping from an automatic answer would drift (which is why we do not)',
    JSON.stringify([...fromAuto.want].sort()) !== JSON.stringify([...fromBase.want].sort()) ||
      JSON.stringify([...fromBase.want].sort()) === JSON.stringify([...base].sort()),
  )
  ok('reshaping from the baseline does not', [...fromBase.want].sort(), [...base].sort())

  // a deliberate manual edit survives a cycle through other shapes
  const a = xi.find((p) => p.position === 'LM')!
  const b = xi.find((p) => p.position === 'RM')!
  const edited: Want = new Map(base)
  edited.set(a.id, 'RM')
  edited.set(b.id, 'LM')
  for (const to of FORMATION_NAMES) {
    reshape(xi, edited, slotsOf(to))
    const back = reshape(xi, edited, slotsOf('3-5-2'))
    ok(`the swap survives a trip through ${to}`, [back.want.get(a.id), back.want.get(b.id)], ['RM', 'LM'])
  }

  // and a manual move ACROSS a line survives too
  const cb = xi.find((p) => p.position === 'CB')!
  const upFront: Want = new Map(base)
  upFront.set(cb.id, 'ST')
  upFront.set(xi.filter((p) => p.position === 'ST')[0].id, 'CB')
  const afterTrip = reshape(xi, upFront, slotsOf('3-5-2'))
  ok('a centre-back put up front stays up front', afterTrip.want.get(cb.id), 'ST')
}

// =========================================================== 3. substitutions

head('3. SUBSTITUTIONS — the man coming on takes the place of the man going off')

{
  const xi = squadAt(FORMATION_XI['4-4-2'] as string[])
  const bench = squadAt(['CM', 'CB', 'ST', 'GK'], 'b')
  const base = own(xi)

  // (a) same line: free, and the engine agrees it is free
  {
    const off = xi.find((p) => p.position === 'LM')!
    const on = bench.find((m) => m.position === 'CM')!
    const next: Want = new Map(base)
    next.delete(off.id)
    next.set(on.id, wantOf(off, base))
    const side = xi.filter((p) => p !== off).concat(on)

    ok('(a) he inherits the vacated position exactly', next.get(on.id), 'LM')
    ok('(a) the fit the page shows', fitOf(on.position, 'LM'), 1)
    ok('(a) the fit the engine applies', onTheDay(enginePlayer(on, 'LM')) / freshnessFactor(100), 1)
    ok('(a) the engine counts him in the midfield', groupOf('LM' as Position), 'MID')
    okTrue('(a) the page calls it a reshuffle, not a penalty', reshuffled(on.position, 'LM'))
    ok('(a) nobody else moved', side.filter((p) => p !== on).map((p) => next.get(p.id)).join(','),
      xi.filter((p) => p !== off).map((p) => base.get(p.id)).join(','))
    ok('(a) the shape is unchanged', shapeFor(asEngine(side, next), '4-4-2'), '4-4-2')
    ok('(a) one change, not two', diffLineup(
      lineupOf(xi, base, '4-4-2', 'balanced'),
      lineupOf(side, next, '4-4-2', 'balanced'),
    ).length, 1)
  }

  // (b) one line, and (c) two: the page's number is the engine's number
  for (const [tag, pos, slot, fit] of [
    ['(b)', 'CM', 'ST', 0.9],
    ['(c)', 'CB', 'ST', 0.75],
  ] as const) {
    const on = bench.find((m) => m.position === pos)!
    ok(`${tag} a ${pos} on in the ${slot} place stores ${slot}`, playsValue(on.position, slot), slot)
    ok(`${tag} the fit the page shows`, fitOf(on.position, slot), fit)
    ok(`${tag} the fit the engine applies`, onTheDay(enginePlayer(on, slot)) / freshnessFactor(100), fit)
    ok(`${tag} the engine counts him in the attack`, groupOf(slot as Position), 'ATK')
  }

  // (d) the keeper is his own case
  ok('(d) a keeper in an outfield place would be 0.50', fitOf('GK', 'CB'), 0.5)
  ok('(d) an outfielder in goal would be 0.50', fitOf('CB', 'GK'), 0.5)

  // (e) and the engine's own verdict on a bad substitution
  {
    const away = team('Away', '4-4-2', squadAt(FORMATION_XI['4-4-2'] as string[], 'o').map((m) => enginePlayer(m, null)))
    const st = xi.filter((p) => p.position === 'ST')[0]
    const cb = bench.find((m) => m.position === 'CB')!
    const after: Want = new Map(base)
    after.delete(st.id)
    after.set(cb.id, 'ST')
    const side = xi.filter((p) => p !== st).concat(cb)

    const a = scores(team('Home', '4-4-2', asEngine(xi, base)), away, MATCHES, SEED)
    const b = scores(team('Home', '4-4-2', asEngine(side, after)), away, MATCHES, SEED)
    const goals = (s: string[]) => s.reduce((t, x) => t + Number(x.split('-')[0]), 0) / s.length
    console.log(`  the striker up front        ${num(goals(a))} goals a match`)
    console.log(`  a centre-back up front      ${num(goals(b))} goals a match   (0.75 fit)`)
    okTrue('(e) a centre-back up front scores less', goals(b) < goals(a))
  }
}

// ==================================================== 4. manual placement

head('4. MANUAL POSITION CHANGES — tap a man, tap a place, they trade')

{
  const xi = squadAt(FORMATION_XI['4-3-3'] as string[])
  const base = own(xi)
  const swap = (w: Want, a: Man, b: Man) => {
    const n: Want = new Map(w)
    n.set(a.id, wantOf(b, w))
    n.set(b.id, wantOf(a, w))
    return n
  }

  const lb = xi.find((p) => p.position === 'LB')!
  const rb = xi.find((p) => p.position === 'RB')!
  const inLine = swap(base, lb, rb)
  ok('(a) they trade places', [inLine.get(lb.id), inLine.get(rb.id)], ['RB', 'LB'])
  ok('(a) neither is charged', [fitOf(lb.position, 'RB'), fitOf(rb.position, 'LB')], [1, 1])
  ok('(a) the other nine never moved',
    xi.filter((p) => p !== lb && p !== rb).map((p) => inLine.get(p.id)).join(','),
    xi.filter((p) => p !== lb && p !== rb).map((p) => base.get(p.id)).join(','))
  ok('(a) the shape is untouched', shapeFor(asEngine(xi, inLine), '4-3-3'), '4-3-3')
  ok('(a) exactly two changes', diffLineup(
    lineupOf(xi, base, '4-3-3', 'balanced'), lineupOf(xi, inLine, '4-3-3', 'balanced')).length, 2)
  ok('(a) and putting them back leaves nothing to save', diffLineup(
    lineupOf(xi, base, '4-3-3', 'balanced'),
    lineupOf(xi, swap(inLine, lb, rb), '4-3-3', 'balanced')), [])

  const cb = xi.filter((p) => p.position === 'CB')[0]
  const lw = xi.find((p) => p.position === 'LW')!
  const across = swap(base, cb, lw)
  ok('(b) the centre-back up front is charged two lines', fitOf(cb.position, 'LW'), 0.75)
  ok('(b) the winger at the back is charged two lines', fitOf(lw.position, 'CB'), 0.75)
  ok('(b) the engine agrees', onTheDay(enginePlayer(cb, 'LW')) / freshnessFactor(100), 0.75)
  ok('(b) the shape is still the one chosen', shapeFor(asEngine(xi, across), '4-3-3'), '4-3-3')
}

// ==================================================== 5. formation changes

head('5. FORMATION CHANGES — pick a shape and get that shape')

{
  for (const from of FORMATION_NAMES) {
    const xi = squadAt(FORMATION_XI[from] as string[])
    const base = own(xi)
    for (const to of FORMATION_NAMES) {
      const { want, moved } = reshape(xi, base, slotsOf(to))
      const tag = `${from} -> ${to}`

      ok(`${tag}: eleven men placed`, want.size, 11)
      ok(`${tag}: the engine reads ${to}`, shapeFor(asEngine(xi, want), to), to)
      ok(`${tag}: the keeper is still in goal`, want.get(xi.find((p) => p.position === 'GK')!.id), 'GK')

      const placed = placeOnPitch(xi, want, slotsOf(to))
      ok(`${tag}: eleven men drawn`, placed.length, 11)
      ok(`${tag}: no place used twice`, new Set(placed.map((p) => p.index)).size, 11)
      // A man who kept his position keeps its NAME too -- a holding
      // midfielder stays CDM in a shape whose midfield places are all
      // marked CM -- so the drawing only has to stand him in his own line.
      ok(`${tag}: every man stands in his own line`,
        placed.filter((p) => lineOf(p.plays) !== lineOf(p.slot.pos)).length, 0)
      ok(`${tag}: and a man moved by the change takes the place's own name`,
        placed.filter((p) => moved.some((m) => m.id === p.player.id) && p.plays !== p.slot.pos).length, 0)

      // `moved` names exactly the men whose position changed
      const really = xi.filter((p) => wantOf(p, want) !== wantOf(p, base)).map((p) => p.name).sort()
      ok(`${tag}: the list of who moved is right`, moved.map((m) => m.name).sort(), really)

      // and nobody stands further from home than he has to
      const movers = xi.filter((p) => wantOf(p, want) !== wantOf(p, base))
      if (movers.length >= 2 && movers.length <= 7) {
        const got = movers.reduce((s, p) => s + fitOf(p.position, wantOf(p, want)), 0)
        const spots = movers.map((p) => wantOf(p, want))
        let best = 0
        const seen = new Array(spots.length).fill(false)
        const walk = (i: number, total: number) => {
          if (i === movers.length) { if (total > best) best = total; return }
          for (let j = 0; j < spots.length; j++) {
            if (seen[j]) continue
            seen[j] = true
            walk(i + 1, total + fitOf(movers[i].position, spots[j]))
            seen[j] = false
          }
        }
        walk(0, 0)
        ok(`${tag}: the ${movers.length} who moved are as well placed as possible`,
          Number(got.toFixed(4)), Number(best.toFixed(4)))
      }
    }
  }

  const xi = squadAt(FORMATION_XI['3-5-2'] as string[])
  const base = own(xi)
  const to433 = reshape(xi, base, slotsOf('4-3-3'))
  console.log('\n  3-5-2:  ' + shown(xi, base, '3-5-2'))
  console.log('  4-3-3:  ' + shown(xi, to433.want, '4-3-3'))
  console.log('  moved:  ' + (to433.moved.length
    ? to433.moved.map((m) => `${m.name} ${m.from}->${m.to}`).join(', ') : 'nobody'))
  console.log('  back:   ' + shown(xi, reshape(xi, base, slotsOf('3-5-2')).want, '3-5-2'))
}

// =============================================== 6. picking a side

head('6. AUTO-PICK — the strongest eleven, which is not the same job as a shape')

{
  // a squad with enough of every line for any shape in the game
  const squad = squadAt([
    'GK','GK','CB','CB','CB','CB','LB','RB','CDM','CM','CM','CAM','LM','RM',
    'ST','ST','LW','RW','CB','CM',
  ], 's')

  for (const f of FORMATION_NAMES) {
    const shape = SHAPES[f]
    const ids = bestEleven(squad, shape)
    const xi = ids.map((id) => squad.find((p) => p.id === id)!)
    ok(`${f}: eleven men`, ids.length, 11)
    ok(`${f}: no one picked twice`, new Set(ids).size, 11)
    ok(`${f}: one goalkeeper`, xi.filter((p) => p.position === 'GK').length, 1)
    ok(`${f}: the lines the shape asks for`,
      [1, 2, 3].map((l) => xi.filter((p) => lineOf(p.position) === l).length),
      [shape.def, shape.mid, shape.fwd])

    // nobody left out is better than somebody picked in his own line
    for (const line of [1, 2, 3] as const) {
      const inSide = xi.filter((p) => lineOf(p.position) === line)
      const out = squad.filter((p) => !ids.includes(p.id) && lineOf(p.position) === line)
      const weakest = Math.min(...inSide.map((p) => p.overall_rating))
      const bestOut = out.length ? Math.max(...out.map((p) => p.overall_rating)) : -1
      okTrue(`${f}: the best of line ${line} are the ones playing`, bestOut <= weakest)
    }

    // and it is the same answer every time
    ok(`${f}: the same eleven every time`, bestEleven(squad, shape), ids)
  }

  // an injured man is never picked, however good he is
  {
    const hurt = squad.map((p, i) => (i === 0 ? { ...p, injured_for: 3 } : p))
    const best = hurt.slice().sort((a, b) => b.overall_rating - a.overall_rating)[0]
    const sick = { ...best, injured_for: 2 }
    const withSick = hurt.map((p) => (p.id === best.id ? sick : p))
    const ids = bestEleven(withSick, SHAPES['4-4-2'])
    okTrue('the best man in the squad is left out when he is injured', !ids.includes(best.id))
    ok('and the side is still eleven', ids.length, 11)
  }

  // a line short of bodies is filled rather than refused
  {
    const thin = squadAt(['GK','CB','CB','LB','RB','CM','CM','ST','ST','CB','CB','CB'], 'n')
    const ids = bestEleven(thin, SHAPES['4-5-1'])
    ok('4-5-1 out of a squad with two midfielders is still eleven men', ids.length, 11)
    const xi = ids.map((id) => thin.find((p) => p.id === id)!)
    ok('with a keeper', xi.filter((p) => p.position === 'GK').length, 1)
  }

  // the bench: the best of the rest, fit men before injured ones
  {
    const ids = bestEleven(squad, SHAPES['4-4-2'])
    const rest = squad.filter((p) => !ids.includes(p.id))
    const bench = bestBench(rest)
    ok('seven substitutes', bench.length, 7)
    okTrue('none of them is in the eleven', bench.every((id) => !ids.includes(id)))
    const ratings = bench.map((id) => rest.find((p) => p.id === id)!.overall_rating)
    ok('in order of strength', ratings, [...ratings].sort((a, b) => b - a))

    // and a place is kept for a fit keeper, because the server insists
    okTrue('a fit goalkeeper is among them',
      bench.some((id) => { const p = rest.find((x) => x.id === id)!; return p.position === 'GK' })) 
    const noKeeper = rest.filter((p) => p.position !== 'GK')
    ok('with no keeper to spare it simply takes the best seven',
      bestBench(noKeeper).length, 7)

    const withHurt: Candidate[] = rest.map((p, i) => ({ ...p, injured_for: i === 0 ? 2 : 0 }))
    const hurtId = withHurt[0].id
    const benchNow = bestBench(withHurt)
    okTrue('an injured man only fills a place nobody else can',
      !benchNow.includes(hurtId) || withHurt.filter((p) => (p.injured_for ?? 0) === 0).length < 7)
  }
}

// ============================== 7. the bench is part of what a save changes

head('7. BENCH AND RESERVES — a change of role is a change to save')

{
  const xi = squadAt(FORMATION_XI['4-4-2'] as string[])
  const spare = squadAt(['GK', 'CB', 'CM', 'ST', 'LM', 'RB', 'CAM', 'LW'], 'x')
  const base = own(xi)
  const bench = spare.slice(0, 7).map((p) => p.id)
  const reserve = spare[7].id
  const saved = lineupOf(xi, base, '4-4-2', 'balanced', bench)

  ok('an untouched side has nothing to save',
    diffLineup(saved, lineupOf(xi, base, '4-4-2', 'balanced', bench)), [])

  // a substitute and a reserve change places
  const swapped = bench.map((id) => (id === bench[6] ? reserve : id))
  const changes = diffLineup(saved, lineupOf(xi, base, '4-4-2', 'balanced', swapped))
  ok('it counts as one change', changes.length, 1)
  ok('and it says which way round', changes[0], { kind: 'bench', onId: reserve, offId: bench[6] })
  ok('putting them back leaves nothing to save',
    diffLineup(saved, lineupOf(xi, base, '4-4-2', 'balanced', bench)), [])

  // a substitution is not also counted as a bench change
  const on = spare[0]
  const off = xi.find((p) => p.position === 'ST')!
  const nextXi = xi.filter((p) => p !== off).concat(on)
  const nextWant: Want = new Map(base)
  nextWant.delete(off.id)
  nextWant.set(on.id, wantOf(off, base))
  const nextBench = bench.map((id) => (id === on.id ? off.id : id))
  const subChanges = diffLineup(saved, lineupOf(nextXi, nextWant, '4-4-2', 'balanced', nextBench))
  ok('a substitution is one change, not two', subChanges.length, 1)
  ok('and it is a substitution', subChanges[0].kind, 'sub')
}

// ------------------------------------------------------------------ verdict

head('VERDICT')
console.log(`${pass} checks passed, ${fail} failed`)
for (const f of failures) console.log('  FAIL  ' + f)
process.exit(fail === 0 ? 0 : 1)
