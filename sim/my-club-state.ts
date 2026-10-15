/** READ-ONLY. Is anything blocking squad changes for the managed clubs? */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)
async function main() {
  const { data: clubs, error } = await supabaseAdmin
    .from('clubs').select('id, name, claimed_by').not('claimed_by', 'is', null)
  if (error) throw new Error(error.message)
  const ids = (clubs ?? []).map((c) => String(c.id))
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))

  // exactly what matchInPlay looks for
  const { data: ms, error: e2 } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, started_at, full_time_at, home_club_id, away_club_id')
    .in('status', ['live', 'scheduled'])
    .or(ids.map((i) => `home_club_id.eq.${i}`).join(',') + ',' + ids.map((i) => `away_club_id.eq.${i}`).join(','))
  if (e2) throw new Error(e2.message)

  const now = Date.now()
  console.log('matches that could block a squad change:\n')
  for (const m of ms ?? []) {
    const started = m.started_at ? new Date(m.started_at as string).getTime() : null
    const ft = m.full_time_at ? new Date(m.full_time_at as string).getTime() : null
    const mine = [m.home_club_id, m.away_club_id].filter((c) => nm.has(String(c))).map((c) => nm.get(String(c)))
    console.log(`  ${m.status.toUpperCase().padEnd(9)} r${m.round}  ${mine.join(' & ')}`)
    console.log(`     kickoff ${wat(m.match_date as string)}, started ${m.started_at ? wat(m.started_at as string) : 'no'}` +
      `, full time ${m.full_time_at ? wat(m.full_time_at as string) : 'not set'}`)
    if (m.status === 'live' && ft && ft < now) {
      console.log(`     *** STUCK: full time was ${Math.round((now - ft) / 60000)} min ago and it is still 'live' ***`)
    }
    if (m.status === 'live' && started) {
      console.log(`     running ${Math.round((now - started) / 1000)}s (a match is about 400s)`)
    }
  }
  if (!(ms ?? []).length) console.log('  none')
}
main()
