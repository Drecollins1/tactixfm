/** READ-ONLY. The id and current time of the next match with a real manager. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name').not('claimed_by', 'is', null)
  const mine = new Set((clubs ?? []).map((c) => String(c.id)))
  const { data: ms, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, match_date, status, home_club_id, away_club_id')
    .eq('status', 'scheduled')
    .order('match_date', { ascending: true })
    .limit(12)
  if (error) throw new Error(error.message)
  const name = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const { data: all } = await supabaseAdmin.from('clubs').select('id, name')
  for (const c of all ?? []) if (!name.has(String(c.id))) name.set(String(c.id), String(c.name))
  for (const m of ms ?? []) {
    if (!mine.has(String(m.home_club_id)) && !mine.has(String(m.away_club_id))) continue
    const t = new Date(m.match_date as string)
    console.log(`round ${m.round}:  ${name.get(String(m.home_club_id))} v ${name.get(String(m.away_club_id))}`)
    console.log(`  id            ${m.id}`)
    console.log(`  kicks off     ${new Date(t.getTime() + 3600000).toISOString().slice(0, 16).replace('T', ' ')} WAT` +
      `  (in ${Math.round((t.getTime() - Date.now()) / 60000)} min)`)
    console.log(`  stored as     ${m.match_date}`)
    break
  }
}
main()
