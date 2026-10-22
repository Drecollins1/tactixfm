/** READ ONLY. Who is in the players table, and what state are they in? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const n = async (f?: (q: any) => any) => {
  let q = db.from('players').select('id', { count: 'exact', head: true })
  if (f) q = f(q)
  return (await q).count ?? 0
}
;(async () => {
  console.log('players table:', await n())
  console.log('  at a club          ', await n((q) => q.not('club_id', 'is', null)))
  console.log('  free, in a pool    ', await n((q) => q.is('club_id', null).not('market_tier', 'is', null)))
  console.log('  free, in NO pool   ', await n((q) => q.is('club_id', null).is('market_tier', null)))
  console.log('    of those, Retired', await n((q) => q.is('club_id', null).is('market_tier', null).eq('squad_role', 'Retired')))
  console.log('    of those, not    ', await n((q) => q.is('club_id', null).is('market_tier', null).neq('squad_role', 'Retired')))
  console.log('')
  console.log('free agents by tier, and how many are stars / free veterans:')
  for (const t of ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']) {
    const all = await n((q) => q.is('club_id', null).eq('market_tier', t))
    const stars = await n((q) => q.is('club_id', null).eq('market_tier', t).eq('is_star', true))
    const vets = await n((q) => q.is('club_id', null).eq('market_tier', t).eq('no_fee', true))
    console.log(`   ${t.padEnd(9)} ${String(all).padStart(3)}  (stars ${stars}, free veterans ${vets}, ordinary ${all - stars - vets})`)
  }
  console.log('')
  const { data: odd } = await db.from('players')
    .select('id, name, squad_role, overall_rating, retired_at')
    .is('club_id', null).is('market_tier', null).neq('squad_role', 'Retired').limit(5)
  if ((odd ?? []).length) {
    console.log('free agents in no pool and not retired — invisible in every market:')
    for (const p of odd ?? []) console.log(`   ${p.name} ${p.overall_rating} squad_role=${p.squad_role} retired_at=${p.retired_at}`)
  }
})()
