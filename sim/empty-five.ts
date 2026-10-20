import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime()+3600000).toISOString().replace('T',' ').slice(0,19)
interface Ev { minute: number; filler?: boolean; sequence?: unknown }
async function main() {
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const { data, error } = await supabaseAdmin
    .from('matches').select('id, started_at, match_date, engine_state, home_club_id, away_club_id')
    .eq('round', 6)
  if (error) throw new Error(error.message)
  const rows = (data ?? []).map((m) => {
    const evs = ((m.engine_state as { events?: Ev[] })?.events ?? [])
    const withBall = new Set(evs.filter((e) => e.sequence).map((e) => e.minute))
    const last = evs.length ? Math.max(...evs.map((e) => e.minute)) : 0
    let bare = 0; const bareMins: number[] = []
    for (let i = 1; i <= last; i++) if (!withBall.has(i)) { bare++; if (bareMins.length < 6) bareMins.push(i) }
    return { m, bare, bareMins, first: Math.min(...evs.filter((e) => e.filler).map((e) => e.minute).concat([999])) }
  }).sort((a, b) => b.bare - a.bare)
  console.log('round 6, worst first:\n')
  for (const r of rows.slice(0, 8)) {
    console.log(`${nm.get(String(r.m.home_club_id))} v ${nm.get(String(r.m.away_club_id))}`)
    console.log(`   started ${r.m.started_at ? wat(r.m.started_at as string) : '?'}  empty minutes ${r.bare}` +
      `  first background at ${r.first === 999 ? 'never' : r.first + "'"}`)
    if (r.bare) console.log(`   empty: ${r.bareMins.join(', ')}${r.bare > 6 ? ' ...' : ''}`)
  }
}
main()
