import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: club } = await supabaseAdmin.from('clubs').select('id').eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: m } = await supabaseAdmin
    .from('matches').select('round, match_date, status, home_club_id, away_club_id')
    .or(`home_club_id.eq.${club!.id},away_club_id.eq.${club!.id}`)
    .eq('status', 'scheduled').order('match_date', { ascending: true }).limit(1).maybeSingle()
  if (!m) return console.log('no scheduled match')
  const t = new Date(m.match_date as string).getTime()
  console.log(`next match: round ${m.round}, ${new Date(t + 3600000).toISOString().replace('T', ' ').slice(0, 16)} WAT`)
  console.log(`that is in ${Math.round((t - Date.now()) / 60000)} minutes`)
  console.log(`\nthe engine picks whoever has squad_role = 'Starting XI' at kickoff.`)
  console.log(`with 10, you play a man short.`)
}
main()
