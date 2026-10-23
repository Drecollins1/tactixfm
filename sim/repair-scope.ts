/** READ ONLY. What the history repair has to cope with, and how long there is. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  // ---- when is the next rollover? -------------------------------------
  const { data: season } = await db.from('seasons')
    .select('id, season_number, is_active, starts_at, ends_at, aged_at')
    .eq('is_active', true).maybeSingle()
  console.log('season', season?.season_number, '| ends_at', season?.ends_at ?? 'not set', '| aged_at', season?.aged_at ?? 'not yet')

  const { count: left } = await db.from('matches')
    .select('id', { count: 'exact', head: true }).neq('status', 'completed')
  const { count: total } = await db.from('matches').select('id', { count: 'exact', head: true })
  console.log(`matches: ${total} total, ${left} still to play`)
  const { data: last } = await db.from('matches')
    .select('match_date').neq('status','completed').order('match_date',{ascending:false}).limit(1)
  console.log('last scheduled kickoff:', last?.[0]?.match_date ?? 'none')

  // ---- who is at risk when the rollover drops clubs --------------------
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const human = new Set((clubs ?? []).filter(c => c.claimed_by).map(c => c.id as string))
  const { data: tr } = await db.from('transfers').select('from_club_id, to_club_id, swap_with, player_id')
  const named = new Set<string>()
  for (const t of tr ?? []) { for (const c of [t.from_club_id, t.to_club_id]) if (c) named.add(c as string) }
  const computerNamed = [...named].filter(id => !human.has(id))
  console.log('')
  console.log(`clubs named in transfers: ${named.size} | of those computer-run (deletable at a rollover): ${computerNamed.length}`)

  // ---- can a club name change under us? --------------------------------
  // (if it can, matching a reunion by stored NAME alone would miss it)
  console.log('')
  console.log('rows that would need a name kept:')
  console.log(`   from_club_id set: ${(tr ?? []).filter(t => t.from_club_id).length}`)
  console.log(`   to_club_id set  : ${(tr ?? []).filter(t => t.to_club_id).length}`)
  console.log(`   swap_with set   : ${(tr ?? []).filter(t => t.swap_with).length}`)

  // ---- is match_archive a second source for a dead club's name? --------
  const { count: arch } = await db.from('match_archive').select('id', { count: 'exact', head: true })
  const { data: archRows } = await db.from('match_archive')
    .select('home_club_id, home_name, away_club_id, away_name').limit(2000)
  const archNames = new Map<string, string>()
  for (const a of archRows ?? []) {
    if (a.home_club_id && a.home_name) archNames.set(a.home_club_id as string, a.home_name as string)
    if (a.away_club_id && a.away_name) archNames.set(a.away_club_id as string, a.away_name as string)
  }
  const recoverable = [...named].filter(id => archNames.has(id))
  console.log('')
  console.log(`match_archive rows: ${arch} | distinct club ids with a NAME kept there: ${archNames.size}`)
  console.log(`   of the ${named.size} clubs named in transfers, ${recoverable.length} also appear in match_archive`)
  console.log('   -- that is a second source for a dead club name, but only for clubs that played a match')
})()
