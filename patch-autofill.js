/**
 * Fixes squad auto-fill.
 *
 * Before: the 7 automatic reserves were the first 7 of the fixed 25-man AI
 * shape, which starts GK, GK, GK. A manager who picked 2 keepers ended up
 * with 5, two of them on the bench instead of useful outfield cover.
 *
 * After: the fill looks at what was picked and adds what is missing.
 *
 * Run once:  node patch-autofill.js
 */

const fs = require('fs')

let failures = 0

function patch(path, before, after, label) {
  const source = fs.readFileSync(path, 'utf8')

  if (source.includes(after.trim().split('\n')[0])) {
    console.log(`${label}: ALREADY PATCHED`)
    return
  }

  const hits = source.split(before).length - 1
  if (hits !== 1) {
    console.log(`${label}: FAILED - expected 1 match, found ${hits}`)
    failures++
    return
  }

  fs.writeFileSync(path, source.replace(before, after), 'utf8')
  console.log(`${label}: PATCHED OK`)
}

// ---- 1. let the generator build a named list of positions ---------------

patch(
  'lib/playerGenerator.ts',
  `/** The pool shown on the squad selection screen. */`,
  `/** Build exactly the positions asked for. Used to top up a squad with the
 *  cover it is actually short of. */
export function generateAtPositions(
  tier: Tier,
  positions: Position[],
): GeneratedPlayer[] {
  const used = new Set<string>()
  return positions.map((pos) => buildPlayer(tier, pos, used))
}

/** The pool shown on the squad selection screen. */`,
  'playerGenerator.ts',
)

// ---- 2. import it in the route ------------------------------------------

patch(
  'app/api/squad-select/route.ts',
  `  generatePlayers,
  type GeneratedPlayer,
  type Tier,`,
  `  generateAtPositions,
  type GeneratedPlayer,
  type Position,
  type Tier,`,
  'route.ts imports',
)

// ---- 3. fill the gaps instead of the first 7 ----------------------------

patch(
  'app/api/squad-select/route.ts',
  `    const extras = generatePlayers(tier, AUTO_FILL)`,
  `    // What a balanced 25-man squad looks like. The reserves top up
    // whatever the manager's 18 left thin, rather than being a fixed list.
    const TARGET: Record<string, number> = {
      GK: 3, CB: 4, LB: 2, RB: 2,
      CDM: 2, CM: 3, CAM: 2, LM: 1, RM: 1,
      ST: 2, CF: 1, LW: 1, RW: 1,
    }

    const have: Record<string, number> = {}
    for (const p of chosen) have[p.position] = (have[p.position] ?? 0) + 1

    const needed: Position[] = []
    for (const [pos, target] of Object.entries(TARGET)) {
      const short = target - (have[pos] ?? 0)
      for (let i = 0; i < short; i++) needed.push(pos as Position)
    }

    // if the picks already cover everything, add general outfield cover
    while (needed.length < AUTO_FILL) needed.push('CM')

    const extras = generateAtPositions(tier, needed.slice(0, AUTO_FILL))`,
  'route.ts auto-fill',
)

process.exit(failures > 0 ? 1 : 0)
