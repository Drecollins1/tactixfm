import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime()+3600000).toISOString().replace('T',' ').slice(0,16)
async function main() {
  const { data: clubs, error } = await supabaseAdmin.from('clubs').select('id, name, claimed_by')
  if (error) throw new Error(error.message)
  const me = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')
  if (!me) { console.log('club not found'); return }
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))

  const { data: ms, error: e2 } = await supabaseAdmin
    .from('matches')
    .select('id, round, match_date, status, started_at, home_club_id, away_club_id, is_friendly, engine_state')
    .or(`home_club_id.eq.${me.id},away_club_id.eq.${me.id}`)
    .eq('status', 'scheduled')
    .order('match_date', { ascending: true }).limit(4)
  if (e2) throw new Error(e2.message)

  // how busy is each slot, since five in a minute means a late start
  const { data: all } = await supabaseAdmin
    .from('matches').select('match_date').eq('status', 'scheduled')
  const slot = new Map<string, number>()
  for (const m of all ?? []) slot.set(String(m.match_date), (slot.get(String(m.match_date)) ?? 0) + 1)

  for (const m of ms ?? []) {
    const t = new Date(m.match_date as string).getTime()
    const evs = ((m.engine_state as { events?: unknown[] })?.events ?? []).length
    console.log(`round ${m.round}  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
    console.log(`  ${wat(m.match_date as string)} WAT, in ${Math.round((t - Date.now()) / 60000)} min`)
    console.log(`  status ${m.status}, started ${m.started_at ? 'YES' : 'no'}, events stored ${evs}`)
    console.log(`  ${slot.get(String(m.match_date)) ?? 1} match(es) in this slot`)
    console.log(`  id ${m.id}\n`)
  }
}
main()
