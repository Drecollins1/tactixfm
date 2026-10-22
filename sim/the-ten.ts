/** READ ONLY. The ten men Da Newbreed sold into the Elite pool: where are they? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, league_tier').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c]))
  const me = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!

  const { data: sells } = await db.from('transfers')
    .select('player_id, created_at, price')
    .eq('transfer_type', 'sell').eq('from_club_id', me.id)
    .order('created_at', { ascending: true })
  const ids = (sells ?? []).map((s) => s.player_id as string)
  console.log(`sell rows from Da Newbreed: ${ids.length}`)

  const { data: men } = await db.from('players')
    .select('id, name, club_id, market_tier, overall_rating').in('id', ids)
  const found = new Map((men ?? []).map((p) => [p.id as string, p]))
  console.log(`of those player rows still existing: ${found.size}`)
  console.log('')
  for (const s of sells ?? []) {
    const p = found.get(s.player_id as string)
    if (!p) { console.log(`   ${String(s.created_at).slice(0,10)}  PLAYER ROW GONE (his transfer rows went with him)`); continue }
    const where = p.club_id ? `at ${cn.get(p.club_id as string)?.name}` : `free agent in the ${p.market_tier ?? 'NO'} pool`
    console.log(`   ${String(s.created_at).slice(0,10)}  ${String(p.name).padEnd(14)} ${p.overall_rating}  ${where}`)
  }

  // and the reverse: of the 35 in the Elite pool, when were they created?
  const { data: pool } = await db.rpc('market_pool', { p_tier: 'Elite' })
  const poolIds = ((pool ?? []) as { id: string }[]).map((p) => p.id)
  const { data: rows } = await db.from('players').select('id, created_at').in('id', poolIds)
  const days = new Map<string, number>()
  for (const r of rows ?? []) {
    const d = String(r.created_at ?? '').slice(0, 10) || 'unknown'
    days.set(d, (days.get(d) ?? 0) + 1)
  }
  console.log('')
  console.log('the 35 men now in the Elite pool, by the day their row was created:')
  for (const [d, n] of [...days.entries()].sort()) console.log(`   ${d}: ${n}`)
})()
