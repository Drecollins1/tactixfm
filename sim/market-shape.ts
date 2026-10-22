/** READ ONLY. What market_pool and squad_values actually return today. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: pool } = await db.rpc('market_pool', { p_tier: 'Elite' })
  const { data: club } = await db.from('clubs').select('id').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: squad } = await db.rpc('squad_values', { p_club: club!.id })
  console.log('market_pool keys :', Object.keys(((pool ?? []) as any[])[0] ?? {}).join(', '))
  console.log('squad_values keys:', Object.keys(((squad ?? []) as any[])[0] ?? {}).join(', '))
  console.log('pool rows', (pool as any[])?.length, '| squad rows', (squad as any[])?.length)
})()
