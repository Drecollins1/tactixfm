/** READ-ONLY. Who is in the next round, and is anyone real in it? */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: next } = await supabaseAdmin
    .from('matches').select('match_date').eq('status', 'scheduled')
    .order('match_date', { ascending: true }).limit(1).maybeSingle()
  if (!next) return console.log('nothing scheduled')
  const at = next.match_date as string
  const { data: ms, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, match_date, home_club_id, away_club_id, league_id')
    .eq('match_date', at)
  if (error) throw new Error(error.message)
  const ids = [...new Set((ms ?? []).flatMap((m) => [m.home_club_id, m.away_club_id]))] as string[]
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name, claimed_by').in('id', ids)
  const name = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Map((clubs ?? []).map((c) => [String(c.id), Boolean(c.claimed_by)]))
  const wat = new Date(new Date(at).getTime() + 3600000).toISOString().slice(11, 16)
  console.log(`next kick-off ${wat} WAT, in ${Math.round((new Date(at).getTime() - Date.now()) / 60000)} min`)
  console.log(`${(ms ?? []).length} matches at that minute\n`)
  let botOnly = 0
  for (const m of ms ?? []) {
    const h = human.get(String(m.home_club_id)), a = human.get(String(m.away_club_id))
    const tag = h || a ? '  <-- a REAL manager is in this one' : '  (both computer clubs)'
    if (!h && !a) botOnly++
    console.log(`  r${m.round}  ${name.get(String(m.home_club_id))} v ${name.get(String(m.away_club_id))}${tag}`)
    if (!h && !a) console.log(`        ${m.id}`)
  }
  console.log(`\n${botOnly} of ${(ms ?? []).length} involve no real manager at all`)
}
main()
