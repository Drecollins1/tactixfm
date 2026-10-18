import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await supabaseAdmin
    .from('clubs').select('id, name, claimed_by, squad_selected_at')
    .not('claimed_by', 'is', null).is('squad_selected_at', null)
  if (error) throw new Error(error.message)
  console.log(`clubs claimed but with NO squad picked: ${(data ?? []).length}`)
  for (const c of data ?? []) console.log(`  ${c.name}  (${c.id})`)
}
main()
