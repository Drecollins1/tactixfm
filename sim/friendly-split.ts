/** READ ONLY. Do the 40 fixtures separate 38 league matches from 2 friendlies? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: me } = await db.from('clubs').select('id, name').eq('name','Da Newbreed FC').maybeSingle()
  const { data: ms } = await db.from('matches')
    .select('id, round, match_date, status, league_id, is_friendly, home_club_id, away_club_id')
    .or(`home_club_id.eq.${me!.id},away_club_id.eq.${me!.id}`).order('match_date')
  const all = ms ?? []
  const friendlies = all.filter(m => m.is_friendly)
  const league = all.filter(m => !m.is_friendly)
  console.log(`total returned by /api/fixtures: ${all.length}`)
  console.log(`  league matches : ${league.length}`)
  console.log(`  friendlies     : ${friendlies.length}`)
  console.log(`\nfriendlies carry:`)
  for (const f of friendlies) {
    console.log(`   ${String(f.match_date).slice(0,16)}  round=${f.round}  league_id=${f.league_id}  is_friendly=${f.is_friendly}  status=${f.status}`)
  }
  console.log(`\nleague matches all carry a round? ${league.every(m => m.round !== null)}`)
  console.log(`league rounds run ${Math.min(...league.map(m=>Number(m.round)))}..${Math.max(...league.map(m=>Number(m.round)))}`)
})().catch(e => { console.error(e); process.exit(1) })
