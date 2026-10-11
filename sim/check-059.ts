import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

/** Every column 059 names must exist, or the function will not compile. */
async function main() {
  for (const [t, want] of [
    ['match_archive', ['season_id','season_number','league_id','league_name','home_club_id','away_club_id','played_at']],
    ['league_clubs',  ['club_id','league_id']],
    ['leagues',       ['id','name']],
    ['seasons',       ['id','season_number','is_active']],
  ] as [string, string[]][]) {
    const { data, error } = await db.from(t).select('*').limit(1)
    if (error) { console.log(`  ${t}: ERROR ${error.message}`); continue }
    const have = Object.keys(data?.[0] ?? {})
    const missing = want.filter((c) => !have.includes(c))
    console.log(`  ${t.padEnd(14)} ${missing.length === 0 ? 'ok' : 'MISSING ' + missing.join(', ')}`)
  }

  console.log('\n=== WHAT 059 WILL RETURN, worked out by hand first ===')
  const { data: club } = await db.from('clubs').select('id, name').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: live } = await db.from('seasons').select('id, season_number').eq('is_active', true).maybeSingle()
  const { data: lc } = await db.from('league_clubs').select('league_id').eq('club_id', club!.id).maybeSingle()
  const { data: l } = await db.from('leagues').select('name').eq('id', lc!.league_id).maybeSingle()
  const { data: arch } = await db.from('match_archive')
    .select('season_number, league_name')
    .or(`home_club_id.eq.${club!.id},away_club_id.eq.${club!.id}`)
  const pastSeasons = new Map<number, string>()
  for (const a of arch ?? []) pastSeasons.set(Number(a.season_number), String(a.league_name))
  console.log(`  current : season ${live!.season_number}  ${l!.name}   is_current true`)
  for (const [num, name] of [...pastSeasons].sort((a, b) => b[0] - a[0])) {
    console.log(`  past    : season ${num}  ${name}   is_current false`)
  }
  console.log('\n  before 059, the same call returns a row of nulls flagged is_current,')
  console.log('  and nothing at all for season 9.')
}
main()
