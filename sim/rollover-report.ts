import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const AT = '2026-10-11T21:00:00+00:00'   // the gate

async function n(q: PromiseLike<{ count: number | null }>) { return (await q).count ?? 0 }

async function main() {
  console.log('=== POPULATION: why 2181 became 2252 ===')
  const players = await n(db.from('players').select('id', { count: 'exact', head: true }))
  const born = await n(db.from('players').select('id', { count: 'exact', head: true }).gte('created_at', AT))
  const retired = await n(db.from('players').select('id', { count: 'exact', head: true }).not('retired_at', 'is', null))
  const retiredNow = await n(db.from('players').select('id', { count: 'exact', head: true }).gte('retired_at', AT))
  console.log(`  players now            ${players}   (baseline 2181, so +${players - 2181})`)
  console.log(`  created at rollover    ${born}   <- youth intake`)
  console.log(`  retired, ever          ${retired}   of which at this rollover ${retiredNow}`)

  console.log('\n=== FRESHNESS ===')
  const below = await n(db.from('players').select('id', { count: 'exact', head: true }).lt('freshness', 100))
  const atFull = await n(db.from('players').select('id', { count: 'exact', head: true }).eq('freshness', 100))
  console.log(`  below 100   950 before  ->  ${below} now`)
  console.log(`  at 100      ${2181 - 950} before  ->  ${atFull} now`)

  console.log('\n=== INJURIES ===')
  const hurt = await n(db.from('players').select('id', { count: 'exact', head: true }).gt('injured_for', 0))
  const { data: who } = await db.from('players').select('name, injured_for, club_id, market_tier').gt('injured_for', 0)
  console.log(`  injured     16 before  ->  ${hurt} now`)
  for (const p of who ?? []) console.log(`    ${p.name}  injured_for ${p.injured_for}  club ${p.club_id ?? 'none'}  tier ${p.market_tier ?? 'none'}`)

  console.log('\n=== ROLLOVER LOG ===')
  const logs = await n(db.from('rollover_log').select('id', { count: 'exact', head: true }))
  const { data: cols } = await db.from('rollover_log').select('*').limit(1)
  console.log(`  rows: ${logs}   columns: ${Object.keys(cols?.[0] ?? {}).join(', ') || '(none readable)'}`)

  console.log('\n=== STANDINGS AND THE PICKER ===')
  const { data: ls } = await db.from('leagues').select('id, name').order('name')
  for (const l of ls ?? []) {
    const { data: top } = await db.from('league_clubs')
      .select('played, won, drawn, lost, points, goals_for, goals_against')
      .eq('league_id', l.id)
    const t = top ?? []
    const sum = (k: string) => t.reduce((s, r) => s + Number((r as Record<string, unknown>)[k] ?? 0), 0)
    console.log(`  ${String(l.name).padEnd(18)} rows ${t.length}  played ${sum('played')}  points ${sum('points')}  GF ${sum('goals_for')}`)
  }
  const { data: seasonsForClub } = await db.rpc('seasons_for_club', {
    p_club: (await db.from('clubs').select('id').eq('name', 'Da Newbreed FC').maybeSingle()).data?.id,
  })
  console.log(`  seasons_for_club(Da Newbreed FC): ${JSON.stringify(seasonsForClub)}`)
}
main()
