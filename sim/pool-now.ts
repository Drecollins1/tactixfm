/** READ ONLY. The Elite pool as it stands, top rows, with ids. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: pool } = await db.rpc('market_pool', { p_tier: 'Elite' })
  for (const p of ((pool ?? []) as any[]).slice(0, 8)) {
    console.log(`${String(p.id).slice(0,8)}  ${String(p.position).padEnd(3)} ${String(p.name).padEnd(14)} ` +
      `${p.overall_rating}/${p.potential_rating}  star=${p.is_star}  price=${String(p.price).padStart(7)}`)
  }
  const { data: all } = await db.from('players')
    .select('id, name, overall_rating, is_star, no_fee, club_id, market_tier')
    .is('club_id', null).eq('market_tier', 'Elite').eq('name', 'L. Afolabi')
  console.log('')
  console.log('every free agent called L. Afolabi in the Elite pool:')
  for (const p of all ?? []) console.log(`   ${String(p.id).slice(0,8)} rating ${p.overall_rating} star ${p.is_star} no_fee ${p.no_fee}`)
})()
