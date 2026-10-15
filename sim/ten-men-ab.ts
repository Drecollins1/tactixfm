/**
 * BOTH FIXES, TESTED AGAINST THE REAL SQUADS.
 *
 * For every managed club, sell each Starting XI player in turn and ask:
 *
 *   BEFORE  -- the side drops to ten and the squad page refuses every
 *              save, because swap cannot change the count.
 *   066     -- the best fit substitute is promoted. Is the side eleven
 *              again, and does it still fit the shape?
 *   page    -- if 066 found nobody (empty or injured bench), can the
 *              manager now ADD a man himself?
 *
 * Read-only: it sells nobody, it only computes what would happen.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
import { lineupProblem } from '../lib/lineup'
import { xiRulesFor } from '../app/api/squad/route'

const LINE = (p: string) =>
  p === 'GK' ? 'GK'
  : ['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(p) ? 'DEF'
  : ['CDM', 'CM', 'CAM', 'LM', 'RM'].includes(p) ? 'MID' : 'FWD'

interface P { id: string; name: string; position: string; squad_role: string; overall_rating: number; injured_for: number | null }

/** exactly what 066 does, in TypeScript, so it can be checked without a write */
function backfill(squad: P[], sellerLostLine: string, soldWasGK = false): P | null {
  if (soldWasGK) {
    const keepers = squad.filter(
      (p) => p.position === 'GK' && p.squad_role !== 'Starting XI' && Number(p.injured_for ?? 0) === 0,
    )
    keepers.sort((a, b) =>
      (a.squad_role === 'Bench' ? 0 : 1) - (b.squad_role === 'Bench' ? 0 : 1) ||
      b.overall_rating - a.overall_rating)
    return keepers[0] ?? null
  }
  const bench = squad.filter((p) => p.squad_role === 'Bench' && Number(p.injured_for ?? 0) === 0)
  bench.sort((a, b) =>
    (LINE(a.position) === sellerLostLine ? 0 : 1) - (LINE(b.position) === sellerLostLine ? 0 : 1) ||
    b.overall_rating - a.overall_rating)
  return bench[0] ?? null
}

async function main() {
  const { data: clubs } = await supabaseAdmin
    .from('clubs').select('id, name, selected_formation').not('claimed_by', 'is', null).order('name')

  let cases = 0, brokenBefore = 0, fixedBy066 = 0, stillShort = 0, shapeOff = 0, needsPage = 0
  const examples: string[] = []

  for (const c of clubs ?? []) {
    const { data } = await supabaseAdmin
      .from('players')
      .select('id, name, position, squad_role, overall_rating, injured_for')
      .eq('club_id', c.id)
    const squad = (data ?? []) as unknown as P[]
    const rules = xiRulesFor(c.selected_formation as string)
    const xi = squad.filter((p) => p.squad_role === 'Starting XI')
    if (xi.length !== 11) continue

    for (const sold of xi) {
      cases++
      const after = squad.filter((p) => p.id !== sold.id)
      const shortXI = after.filter((p) => p.squad_role === 'Starting XI')
      if (shortXI.length === 10) brokenBefore++

      const replacement = backfill(after, LINE(sold.position), sold.position === 'GK')
      if (!replacement) {
        stillShort++
        // can the manager add someone himself? (the page fix)
        const spare = after.filter((p) => p.squad_role !== 'Starting XI' && Number(p.injured_for ?? 0) === 0)
        if (spare.length > 0) needsPage++
        continue
      }
      const newXI = [...shortXI, replacement]
      const outside = after.filter((p) => !newXI.some((x) => x.id === p.id))
      const problem = lineupProblem(
        newXI as never, outside as never, rules as never,
      )
      if (newXI.length === 11) fixedBy066++
      if (problem) {
        shapeOff++
        if (examples.length < 4) examples.push(`${c.name}: sold ${sold.position} ${sold.name} -> promoted ${replacement.position} ${replacement.name}  => ${problem}`)
      }
    }
  }

  console.log(`sales simulated across every managed club: ${cases}\n`)
  console.log(`BEFORE  side left on ten with no way back:  ${brokenBefore}  (${(100 * brokenBefore / cases).toFixed(0)}%)`)
  console.log(`066     a substitute promoted, side is 11:  ${fixedBy066}  (${(100 * fixedBy066 / cases).toFixed(0)}%)`)
  console.log(`        bench had nobody fit, still short:  ${stillShort}`)
  console.log(`        of those, the page fix can rescue:  ${needsPage}`)
  console.log(`\nshape no longer fits after the promotion:   ${shapeOff}`)
  for (const e of examples) console.log(`  ${e}`)
}
main()
