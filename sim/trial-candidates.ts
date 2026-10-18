/** READ-ONLY. Upcoming fixtures with no real manager in them. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const wat = (d: string) =>
  new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)

async function main() {
  const { data: clubs, error: e1 } = await supabaseAdmin
    .from('clubs').select('id, name, claimed_by')
  if (e1) throw new Error(e1.message)
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Set((clubs ?? []).filter((c) => c.claimed_by).map((c) => String(c.id)))

  const { data: ms, error: e2 } = await supabaseAdmin
    .from('matches')
    .select('id, round, match_date, status, home_club_id, away_club_id, league_id')
    .eq('status', 'scheduled')
    .gt('match_date', new Date(Date.now() + 10 * 60000).toISOString())
    .order('match_date', { ascending: true })
    .limit(60)
  if (e2) throw new Error(e2.message)

  const bots = (ms ?? []).filter(
    (m) => !human.has(String(m.home_club_id)) && !human.has(String(m.away_club_id)),
  )
  console.log(`${(ms ?? []).length} fixtures scheduled from 10 minutes out`)
  console.log(`${bots.length} of them have no real manager on either side\n`)

  for (const m of bots.slice(0, 6)) {
    const t = new Date(m.match_date as string).getTime()
    console.log(`round ${m.round}  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
    console.log(`  kicks off  ${wat(m.match_date as string)} WAT, in ${Math.round((t - Date.now()) / 60000)} min`)
    console.log(`  id         ${m.id}`)
    console.log(`  link       https://www.tactixfm.com/match/${m.id}\n`)
  }
  if (!bots.length) {
    const { data: next } = await supabaseAdmin
      .from('matches').select('match_date, round').eq('status', 'scheduled')
      .order('match_date', { ascending: true }).limit(1).maybeSingle()
    if (next) console.log(`next kick-off of any kind: round ${next.round}, ${wat(next.match_date as string)} WAT`)
  }
}
main()
