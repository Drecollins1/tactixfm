/** READ ONLY. Profiles and star flags for the Elite pool, for the designs. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data } = await db.from('players')
    .select('name, position, overall_rating, potential_rating, age, profile, is_star, no_fee')
    .is('club_id', null).eq('market_tier', 'Elite')
    .order('overall_rating', { ascending: false }).limit(12)
  for (const p of data ?? [])
    console.log(`${String(p.position).padEnd(3)} ${String(p.name).padEnd(14)} ${p.overall_rating}/${p.potential_rating} age ${p.age} ` +
      `${p.is_star ? 'STAR ' : '     '}${p.no_fee ? 'no_fee ' : '       '}${p.profile ?? '-'}`)
})()
