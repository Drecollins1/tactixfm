import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  console.log('=== THE ONE PLAYER STILL INJURED ===')
  const { data: hurt } = await db.from('players')
    .select('name, club_id, market_tier, injured_for, freshness').gt('injured_for', 0)
  for (const p of hurt ?? []) {
    console.log(`  ${p.name}  injured_for ${p.injured_for}  club ${p.club_id ?? 'none'}  ` +
      `market_tier ${p.market_tier ?? 'none'}  freshness ${p.freshness}`)
  }
  console.log('  (apply_ageing clears injuries only where club_id or market_tier is set)')

  console.log('\n=== THE LEAGUE LADDER, BEFORE AND AFTER ===')
  const { data: leagues } = await db.from('leagues').select('id, name, tier').order('name')
  for (const l of leagues ?? []) {
    const { count: clubs } = await db.from('league_clubs')
      .select('id', { count: 'exact', head: true }).eq('league_id', l.id)
    const { data: human } = await db.from('league_clubs')
      .select('club_id, clubs!inner(name, claimed_by)').eq('league_id', l.id)
    const named = (human ?? []).filter((r) => (r as never as { clubs: { claimed_by: string | null } }).clubs.claimed_by)
    console.log(`  ${String(l.name).padEnd(18)} ${String(l.tier).padEnd(8)} clubs ${clubs}  managed ${named.length}`)
    for (const r of named) {
      console.log(`      ${(r as never as { clubs: { name: string } }).clubs.name}`)
    }
  }

  const { count: clubsTotal } = await db.from('clubs').select('id', { count: 'exact', head: true })
  const { count: managed } = await db.from('clubs')
    .select('id', { count: 'exact', head: true }).not('claimed_by', 'is', null)
  const { count: placed } = await db.from('league_clubs').select('id', { count: 'exact', head: true })
  console.log(`\n  clubs ${clubsTotal}, of which managed ${managed}; placed in a league ${placed}`)

  console.log('\n=== WHAT THE ROLLOVER LOGGED ===')
  const { data: log } = await db.from('rollover_log')
    .select('created_at, summary').order('created_at', { ascending: false }).limit(1)
  const s = (log?.[0]?.summary ?? {}) as Record<string, unknown>
  for (const k of Object.keys(s)) {
    const v = s[k]
    console.log(`  ${k}: ${typeof v === 'object' ? JSON.stringify(v).slice(0, 220) : v}`)
  }
}
main()
