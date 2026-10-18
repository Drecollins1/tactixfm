import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await supabaseAdmin
    .from('clubs').select('id, name, league_tier').eq('name', 'Ashford Town')
  if (error) throw new Error(error.message)
  console.log(`clubs named Ashford Town: ${(data ?? []).length}`)
  for (const c of data ?? []) console.log(`   ${String(c.id).slice(0,8)}  ${c.league_tier}`)
  const { data: lg, error: e2 } = await supabaseAdmin.from('leagues').select('id, tier, name')
  if (e2) { console.log(`leagues: ${e2.message}`); return }
  console.log(`\nleagues: ${(lg ?? []).length}`)
  for (const l of lg ?? []) console.log(`   ${String(l.id).slice(0,8)}  ${l.tier ?? ''}  ${l.name ?? ''}`)
}
main()
