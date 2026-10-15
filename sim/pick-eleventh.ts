import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: club } = await supabaseAdmin.from('clubs').select('id').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: all } = await supabaseAdmin
    .from('players').select('id, name, position, squad_role, overall_rating, injured_for')
    .eq('club_id', club!.id)
  const MID = ['CDM', 'CM', 'CAM', 'LM', 'RM']
  const cands = (all ?? []).filter((p) =>
    p.squad_role !== 'Starting XI' && MID.includes(String(p.position)) && Number(p.injured_for ?? 0) === 0)
  cands.sort((a, b) => Number(b.overall_rating) - Number(a.overall_rating))
  console.log(`club id: ${club!.id}`)
  console.log(`XI currently: ${(all ?? []).filter((p) => p.squad_role === 'Starting XI').length}`)
  console.log(`bench: ${(all ?? []).filter((p) => p.squad_role === 'Bench').length}, reserves: ${(all ?? []).filter((p) => p.squad_role === 'Reserve').length}`)
  console.log('\nfit midfielders outside the XI, best first:')
  for (const p of cands) console.log(`  ${p.id}  ${String(p.position).padEnd(4)} ${String(p.name).padEnd(20)} ${p.overall_rating}  ${p.squad_role}`)
  const pick = cands.find((p) => p.squad_role === 'Reserve') ?? cands[0]
  if (pick) {
    console.log(`\nbest choice that keeps the bench at 7: ${pick.name} (${pick.position} ${pick.overall_rating}, ${pick.squad_role})`)
    console.log(`id: ${pick.id}`)
  }
}
main()
