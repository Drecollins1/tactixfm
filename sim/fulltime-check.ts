/** READ-ONLY. Do any matches have a nonsense full-time stamp? */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)
async function main() {
  const { data, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, started_at, full_time_at, home_club_id, away_club_id')
    .gte('match_date', new Date(Date.now() - 24 * 3600000).toISOString())
    .not('full_time_at', 'is', null)
  if (error) throw new Error(error.message)
  let odd = 0
  for (const m of data ?? []) {
    const start = new Date((m.started_at ?? m.match_date) as string).getTime()
    const ft = new Date(m.full_time_at as string).getTime()
    const mins = (ft - start) / 60000
    if (mins > 30 || mins < 3) {
      odd++
      console.log(`${m.status.toUpperCase()}  r${m.round}  kickoff ${wat(m.match_date as string)}` +
        `  full time ${wat(m.full_time_at as string)}   = ${(mins / 60).toFixed(1)} HOURS after kickoff`)
    }
  }
  console.log(`\n${(data ?? []).length} matches checked in the last 24h`)
  console.log(`${odd} with a full-time stamp outside the normal 3-30 minutes`)
  const { data: liveNow } = await supabaseAdmin
    .from('matches').select('id, round, full_time_at, started_at').eq('status', 'live')
  console.log(`\nstill 'live' right now: ${(liveNow ?? []).length}`)
  for (const m of liveNow ?? []) {
    const ft = m.full_time_at ? new Date(m.full_time_at as string).getTime() : 0
    console.log(`  r${m.round}  full time ${m.full_time_at ? wat(m.full_time_at as string) : 'not set'}` +
      `${ft > Date.now() + 3600000 ? '   <-- in the future by more than an hour' : ''}`)
  }
}
main()
