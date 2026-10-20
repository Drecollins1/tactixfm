import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime()+3600000).toISOString().replace('T',' ').slice(0,16)
async function main() {
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const me = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!
  const { data, error } = await supabaseAdmin
    .from('matches').select('id, round, match_date, status, home_score, away_score, home_club_id, away_club_id')
    .or(`home_club_id.eq.${me.id},away_club_id.eq.${me.id}`)
    .gte('match_date', '2026-10-20T00:00:00Z')
    .order('match_date', { ascending: true }).limit(4)
  if (error) throw new Error(error.message)
  for (const m of data ?? []) {
    console.log(`r${m.round}  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
    console.log(`   ${wat(m.match_date as string)} WAT  ${m.status}  ${m.home_score}-${m.away_score}`)
    console.log(`   ${m.id}`)
  }
}
main()
