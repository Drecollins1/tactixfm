/** READ-ONLY. Matches that started late, i.e. failed a tick or more first. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)
async function main() {
  const since = new Date(Date.now() - 10 * 3600000).toISOString()
  const { data, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, started_at, full_time_at, home_club_id, away_club_id, home_score, away_score')
    .gte('match_date', since)
    .not('started_at', 'is', null)
    .order('match_date', { ascending: true })
  if (error) throw new Error(error.message)
  const ids = [...new Set((data ?? []).flatMap((m) => [m.home_club_id, m.away_club_id]))] as string[]
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name, claimed_by').in('id', ids)
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Map((clubs ?? []).map((c) => [String(c.id), Boolean(c.claimed_by)]))

  const rows = (data ?? []).map((m) => {
    const delay = (new Date(m.started_at as string).getTime() - new Date(m.match_date as string).getTime()) / 1000
    return { m, delay }
  })
  rows.sort((a, b) => b.delay - a.delay)
  console.log('matches in the last 10 hours, worst start delay first:\n')
  console.log('  delay   round  kickoff            match')
  for (const { m, delay } of rows.slice(0, 12)) {
    const flag = delay > 120 ? '  <-- late' : ''
    console.log(`  ${String(Math.round(delay) + 's').padStart(6)}   r${String(m.round).padEnd(4)} ${wat(m.match_date as string)}   ` +
      `${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}` +
      `${human.get(String(m.home_club_id)) || human.get(String(m.away_club_id)) ? ' (real manager)' : ''}${flag}`)
  }
  const late = rows.filter((r) => r.delay > 120)
  console.log(`\n${late.length} of ${rows.length} started more than 2 minutes late`)
  const unfinished = (data ?? []).filter((m) => m.status !== 'completed' && m.status !== 'live')
  console.log(`matches not completed and not live: ${unfinished.length}`)
}
main()
