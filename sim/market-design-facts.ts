/** READ ONLY. The exact facts the Market designs will be drawn from. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: club } = await db.from('clubs')
    .select('id, name, league_tier, claimed_by').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: mgr } = await db.from('managers')
    .select('id, coins').eq('id', club!.claimed_by as string).maybeSingle()
  console.log('club', club!.name, club!.league_tier, '| coins', mgr?.coins)

  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))

  const { data: pool } = await db.rpc('market_pool', { p_tier: club!.league_tier })
  const { data: squad } = await db.from('players')
    .select('id, name, age, position, overall_rating, potential_rating, squad_role, profile, is_star, apps, goals, assists, freshness, injured_for')
    .eq('club_id', club!.id).order('overall_rating', { ascending: false })
  const { data: vals } = await db.rpc('squad_values', { p_club: club!.id })
  const value = new Map(((vals ?? []) as { id: string; value: number }[]).map((v) => [v.id, v.value]))

  const ids = [...((pool ?? []) as { id: string }[]).map((p) => p.id), ...(squad ?? []).map((p) => p.id as string)]
  const { data: mv } = await db.from('transfers')
    .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at, swap_with')
    .in('player_id', ids).order('created_at', { ascending: true })
  const hist = new Map<string, string[]>()
  for (const m of mv ?? []) {
    const line = `${(m.created_at as string).slice(0, 10)} ${m.transfer_type} ` +
      `${cn.get(m.from_club_id as string) ?? 'pool'} -> ${cn.get(m.to_club_id as string) ?? 'pool'} ` +
      `${Number(m.price).toLocaleString('en-GB')}${m.swap_with ? ' [swap_with set]' : ''}`
    hist.set(m.player_id as string, [...(hist.get(m.player_id as string) ?? []), line])
  }

  console.log('\nPOOL (Elite), top 12, with history:')
  for (const p of ((pool ?? []) as any[]).slice(0, 12)) {
    console.log(`  ${p.position.padEnd(3)} ${p.name.padEnd(14)} ${p.overall_rating}/${p.potential_rating} ` +
      `age ${p.age}  ${String(p.price).padStart(7)}`)
    for (const h of hist.get(p.id) ?? []) console.log('        ' + h)
  }
  console.log('\nSQUAD top 10, with history and sell value:')
  for (const p of (squad ?? []).slice(0, 10)) {
    console.log(`  ${String(p.position).padEnd(3)} ${String(p.name).padEnd(14)} ${p.overall_rating} ` +
      `${String(p.profile ?? '').padEnd(22)} ${String(p.squad_role).padEnd(11)} age ${p.age} ` +
      `apps ${p.apps} goals ${p.goals} assists ${p.assists} legs ${p.freshness} ` +
      `sell ${Number(value.get(p.id as string) ?? 0).toLocaleString('en-GB')}`)
    for (const h of hist.get(p.id as string) ?? []) console.log('        ' + h)
  }
})()
