/** READ ONLY. The man I flagged last time as "invisible in every market". */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data } = await db.from('players')
    .select('id, name, age, overall_rating, club_id, market_tier, squad_role, retired_at, retiring')
    .eq('name', 'G. Keita').is('club_id', null)
  for (const p of data ?? []) {
    console.log(`${p.name} ${p.overall_rating}, age ${p.age}`)
    console.log(`   club_id ${p.club_id} | market_tier ${p.market_tier} | squad_role ${p.squad_role}`)
    console.log(`   retired_at ${p.retired_at} | retiring ${p.retiring}`)
  }
  const { count: retiredRows } = await db.from('players')
    .select('id', { count: 'exact', head: true }).eq('squad_role', 'Retired')
  console.log('')
  console.log('retired player rows kept in the table:', retiredRows)
})()
