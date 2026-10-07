/**
 * Tactix FM — build one more league, on purpose
 *
 *   npx tsx scripts/new-league.ts            what it would do, and nothing else
 *   npx tsx scripts/new-league.ts --go       actually build it
 *
 * WHY THIS EXISTS (chat 43)
 *
 * New managers can only claim clubs in the BOTTOM tier -- claimClub's
 * TARGET_TIER is 'Bronze' -- and when the last free Bronze club goes,
 * findClubFor builds a whole new league inside that manager's signup request:
 * twenty clubs, a thousand-odd players, a thirty-eight round fixture list.
 *
 * That path has almost certainly never run against the live database. Every
 * league in it is called "League 1", so they were made at setup. If it is
 * broken, the person who finds out is a brand new manager who cannot get a
 * club, during a signup rush, and he does not come back.
 *
 * So it gets run once, deliberately, by somebody watching -- which both proves
 * the path and leaves room for the next twenty managers.
 *
 * WHAT IT TOUCHES
 *
 * The live database, with the service key out of .env.local. It only ever
 * adds: a league, its clubs, their players, and the fixtures still to come in
 * the season being played. It deletes nothing and changes nothing that exists.
 *
 * A league created mid-season gets only the rounds that have not started yet,
 * which is leagueCreator's own rule and the right one -- the scheduler plays
 * overdue matches at once, so a full list would have the new clubs playing
 * round after round back to back. Its first season is a short one. That
 * matters not at all while nobody is in it.
 */

import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { createLeagueInstance, CLUBS_PER_INSTANCE } from '../lib/leagueCreator'

const TIER = 'Bronze'

function env(): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const at = line.indexOf('=')
    if (at < 1 || line.trim().startsWith('#')) continue
    const key = line.slice(0, at).trim()
    if (!out.has(key)) out.set(key, line.slice(at + 1).trim().replace(/^["']|["']$/g, ''))
  }
  return out
}

async function main() {
  const go = process.argv.includes('--go')
  const v = env()
  const db = createClient(
    v.get('NEXT_PUBLIC_SUPABASE_URL') as string,
    v.get('SUPABASE_SECRET_KEY') as string,
  )

  // ---- where things stand ------------------------------------------------
  const { data: leagues } = await db.from('leagues').select('id, name, tier')
  const bronze = (leagues ?? []).filter((l) => l.tier === TIER)
  const { data: memberships } = await db
    .from('league_clubs')
    .select('club_id, league_id')
    .in('league_id', bronze.map((l) => l.id))
  const ids = (memberships ?? []).map((m) => m.club_id as string)
  const { data: free } = ids.length
    ? await db.from('clubs').select('id').in('id', ids).is('claimed_by', null).is('manager_id', null)
    : { data: [] }

  const { data: season } = await db
    .from('seasons')
    .select('id, season_number, start_date, end_date')
    .eq('is_active', true)
    .maybeSingle()

  console.log('BEFORE')
  console.log(`  leagues            ${(leagues ?? []).length}  (${bronze.length} in ${TIER})`)
  console.log(`  free ${TIER} clubs    ${(free ?? []).length}  -- all a new manager can be given`)
  console.log(
    `  season in play     ${season ? `#${season.season_number}, ends ${String(season.end_date).slice(0, 10)}` : 'none'}`,
  )

  if (!go) {
    console.log('\nWOULD BUILD')
    console.log(`  one ${TIER} league of ${CLUBS_PER_INSTANCE} clubs, with squads and fixtures`)
    console.log(`  free ${TIER} clubs would go from ${(free ?? []).length} to ${(free ?? []).length + CLUBS_PER_INSTANCE}`)
    console.log('\nNothing was written. Run again with --go to build it.')
    return
  }

  console.log(`\nbuilding one ${TIER} league...`)
  const started = Date.now()
  const result = await createLeagueInstance(db, TIER as never)
  const took = ((Date.now() - started) / 1000).toFixed(1)

  // ---- did it actually come out whole? -----------------------------------
  const { data: made } = await db
    .from('leagues')
    .select('id, name, tier')
    .eq('id', result.leagueId)
    .maybeSingle()
  const { count: clubCount } = await db
    .from('league_clubs')
    .select('*', { count: 'exact', head: true })
    .eq('league_id', result.leagueId)
  const { count: fixtureCount } = await db
    .from('matches')
    .select('*', { count: 'exact', head: true })
    .eq('league_id', result.leagueId)
  const { data: newClubs } = await db
    .from('league_clubs')
    .select('club_id')
    .eq('league_id', result.leagueId)
  const newIds = (newClubs ?? []).map((c) => c.club_id as string)
  const { count: playerCount } = newIds.length
    ? await db.from('players').select('*', { count: 'exact', head: true }).in('club_id', newIds)
    : { count: 0 }
  const { count: takenCount } = newIds.length
    ? await db
        .from('clubs')
        .select('*', { count: 'exact', head: true })
        .in('id', newIds)
        .not('claimed_by', 'is', null)
    : { count: 0 }
  const { data: keeperless } = newIds.length
    ? await db.from('players').select('club_id, position').in('club_id', newIds).eq('position', 'GK')
    : { data: [] }
  const withKeepers = new Set((keeperless ?? []).map((p) => p.club_id as string))

  console.log(`\nAFTER  (${took}s)`)
  console.log(`  league             ${made?.name ?? '??'}  ${made?.tier ?? ''}`)
  console.log(`  clubs              ${clubCount}   ${clubCount === CLUBS_PER_INSTANCE ? 'ok' : 'WRONG'}`)
  console.log(`  players            ${playerCount}`)
  console.log(`  fixtures           ${fixtureCount}   (only the rounds still to come)`)
  console.log(`  clubs with a keeper ${withKeepers.size} of ${newIds.length}   ${withKeepers.size === newIds.length ? 'ok' : 'WRONG'}`)
  console.log(`  already claimed    ${takenCount}   ${takenCount === 0 ? 'ok -- all free' : 'WRONG'}`)

  const bad =
    clubCount !== CLUBS_PER_INSTANCE ||
    withKeepers.size !== newIds.length ||
    (takenCount ?? 0) > 0 ||
    (playerCount ?? 0) < newIds.length * 11

  console.log(
    bad
      ? '\nSomething came out wrong. Do not invite anyone until it is understood.'
      : '\nThe league is whole, and the path a new signup takes is proven.',
  )
}

main().catch((err) => {
  console.error('\nFAILED:', err instanceof Error ? err.message : err)
  console.error('\nThis is the error a new manager would have hit on signup.')
  process.exit(1)
})
