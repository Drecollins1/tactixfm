/** READ ONLY. What the Offers screen would actually show Ola right now. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const mine = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!
  const { data: o } = await db.from('offers')
    .select('id, player_id, swap_player_id, from_club_id, to_club_id, fee, counter_fee, status, message, expires_at, decided_at, created_at, rounds')
    .or(`from_club_id.eq.${mine.id},to_club_id.eq.${mine.id}`)
    .order('created_at', { ascending: false }).limit(30)
  const ids = [...new Set((o ?? []).flatMap((x) => [x.player_id, x.swap_player_id]).filter(Boolean) as string[])]
  const { data: pl } = await db.from('players')
    .select('id, name, position, overall_rating, age, profile, club_id').in('id', ids)
  const pm = new Map((pl ?? []).map((p) => [p.id as string, p]))
  console.log('offers involving Da Newbreed FC:', (o ?? []).length)
  for (const x of o ?? []) {
    const p = pm.get(x.player_id as string)
    const s = x.swap_player_id ? pm.get(x.swap_player_id as string) : null
    console.log(`  ${String(x.status).padEnd(10)} ${String(x.created_at).slice(0,16)} ` +
      `${x.from_club_id === mine.id ? 'MADE  ->' : 'GOT   <-'} ${cn.get((x.from_club_id === mine.id ? x.to_club_id : x.from_club_id) as string)}`)
    console.log(`      for ${p?.name ?? '?'} (${p?.overall_rating} ${p?.position}${p?.profile ? ', ' + p.profile : ''})` +
      ` fee ${Number(x.fee).toLocaleString('en-GB')}` +
      `${x.counter_fee !== null ? ` counter ${Number(x.counter_fee).toLocaleString('en-GB')}` : ''}` +
      `${s ? ` + swap ${s.name} (${s.overall_rating} ${s.position})` : ''}` +
      `${x.rounds !== null ? ` rounds ${x.rounds}` : ''}`)
    if (x.message) console.log(`      "${x.message}"`)
  }
})()
