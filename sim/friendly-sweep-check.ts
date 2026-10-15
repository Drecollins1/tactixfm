/** READ-ONLY. Does the cron's gate match the API's, and what would it move? */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
import { friendlyWindow, latestFriendlyKickoff } from '../lib/seasonGate'

const when = (ms: number) =>
  ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(ms + 3600000).getUTCDay()] + ' ' +
  new Date(ms + 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' WAT'

async function main() {
  const { data: season, error } = await supabaseAdmin
    .from('seasons').select('id, end_date').eq('is_active', true).maybeSingle()
  if (error) throw new Error(error.message)
  if (!season?.end_date) throw new Error('no active season')

  // what the CRON will now pass
  const cronGate = latestFriendlyKickoff(season.end_date as string)

  // what /api/friendlies passes: friendlyWindow().closesAt
  const { data: last } = await supabaseAdmin
    .from('matches').select('match_date').eq('season_id', season.id)
    .not('league_id', 'is', null).order('match_date', { ascending: false })
    .limit(1).maybeSingle()
  const apiGate = friendlyWindow({
    endDate: season.end_date as string,
    lastKickoff: last?.match_date ? new Date(last.match_date as string).getTime() : null,
    now: Date.now(),
  }).closesAt

  console.log(`cron p_gate  ${when(cronGate)}`)
  console.log(`api  p_gate  ${when(apiGate)}`)
  console.log(cronGate === apiGate ? 'SAME -- no drift between the two callers' : 'DIFFERENT -- they would disagree')

  const now = Date.now()
  const { data: fs, error: e2 } = await supabaseAdmin
    .from('friendlies').select('id, status, kickoff_at').eq('status', 'pending')
  if (e2) throw new Error(e2.message)

  // the same test expire_friendlies applies, asked rather than performed
  const doomed = (fs ?? []).filter((f) => {
    const k = new Date(f.kickoff_at as string).getTime()
    return k < now || k >= cronGate
  })
  console.log(`\npending friendlies: ${(fs ?? []).length}`)
  for (const f of fs ?? []) {
    const k = new Date(f.kickoff_at as string).getTime()
    const why = k < now ? 'kick-off has gone' : k >= cronGate ? 'stranded past the gate' : 'still to come'
    console.log(`  kickoff ${when(k)}  -> ${why}`)
  }
  console.log(`\nthe cron would expire ${doomed.length} of them on its next tick`)
}
main()
