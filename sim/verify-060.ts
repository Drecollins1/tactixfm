import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const WAT = (s: string | number) =>
  new Date(typeof s === 'number' ? s : s).toISOString().replace('T', ' ').slice(0, 16)

let bad = 0
const say = (w: string, ok: boolean, d = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

async function main() {
  const { data: s } = await db.from('seasons').select('id').eq('is_active', true).maybeSingle()
  const { data: first } = await db.from('matches').select('match_date')
    .eq('season_id', s!.id).not('league_id', 'is', null)
    .order('match_date').limit(1).maybeSingle()
  console.log('first competitive fixture:', WAT(first!.match_date as string), 'UTC')
  console.log('now                      :', WAT(Date.now()), 'UTC')

  console.log('\n=== THE SIX FRIENDLIES, BEFORE AND AFTER 060 ===')
  const { data: fs } = await db.from('friendlies').select('id, status, kickoff_at, match_id')
  for (const f of fs ?? []) console.log(`  ${String(f.status).padEnd(10)} ${WAT(f.kickoff_at as string)}  match ${f.match_id ? 'yes' : 'no'}`)
  say('still six, none pending or accepted', (fs ?? []).length === 6 &&
    !(fs ?? []).some((f) => f.status === 'pending' || f.status === 'accepted'))

  const { count: played } = await db.from('matches')
    .select('id', { count: 'exact', head: true }).eq('is_friendly', true).eq('status', 'completed')
  say('both played friendlies still have their match rows', (played ?? 0) === 2, `${played}`)

  console.log('\n=== THE TRIGGERS ACTUALLY REFUSE ===')
  // a real insert, rolled back by the trigger itself: if it is refused,
  // nothing was written, and that IS the proof
  const { data: clubs } = await db.from('clubs').select('id, name').not('claimed_by', 'is', null).limit(2)
  const inGap = new Date(new Date(first!.match_date as string).getTime() - 60 * 60 * 1000).toISOString()
  const { error: e1 } = await db.from('friendlies').insert({
    from_club_id: clubs![0].id, to_club_id: clubs![1].id, kickoff_at: inGap,
  })
  say('a challenge inside the closed gap is refused', Boolean(e1),
    e1 ? e1.message.slice(0, 70) : 'IT WAS ACCEPTED')

  const { error: e2 } = await db.from('matches').insert({
    season_id: null, league_id: null, round: null,
    home_club_id: clubs![0].id, away_club_id: clubs![1].id,
    match_date: inGap, status: 'scheduled', is_friendly: true,
    stats_applied: false, fatigue_applied: true,
  })
  say('the match an acceptance would create is refused', Boolean(e2),
    e2 ? e2.message.slice(0, 70) : 'IT WAS ACCEPTED')

  console.log('\n=== AND NOTHING WAS LEFT BEHIND ===')
  const { count: after } = await db.from('friendlies').select('id', { count: 'exact', head: true })
  const { count: mAfter } = await db.from('matches').select('id', { count: 'exact', head: true }).eq('is_friendly', true)
  say('still six friendlies', (after ?? 0) === 6, String(after))
  say('still two friendly matches', (mAfter ?? 0) === 2, String(mAfter))

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
