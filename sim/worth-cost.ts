/** READ ONLY. What does pricing a whole league actually cost? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: me } = await db.from('clubs').select('id').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: mem } = await db.from('league_clubs').select('league_id').eq('club_id', me!.id).maybeSingle()
  const { data: peers } = await db.from('league_clubs').select('club_id').eq('league_id', mem!.league_id)
  const ids = (peers ?? []).map((p) => p.club_id as string).filter((id) => id !== me!.id)
  console.log(`clubs in the league besides mine: ${ids.length}`)

  let t0 = Date.now()
  const worths = await Promise.all(ids.map((id) => db.rpc('squad_worth', { p_club: id })))
  const rows = worths.flatMap((w) => (w.data ?? []) as { id: string; price: number }[])
  console.log(`19 parallel squad_worth calls: ${Date.now() - t0} ms, ${rows.length} prices`)

  t0 = Date.now()
  const { data: men } = await db.from('players')
    .select('id, name, position, overall_rating, age, profile, squad_role, injured_for, club_id')
    .in('club_id', ids)
  console.log(`one players query: ${Date.now() - t0} ms, ${(men ?? []).length} players`)

  t0 = Date.now()
  const { data: bids } = await db.from('offers')
    .select('player_id, fee, counter_fee, status, expires_at')
    .eq('from_club_id', me!.id).in('status', ['pending', 'countered']).gt('expires_at', new Date().toISOString())
  console.log(`my live bids query: ${Date.now() - t0} ms, ${(bids ?? []).length} live bids`)
})()
