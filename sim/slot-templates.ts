/**
 * Tactix FM — do the proposed slot templates actually produce their shapes?
 *
 *   npx --yes tsx sim/slot-templates.ts
 *
 * No database, no network, no writes. Pure functions against the real
 * tables in lib/lineup.ts and lib/engine/match-engine.ts.
 *
 * The design in LIVE-TACTICS-AUDIT.md rests on one claim: that confirming a
 * formation can assign eleven slots such that `shapeFor` returns the shape
 * the manager picked, so the engine applies that shape's multipliers. That
 * claim is checkable before a line of it is built, and this checks it.
 *
 * It also checks the thing Ola asked to be investigated: that 4-5-1 and
 * 4-2-3-1 come out as DIFFERENT arrangements rather than one standing in
 * for the other.
 */
import { shapeFor, LINE_OF } from '../lib/lineup'
import { FORMATIONS } from '../lib/engine/match-engine'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
  if (!c) fail++
}

/**
 * Eleven slots per shape. Chosen so the LINE_OF counts come out right and
 * the two (4,5,1) shapes are genuinely different jobs: 4-2-3-1 is two
 * holding midfielders behind a band of three, 4-5-1 is a flat five.
 *
 * LW and RW count as FORWARDS in LINE_OF, which is why 4-2-3-1's band of
 * three is LM/CAM/RM and not LW/CAM/RW -- the latter would make it a
 * three-forward shape.
 */
const TEMPLATES: Record<string, string[]> = {
  '4-4-2':   ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'RM', 'ST', 'ST'],
  '4-3-3':   ['GK', 'LB', 'CB', 'CB', 'RB', 'CM', 'CM', 'CM', 'LW', 'ST', 'RW'],
  '3-5-2':   ['GK', 'CB', 'CB', 'CB', 'LM', 'CM', 'CM', 'CM', 'RM', 'ST', 'ST'],
  '5-3-2':   ['GK', 'LWB', 'CB', 'CB', 'CB', 'RWB', 'CM', 'CM', 'CM', 'ST', 'ST'],
  '4-2-3-1': ['GK', 'LB', 'CB', 'CB', 'RB', 'CDM', 'CDM', 'LM', 'CAM', 'RM', 'ST'],
  '4-5-1':   ['GK', 'LB', 'CB', 'CB', 'RB', 'LM', 'CM', 'CM', 'CM', 'RM', 'ST'],
  '5-4-1':   ['GK', 'LWB', 'CB', 'CB', 'CB', 'RWB', 'LM', 'CM', 'CM', 'RM', 'ST'],
}

const count = (slots: string[]) => {
  let gk = 0, def = 0, mid = 0, fwd = 0
  for (const s of slots) {
    const l = LINE_OF[s]
    if (l === 'GK') gk++
    else if (l === 'DEF') def++
    else if (l === 'MID') mid++
    else if (l === 'FWD') fwd++
    else return null
  }
  return { gk, def, mid, fwd }
}

;(async () => {
  say('SLOT TEMPLATES   (no database, no writes)')

  rule('1. EVERY SLOT IS A POSITION THE GAME KNOWS')
  for (const [name, slots] of Object.entries(TEMPLATES)) {
    const unknown = slots.filter((s) => !(s in LINE_OF))
    ok(`${name.padEnd(8)} all eleven slots recognised`, unknown.length === 0, unknown.join(','))
  }

  rule('2. ELEVEN MEN, ONE KEEPER')
  for (const [name, slots] of Object.entries(TEMPLATES)) {
    const c = count(slots)!
    ok(`${name.padEnd(8)} 11 men, 1 GK`, slots.length === 11 && c.gk === 1,
      `${slots.length} men, ${c.gk} GK`)
  }

  rule('3. THE LINES MATCH THE ENGINE’S OWN SHAPE FOR THAT FORMATION')
  for (const [name, slots] of Object.entries(TEMPLATES)) {
    const c = count(slots)!
    const want = FORMATIONS[name]?.shape
    ok(`${name.padEnd(8)} ${c.def}-${c.mid}-${c.fwd} vs engine ${want.def}-${want.mid}-${want.fwd}`,
      c.def === want.def && c.mid === want.mid && c.fwd === want.fwd)
  }

  rule('4. THE WHOLE CLAIM, IN ONE LINE EACH')
  say('   After arranging, does shapeFor return the shape that was picked?')
  for (const [name, slots] of Object.entries(TEMPLATES)) {
    const xi = slots.map((s) => ({ position: s, plays: null as string | null }))
    const got = shapeFor(xi, name)
    ok(`${name.padEnd(8)} picked ${name.padEnd(8)} -> engine plays ${got}`, got === name, got)
  }

  rule('5. AND IT STILL WORKS WHEN THE MEN ARE OUT OF POSITION')
  say('   The slots are what count, not what the men naturally are. Here every')
  say('   outfielder is a centre back by trade, put in the template’s slots.')
  for (const [name, slots] of Object.entries(TEMPLATES)) {
    const xi = slots.map((s) => ({ position: s === 'GK' ? 'GK' : 'CB', plays: s }))
    const got = shapeFor(xi, name)
    ok(`${name.padEnd(8)} eleven centre backs arranged as ${name.padEnd(8)} -> ${got}`,
      got === name, got)
  }

  rule('6. 4-5-1 AND 4-2-3-1 ARE DIFFERENT ARRANGEMENTS')
  const a = FORMATIONS['4-5-1']
  const b = FORMATIONS['4-2-3-1']
  say(`   4-5-1    attack ${a.attackMult}  midfield ${a.midfieldMult}  defence ${a.defenseMult}`)
  say(`   4-2-3-1  attack ${b.attackMult}  midfield ${b.midfieldMult}  defence ${b.defenseMult}`)
  ok('the engine already rates them differently',
    a.attackMult !== b.attackMult || a.defenseMult !== b.defenseMult)
  const slotsA = TEMPLATES['4-5-1'].join(' ')
  const slotsB = TEMPLATES['4-2-3-1'].join(' ')
  say(`   4-5-1    ${slotsA}`)
  say(`   4-2-3-1  ${slotsB}`)
  ok('and the two templates put men in different jobs', slotsA !== slotsB)
  ok('each resolves to itself, not to the other',
    shapeFor(TEMPLATES['4-5-1'].map((s) => ({ position: s })), '4-5-1') === '4-5-1'
    && shapeFor(TEMPLATES['4-2-3-1'].map((s) => ({ position: s })), '4-2-3-1') === '4-2-3-1')

  say()
  say('   The remaining ambiguity is the FALLBACK, where the eleven does not')
  say('   count to the shape asked for:')
  const drift = TEMPLATES['4-5-1'].map((s) => ({ position: s }))
  say(`   an exact 4-5-1 eleven that asked for 4-3-3 -> ${shapeFor(drift, '4-3-3')}`)
  say('   which is 4-2-3-1 on list order alone. That is what the proposed')
  say('   fallback rule in LIVE-TACTICS-AUDIT.md changes.')

  say()
  say(fail === 0 ? 'Every template holds. The design is buildable as written.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})()
