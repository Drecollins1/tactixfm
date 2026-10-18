/**
 * READ-ONLY. Waits for the season 10 rollover, then reports the
 * computer-vs-computer fixtures that have not been played.
 *
 * Polls every three minutes and exits as soon as there are fixtures, so
 * the trial match can be chosen the moment one exists.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const wat = (d: string | number) =>
  new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function look() {
  const { data: season, error: e0 } = await supabaseAdmin
    .from('seasons').select('id, season_number, start_date, end_date')
    .eq('is_active', true).maybeSingle()
  if (e0) throw new Error(e0.message)

  const { data: clubs, error: e1 } = await supabaseAdmin
    .from('clubs').select('id, name, claimed_by')
  if (e1) throw new Error(e1.message)
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Set((clubs ?? []).filter((c) => c.claimed_by).map((c) => String(c.id)))

  const { data: ms, error: e2 } = await supabaseAdmin
    .from('matches')
    .select('id, round, match_date, status, home_club_id, away_club_id, started_at, is_friendly')
    .eq('status', 'scheduled')
    .order('match_date', { ascending: true })
    .limit(40)
  if (e2) throw new Error(e2.message)

  return { season, ms: ms ?? [], nm, human }
}

async function main() {
  const until = Date.now() + 5 * 60 * 60 * 1000
  const first = await look()
  const was = Number(first.season?.season_number ?? 0)
  console.log(`watching for season ${was} to turn; a friendly in the old season is not the rollover`)
  for (let n = 1; Date.now() < until; n++) {
    const { season, ms, nm, human } = await look()
    const stamp = wat(Date.now())
    const league = ms.filter((m) => !(m as { is_friendly?: boolean }).is_friendly)
    if (Number(season?.season_number ?? 0) === was || league.length === 0) {
      console.log(`${stamp} WAT  season ${season?.season_number}: ${league.length} league fixtures (check ${n})`)
      await sleep(3 * 60 * 1000)
      continue
    }

    console.log(`\n${stamp} WAT  ROLLOVER DONE -- season ${season?.season_number}` +
      `, ${ms.length} fixtures scheduled\n`)
    const bots = league.filter(
      (m) => !human.has(String(m.home_club_id)) && !human.has(String(m.away_club_id)) && !m.started_at,
    )
    console.log(`${bots.length} of them are computer v computer and unplayed:\n`)
    for (const m of bots.slice(0, 8)) {
      const t = new Date(m.match_date as string).getTime()
      console.log(`round ${m.round}  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
      console.log(`  kicks off ${wat(m.match_date as string)} WAT, in ${Math.round((t - Date.now()) / 60000)} min`)
      console.log(`  id        ${m.id}`)
      console.log(`  link      https://www.tactixfm.com/match/${m.id}\n`)
    }
    return
  }
  console.log('gave up waiting after five hours')
}
main()
