/**
 * Tactix FM — the engine's formation and the picture of it are the same
 *
 *   npx --yes tsx sim/slot-geometry.ts
 *
 * No database, no network, no writes. Pure functions.
 *
 * There are now two descriptions of what a formation IS:
 *
 *   lib/lineup.ts TEMPLATES   eleven positions, written for the arranger,
 *                             which decides what the ENGINE plays
 *   lib/squadShape.ts slotsFor()  eleven places with positions, written for
 *                             the squad page, which decides what is DRAWN
 *
 * They were arrived at separately and they agree exactly, which is why the
 * tactical pitch can stand the arranger's eleven on the squad page's
 * geometry without translating between them. That agreement is load-bearing
 * and nothing enforces it but this file: let them drift and a manager would
 * be shown a shape his side is not in, which is the whole fault this work
 * exists to fix.
 */
import { TEMPLATES } from '../lib/lineup'
import { slotsFor } from '../lib/squadShape'
import { FORMATIONS } from '../lib/engine/match-engine'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = ''): boolean => {
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
  if (!c) fail++
  return c
}

;(() => {
  say('TEMPLATES AND THE PITCH GEOMETRY')

  rule('1. THE SAME ELEVEN POSITIONS, SHAPE BY SHAPE')
  for (const name of Object.keys(TEMPLATES)) {
    const shape = FORMATIONS[name]?.shape
    if (!ok(`${name} has an engine entry`, Boolean(shape))) continue
    const drawn = slotsFor(name, shape!)
    const mine = [...TEMPLATES[name]].sort().join(' ')
    const theirs = drawn.map((s) => s.pos).sort().join(' ')
    ok(`${name.padEnd(8)} arranger and pitch agree`, mine === theirs,
      `\n        arranger ${mine}\n        pitch    ${theirs}`)
  }

  rule('2. EVERY PLACE IS ON THE PITCH')
  for (const name of Object.keys(TEMPLATES)) {
    const drawn = slotsFor(name, FORMATIONS[name].shape)
    const off = drawn.filter((s) => s.x < 2 || s.x > 98 || s.y < 2 || s.y > 98)
    ok(`${name.padEnd(8)} all eleven inside the touchlines`, off.length === 0,
      off.map((s) => `${s.pos}(${s.x},${s.y})`).join(' '))
  }

  rule('3. THE KEEPER IS AT THE BACK, THE FORWARDS AT THE FRONT')
  for (const name of Object.keys(TEMPLATES)) {
    const drawn = slotsFor(name, FORMATIONS[name].shape)
    const gk = drawn.find((s) => s.pos === 'GK')!
    const deepest = Math.max(...drawn.filter((s) => s.pos !== 'GK').map((s) => s.y))
    ok(`${name.padEnd(8)} the goalkeeper is behind everyone`, gk.y > deepest,
      `GK at ${gk.y}, deepest outfielder at ${deepest}`)
  }

  rule('4. 4-2-3-1 STANDS IN FIVE ROWS, THE OTHERS IN FOUR')
  for (const name of Object.keys(TEMPLATES)) {
    const rows = new Set(slotsFor(name, FORMATIONS[name].shape).map((s) => Math.round(s.y))).size
    const want = name === '4-2-3-1' ? 5 : 4
    ok(`${name.padEnd(8)} ${rows} rows`, rows === want, `${rows}, wanted ${want}`)
  }

  say()
  say(fail === 0 ? 'The engine and the picture agree.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})()
