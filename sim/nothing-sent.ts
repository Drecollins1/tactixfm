/** READ ONLY. Did the composer check create or change anything? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const me = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))

  const KHUMALO = 'ec5aa12e-5fc3-4052-8414-9c600f046ea5'
  const UYO = 'c5b52b9d-e789-4c21-a4cd-6b1fb4655267'

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { data: recent } = await db.from('offers')
    .select('id, player_id, from_club_id, to_club_id, fee, status, created_at')
    .gte('created_at', since).order('created_at', { ascending: false })
  console.log(`offers created anywhere in the last hour: ${(recent ?? []).length}`)
  for (const o of recent ?? []) {
    console.log(`   ${String(o.created_at).slice(11,19)} ${cn.get(o.from_club_id as string)} -> ` +
      `${cn.get(o.to_club_id as string)}  fee ${o.fee}  ${o.status}`)
  }

  const { data: mine } = await db.from('offers')
    .select('id, player_id, created_at, status').eq('from_club_id', me.id).gte('created_at', since)
  console.log(`offers from Da Newbreed FC in the last hour: ${(mine ?? []).length}`)

  const { data: him } = await db.from('players')
    .select('id, name, club_id, squad_role').eq('id', KHUMALO).maybeSingle()
  console.log(`B. Khumalo: at ${cn.get(him!.club_id as string)} (${him!.squad_role}) -- unchanged, still Uyo Kings: ${him!.club_id === UYO}`)

  const { data: mgr } = await db.from('managers').select('coins').eq('id', me.claimed_by as string).maybeSingle()
  console.log(`your coins: ${Number(mgr!.coins).toLocaleString('en-GB')}`)

  const { count: transfers } = await db.from('transfers').select('id', { count: 'exact', head: true })
  console.log(`transfer rows: ${transfers}`)
})()
