import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime()+3600000).toISOString().replace('T',' ').slice(0,16)
async function main() {
  const { data: all, error } = await supabaseAdmin.from('clubs').select('id, name, league_tier, claimed_by')
  if (error) throw new Error(error.message)
  const nm = new Map((all ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Set((all ?? []).filter((c) => c.claimed_by).map((c) => String(c.id)))

  const { data: lc, error: e2 } = await supabaseAdmin.from('league_clubs').select('club_id, league_id')
  if (e2) throw new Error(e2.message)
  const mine = (lc ?? []).find((r) => nm.get(String(r.club_id)) === 'Da Newbreed FC')
  const peers = (lc ?? []).filter((r) => r.league_id === mine?.league_id)
  console.log(`your Elite league: ${peers.length} clubs, ` +
    `${peers.filter((p) => human.has(String(p.club_id))).length} with a real manager`)
  for (const p of peers) {
    console.log(`   ${nm.get(String(p.club_id))}${human.has(String(p.club_id)) ? '   <- a manager' : ''}`)
  }

  const TRIAL = 'd823af14-acfa-4f99-992d-d2207f40c93c'
  const { data: m, error: e3 } = await supabaseAdmin
    .from('matches').select('id, round, match_date, status, home_club_id, away_club_id, is_friendly')
    .eq('id', TRIAL).maybeSingle()
  if (e3) throw new Error(e3.message)
  console.log(`\nthe trial match:`)
  if (!m) { console.log('  GONE -- the rollover removed it'); return }
  console.log(`  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
  console.log(`  ${wat(m.match_date as string)} WAT, round ${m.round}, ${m.status}`)
  console.log(`  home managed: ${human.has(String(m.home_club_id))}   away managed: ${human.has(String(m.away_club_id))}`)
  console.log(`  both computer clubs: ${!human.has(String(m.home_club_id)) && !human.has(String(m.away_club_id))}`)
}
main()
