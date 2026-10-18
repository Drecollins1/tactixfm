/** READ-ONLY. Choose a trial match that will kick off on time. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime() + 3600000).toISOString().replace('T',' ').slice(0,16)
async function main() {
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name, claimed_by')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Set((clubs ?? []).filter((c) => c.claimed_by).map((c) => String(c.id)))
  const { data: ms, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, match_date, home_club_id, away_club_id, is_friendly')
    .eq('status', 'scheduled').order('match_date', { ascending: true })
  if (error) throw new Error(error.message)
  const league = (ms ?? []).filter((m) => !m.is_friendly)

  const slot = new Map<string, number>()
  for (const m of league) slot.set(String(m.match_date), (slot.get(String(m.match_date)) ?? 0) + 1)

  console.log('earliest computer-v-computer fixtures, with how busy their slot is\n')
  let shown = 0
  for (const m of league) {
    if (human.has(String(m.home_club_id)) || human.has(String(m.away_club_id))) continue
    const n = slot.get(String(m.match_date)) ?? 1
    const late = n >= 4 ? '  <-- 4+ in this slot, likely to start late' : n === 1 ? '  <-- alone in its slot' : ''
    console.log(`${wat(m.match_date as string)} WAT  r${m.round}  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
    console.log(`   ${n} match(es) at this minute${late}`)
    console.log(`   ${m.id}\n`)
    if (++shown >= 5) break
  }
}
main()
