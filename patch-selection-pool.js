/**
 * Adds generateSelectionPool() to lib/playerGenerator.ts
 *
 * A 30-player pool with a sensible spread, so a manager picking 18 has a
 * real choice rather than a forced one. generatePlayers(30) would cycle the
 * 25-man AI shape and hand out five goalkeepers.
 *
 * Run once:  node patch-selection-pool.js
 */

const fs = require('fs')
const path = 'lib/playerGenerator.ts'

const addition = `
/** 30-player shape a new manager picks 18 from. Deliberately deeper than
 *  the squad they will end up with, so the choice actually matters. */
const SELECTION_POOL_SHAPE: Position[] = [
  'GK', 'GK', 'GK',
  'CB', 'CB', 'CB', 'CB', 'CB', 'LB', 'LB', 'RB', 'RB',
  'CDM', 'CDM', 'CM', 'CM', 'CM', 'CM', 'CAM', 'CAM', 'LM', 'LM', 'RM', 'RM',
  'ST', 'ST', 'ST', 'CF', 'LW', 'RW',
]

/** The pool shown on the squad selection screen. */
export function generateSelectionPool(tier: Tier): GeneratedPlayer[] {
  const used = new Set<string>()
  return SELECTION_POOL_SHAPE.map((pos) => buildPlayer(tier, pos, used))
}
`

const source = fs.readFileSync(path, 'utf8')

if (source.includes('generateSelectionPool')) {
  console.log('ALREADY PATCHED - no change made.')
  process.exit(0)
}

fs.writeFileSync(path, source.trimEnd() + '\n' + addition, 'utf8')
console.log('PATCHED OK - generateSelectionPool added.')
