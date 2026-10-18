import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime() + 3600000).toISOString().replace('T',' ').slice(0,16)
async function main() {
  const { data: ms } = await supabaseAdmin
    .from('matches')
    .select('id, round, match_date, status, is_friendly, league_id, home_club_id, away_club_id, season_id')
    .eq('status', 'scheduled')
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name, claimed_by')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Set((clubs ?? []).filter((c) => c.claimed_by).map((c) => String(c.id)))
  for (const m of ms ?? []) {
    console.log(`${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
    console.log(`  kicks off  ${wat(m.match_date as string)} WAT, in ${Math.round((new Date(m.match_date as string).getTime()-Date.now())/60000)} min`)
    console.log(`  friendly   ${m.is_friendly ? 'YES' : 'no'}   league ${m.league_id ?? 'none'}   round ${m.round}`)
    console.log(`  managers   ${[m.home_club_id, m.away_club_id].filter((c)=>human.has(String(c))).length} of 2`)
    console.log(`  id         ${m.id}`)
  }
  const { data: s } = await supabaseAdmin.from('seasons').select('season_number').eq('is_active', true).maybeSingle()
  console.log(`\nactive season still ${s?.season_number}; now ${wat(new Date().toISOString())} WAT`)
}
main()
