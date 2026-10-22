/** READ ONLY. Re-check every number printed on the Market designs. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const n = (x: number) => Number(x).toLocaleString('en-GB')
;(async () => {
  const { data: club } = await db.from('clubs')
    .select('id, name, league_tier, claimed_by').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: mgr } = await db.from('managers').select('coins').eq('id', club!.claimed_by as string).maybeSingle()
  const coins = Number(mgr!.coins)
  const { count: squad } = await db.from('players')
    .select('id', { count: 'exact', head: true }).eq('club_id', club!.id)
  console.log(`coins ${n(coins)} | squad ${squad} | tier ${club!.league_tier}`)

  const { data: pool } = await db.rpc('market_pool', { p_tier: club!.league_tier })
  console.log('\nthe six shown on the Buy board:')
  for (const name of ['L. Afolabi', 'S. Babatunde', 'O. Mensah', 'W. Diallo', 'B. Owusu', 'Y. Dembele']) {
    const p = ((pool ?? []) as any[]).find((x) => x.name === name)
    if (!p) { console.log(`  ${name}: GONE from the pool`); continue }
    const short = p.price - coins
    console.log(`  ${name.padEnd(14)} ${p.position.padEnd(3)} ${p.overall_rating}/${p.potential_rating} ` +
      `price ${n(p.price).padStart(8)}  ${p.price === 0 ? 'free' : short > 0 ? `${n(short)} short` : 'affordable'}`)
  }

  const { data: vals } = await db.rpc('squad_values', { p_club: club!.id })
  console.log('\nthe six on the Sell board:')
  for (const name of ['S. Adjei', 'A. Babatunde', 'F. Okafor', 'K. Okonkwo', 'T. Diallo', 'Y. Dlamini']) {
    const p = ((vals ?? []) as any[]).find((x) => x.name === name)
    console.log(`  ${name.padEnd(14)} ${p ? `${p.position} ${p.overall_rating} ${p.squad_role} value ${n(p.value)}` : 'GONE'}`)
  }

  console.log('\nthe offers on the Offers board:')
  const { data: o } = await db.from('offers')
    .select('id, player_id, swap_player_id, from_club_id, to_club_id, fee, counter_fee, status, expires_at, created_at')
    .or(`from_club_id.eq.${club!.id},to_club_id.eq.${club!.id}`)
    .order('created_at', { ascending: false }).limit(8)
  const ids = [...new Set((o ?? []).flatMap((x) => [x.player_id, x.swap_player_id]).filter(Boolean) as string[])]
  const { data: pl } = await db.from('players').select('id, name, position, overall_rating, profile').in('id', ids)
  const pm = new Map((pl ?? []).map((p) => [p.id as string, p]))
  const { data: cl } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((cl ?? []).map((c) => [c.id as string, c.name as string]))
  for (const x of (o ?? []).slice(0, 6)) {
    const p = pm.get(x.player_id as string)
    const agreed = Number(x.counter_fee ?? x.fee)
    console.log(`  ${String(x.status).padEnd(9)} ${x.from_club_id === club!.id ? 'we bid' : 'they bid'} ` +
      `${(p?.name ?? '?').padEnd(14)} ${p?.overall_rating} ${p?.position}  fee ${n(Number(x.fee))}` +
      `${x.counter_fee !== null ? ` counter ${n(Number(x.counter_fee))}` : ''}` +
      `  short ${agreed > coins ? n(agreed - coins) : '-'}  ${cn.get((x.from_club_id === club!.id ? x.to_club_id : x.from_club_id) as string)}`)
  }
  console.log(`\n348,500 - ${n(coins)} = ${n(348500 - coins)}`)
  console.log(`346,500 - ${n(coins)} = ${n(346500 - coins)}`)
})()
