/** READ ONLY. The 18 Oct Durban Rovers deal, row by row. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: c } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((c ?? []).map((x) => [x.id as string, x.name as string]))
  const rovers = (c ?? []).find((x) => x.name === 'Durban Rovers')!
  const { data: t } = await db
    .from('transfers')
    .select('id, player_id, from_club_id, to_club_id, price, transfer_type, created_at, swap_with, season_id, status')
    .or(`from_club_id.eq.${rovers.id},to_club_id.eq.${rovers.id}`)
    .order('created_at', { ascending: false })
    .limit(20)
  const ids = [...new Set((t ?? []).flatMap((r) => [r.player_id, r.swap_with]).filter(Boolean) as string[])]
  const { data: p } = await db.from('players').select('id, name, club_id').in('id', ids)
  const pn = new Map((p ?? []).map((x) => [x.id as string, x]))
  for (const r of t ?? []) {
    const who = pn.get(r.player_id as string)
    console.log(`${r.created_at.slice(0,16)} ${r.transfer_type.padEnd(7)} ` +
      `${(who?.name ?? '?').padEnd(14)} ${String(r.price).padStart(8)}  ` +
      `${(cn.get(r.from_club_id as string) ?? 'pool').padEnd(16)} -> ${(cn.get(r.to_club_id as string) ?? 'pool').padEnd(16)}` +
      `  swap_with=${r.swap_with ? pn.get(r.swap_with as string)?.name ?? r.swap_with : '-'}` +
      `  now at ${who?.club_id ? cn.get(who.club_id as string) : 'no club'}`)
  }
})()
