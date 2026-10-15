/** READ-ONLY. Live matches right now, with a URL to open. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: ms, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, home_club_id, away_club_id, started_at')
    .eq('status', 'live')
  if (error) throw new Error(error.message)
  if (!ms?.length) {
    const { data: next } = await supabaseAdmin
      .from('matches').select('match_date, round').eq('status', 'scheduled')
      .order('match_date', { ascending: true }).limit(1).maybeSingle()
    const ms2 = next?.match_date ? new Date(next.match_date as string).getTime() : 0
    console.log('nothing live right now.')
    if (ms2) console.log(`next kick-off: round ${next!.round} in ${Math.round((ms2 - Date.now()) / 60000)} min ` +
      `(${new Date(ms2 + 3600000).toISOString().slice(11, 16)} WAT)`)
    return
  }
  const ids = [...new Set(ms.flatMap((m) => [m.home_club_id, m.away_club_id]))] as string[]
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name, claimed_by').in('id', ids)
  const name = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const mine = new Set((clubs ?? []).filter((c) => c.claimed_by).map((c) => String(c.id)))
  for (const m of ms) {
    const secs = m.started_at ? Math.round((Date.now() - new Date(m.started_at as string).getTime()) / 1000) : 0
    console.log(`round ${m.round}  ${name.get(String(m.home_club_id))} v ${name.get(String(m.away_club_id))}` +
      `${mine.has(String(m.home_club_id)) || mine.has(String(m.away_club_id)) ? '   (a managed club)' : ''}`)
    console.log(`   running ${secs}s of about 400s`)
    console.log(`   https://www.tactixfm.com/match/${m.id}\n`)
  }
}
main()
