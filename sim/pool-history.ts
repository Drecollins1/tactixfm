/** READ ONLY. Do any free agents carry a former club? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const { data: fa } = await db.from('players')
    .select('id, name, position, overall_rating, age, market_tier')
    .is('club_id', null).limit(1000)
  const { data: mv } = await db.from('transfers')
    .select('player_id, from_club_id, created_at, price, transfer_type')
    .in('player_id', (fa ?? []).map((p) => p.id as string))
    .not('from_club_id', 'is', null)
  const byId = new Map((fa ?? []).map((p) => [p.id as string, p]))
  console.log('free agents', (fa ?? []).length, '| with a former club', new Set((mv ?? []).map((m) => m.player_id)).size)
  for (const m of (mv ?? []).slice(0, 12)) {
    const p = byId.get(m.player_id as string)!
    console.log(`  ${p.market_tier ?? '-'} ${p.position} ${p.name} ${p.overall_rating} age ${p.age} ` +
      `— left ${cn.get(m.from_club_id as string)} on ${(m.created_at as string).slice(0,10)} ` +
      `(${m.transfer_type}, ${Number(m.price).toLocaleString('en-GB')})`)
  }
})()
