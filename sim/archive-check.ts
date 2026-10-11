import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function n(q: PromiseLike<{ count: number | null }>) { return (await q).count ?? 0 }
let bad = 0
const say = (w: string, ok: boolean, d = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

async function main() {
  console.log('=== SEASON 8 ARCHIVE ===')
  const rows = await n(db.from('match_archive').select('id', { count: 'exact', head: true }))
  const withSeason = await n(db.from('match_archive').select('id', { count: 'exact', head: true }).not('season_id', 'is', null))
  const withLeague = await n(db.from('match_archive').select('id', { count: 'exact', head: true }).not('league_id', 'is', null))
  const s8 = await n(db.from('match_archive').select('id', { count: 'exact', head: true }).eq('season_number', 8))
  console.log(`  rows ${rows}   with a season ${withSeason}   with a league ${withLeague}   season 8 ${s8}`)
  say('every archived match is a competitive one', rows === withSeason && rows === withLeague)
  say('all 1,380 season-8 fixtures are there', s8 === 1380, String(s8))

  const { data: one } = await db.from('match_archive').select('*').limit(1)
  const r = (one?.[0] ?? {}) as Record<string, unknown>
  console.log(`  a row: ${r.season_number} ${r.league_name}: ${r.home_name} ${r.home_score}-${r.away_score} ${r.away_name}`)
  const noScore = await n(db.from('match_archive').select('id', { count: 'exact', head: true }).is('home_score', null))
  say('every archived match has a score', noScore === 0, `${noScore} without`)

  console.log('\n=== SEASON 9 FIXTURES AND STANDINGS ===')
  const { data: live } = await db.from('seasons').select('id, season_number').eq('is_active', true).maybeSingle()
  const fx = await n(db.from('matches').select('id', { count: 'exact', head: true }).eq('season_id', live!.id))
  const sched = await n(db.from('matches').select('id', { count: 'exact', head: true }).eq('season_id', live!.id).eq('status', 'scheduled'))
  const played = await n(db.from('matches').select('id', { count: 'exact', head: true }).eq('season_id', live!.id).neq('status', 'scheduled'))
  console.log(`  fixtures ${fx}   scheduled ${sched}   already played ${played}`)
  say('1,520 fixtures, none played yet', fx === 1520 && sched === 1520 && played === 0)

  const { data: lcs } = await db.from('league_clubs').select('league_id, played, won, drawn, lost, points, goals_for, goals_against')
  const dirty = (lcs ?? []).filter((r) => ['played','won','drawn','lost','points','goals_for','goals_against']
    .some((k) => Number((r as Record<string, unknown>)[k] ?? 0) !== 0))
  say('every standings row is reset to zero', dirty.length === 0, `${dirty.length} not zero`)
  say('80 clubs placed', (lcs ?? []).length === 80, String((lcs ?? []).length))

  // each club appears exactly once
  const { data: all } = await db.from('league_clubs').select('club_id')
  const seen = new Set((all ?? []).map((r) => r.club_id as string))
  say('no club is in two leagues', seen.size === (all ?? []).length, `${seen.size} of ${(all ?? []).length}`)

  // every fixture is between two clubs of the same league
  const { data: ms } = await db.from('matches')
    .select('league_id, home_club_id, away_club_id').eq('season_id', live!.id).limit(1000)
  const league = new Map((all ?? []).map(() => ['', '']))
  void league
  const { data: placed } = await db.from('league_clubs').select('club_id, league_id')
  const where = new Map((placed ?? []).map((r) => [r.club_id as string, r.league_id as string]))
  const wrong = (ms ?? []).filter((m) =>
    where.get(m.home_club_id as string) !== m.league_id ||
    where.get(m.away_club_id as string) !== m.league_id)
  say('every fixture is between two clubs of that league', wrong.length === 0,
    `${wrong.length} of ${(ms ?? []).length} sampled`)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
