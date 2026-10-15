/** READ-ONLY. Who can fill the empty midfield slot. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: club } = await supabaseAdmin
    .from('clubs').select('id').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: squad } = await supabaseAdmin
    .from('players')
    .select('name, position, squad_role, overall_rating, injured_for')
    .eq('club_id', club!.id)
    .neq('squad_role', 'Starting XI')
    .order('overall_rating', { ascending: false })
  const MID = ['CDM', 'CM', 'CAM', 'LM', 'RM']
  console.log('midfielders not in the XI, best first:\n')
  for (const p of squad ?? []) {
    if (!MID.includes(String(p.position))) continue
    const hurt = Number(p.injured_for ?? 0) > 0
    console.log(`  ${String(p.position).padEnd(4)} ${String(p.name).padEnd(22)} ${p.overall_rating}` +
      `  ${p.squad_role}${hurt ? `   INJURED ${p.injured_for} - cannot play` : ''}`)
  }
  console.log('\nany outfield player, best first (if you would rather change shape):')
  let n = 0
  for (const p of squad ?? []) {
    if (String(p.position) === 'GK' || Number(p.injured_for ?? 0) > 0) continue
    if (n++ >= 5) break
    console.log(`  ${String(p.position).padEnd(4)} ${String(p.name).padEnd(22)} ${p.overall_rating}  ${p.squad_role}`)
  }
}
main()
