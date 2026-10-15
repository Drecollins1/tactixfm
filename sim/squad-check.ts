/** READ-ONLY. Does each managed club's XI fit the shape it is set to? */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
import { lineupProblem } from '../lib/lineup'
import { FORMATIONS as SHAPES, DEFAULT_FORMATION } from '../lib/engine/match-engine'

async function main() {
  const { data: clubs, error } = await supabaseAdmin
    .from('clubs')
    .select('id, name, selected_formation, selected_tactic')
    .not('claimed_by', 'is', null)
    .order('name')
  if (error) throw new Error(error.message)

  for (const c of clubs ?? []) {
    const { data: xi, error: e2 } = await supabaseAdmin
      .from('players')
      .select('id, name, position, squad_role, injured_for')
      .eq('club_id', c.id)
      .eq('squad_role', 'Starting XI')
    if (e2) { console.log(`${c.name}: ${e2.message}`); continue }

    const shapeName = (c.selected_formation as string) ?? DEFAULT_FORMATION
    const shape = (SHAPES as Record<string, { shape: unknown }>)[shapeName]
    const counts = { GK: 0, DEF: 0, MID: 0, FWD: 0 } as Record<string, number>
    for (const p of xi ?? []) {
      const pos = String(p.position)
      const line = pos === 'GK' ? 'GK' : /B$/.test(pos) || pos === 'CB' ? 'DEF' : /M$/.test(pos) ? 'MID' : 'FWD'
      counts[line]++
    }
    let problem: string | null = null
    try {
      problem = (lineupProblem as (a: unknown, b: unknown) => string | null)(xi ?? [], shapeName)
    } catch (err) {
      problem = `lineupProblem threw: ${err instanceof Error ? err.message : String(err)}`
    }
    const injured = (xi ?? []).filter((p) => Number(p.injured_for ?? 0) > 0).length
    const flag = problem || (xi ?? []).length !== 11 ? '   <-- PROBLEM' : ''
    console.log(`${String(c.name).padEnd(18)} ${String(shapeName).padEnd(6)} XI=${String((xi ?? []).length).padStart(2)}` +
      `  GK${counts.GK} DEF${counts.DEF} MID${counts.MID} FWD${counts.FWD}` +
      `${injured ? `  injured:${injured}` : ''}${flag}`)
    if (problem) console.log(`    -> ${problem}`)
    if (!shape) console.log(`    -> formation "${shapeName}" is not in FORMATIONS`)
  }
}
main()
