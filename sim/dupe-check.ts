import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await supabaseAdmin
    .from('clubs').select('id, name, league_tier, claimed_by, squad_selected_at')
    .eq('name', 'Da Newbreed FC')
  if (error) throw new Error(error.message)
  console.log(`rows named exactly "Da Newbreed FC": ${(data ?? []).length}`)
  for (const c of data ?? []) {
    console.log(`  ${c.id}  tier ${c.league_tier}  claimed ${c.claimed_by ? 'yes' : 'NO'}` +
      `  squad ${c.squad_selected_at ? 'picked' : 'never'}`)
  }
  // any duplicate club names at all?
  const { data: all } = await supabaseAdmin.from('clubs').select('name')
  const seen = new Map<string, number>()
  for (const c of all ?? []) seen.set(String(c.name), (seen.get(String(c.name)) ?? 0) + 1)
  const dupes = [...seen].filter(([, n]) => n > 1)
  console.log(`\n${(all ?? []).length} clubs, ${dupes.length} names used more than once`)
  for (const [n, k] of dupes.slice(0, 10)) console.log(`  ${k}x  ${n}`)
}
main()
