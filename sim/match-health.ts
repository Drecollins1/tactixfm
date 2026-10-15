/** READ-ONLY. Anything wrong with the fixture list right now. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string | number) =>
  new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' WAT'
const mins = (d: string) => Math.round((Date.now() - new Date(d).getTime()) / 60000)

async function main() {
  const now = new Date().toISOString()

  const { data: stuckLive, error: e1 } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, started_at, full_time_at, home_club_id, away_club_id')
    .eq('status', 'live')
  if (e1) throw new Error(e1.message)

  const { data: late, error: e2 } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, home_club_id, away_club_id')
    .eq('status', 'scheduled')
    .lt('match_date', now)
    .order('match_date', { ascending: true })
  if (e2) throw new Error(e2.message)

  const ids = [...new Set([...(stuckLive ?? []), ...(late ?? [])].flatMap((m) => [m.home_club_id, m.away_club_id]))] as string[]
  const { data: clubs } = ids.length
    ? await supabaseAdmin.from('clubs').select('id, name, claimed_by').in('id', ids)
    : { data: [] as Record<string, unknown>[] }
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const human = new Map((clubs ?? []).map((c) => [String(c.id), Boolean(c.claimed_by)]))
  const who = (m: Record<string, unknown>) =>
    `${nm.get(String(m.home_club_id)) ?? '?'} v ${nm.get(String(m.away_club_id)) ?? '?'}` +
    (human.get(String(m.home_club_id)) || human.get(String(m.away_club_id)) ? '  (a real manager)' : '')

  console.log(`=== LIVE right now: ${(stuckLive ?? []).length} ===`)
  for (const m of stuckLive ?? []) {
    const age = m.started_at ? Math.round((Date.now() - new Date(m.started_at as string).getTime()) / 1000) : null
    const overdue = m.full_time_at && new Date(m.full_time_at as string).getTime() < Date.now()
    console.log(`  r${m.round} ${who(m)}`)
    console.log(`     started ${m.started_at ? wat(m.started_at as string) : 'never'}, running ${age ?? '?'}s` +
      `${overdue ? '   <-- PAST ITS FULL TIME, stuck' : ''}`)
  }

  console.log(`\n=== SCHEDULED but kickoff has passed: ${(late ?? []).length} ===`)
  for (const m of late ?? []) {
    console.log(`  r${m.round} ${who(m)}   due ${wat(m.match_date as string)}, ${mins(m.match_date as string)} min ago` +
      `${mins(m.match_date as string) > 3 ? '   <-- DID NOT KICK OFF' : ''}`)
  }

  const { data: alerts, error: e3 } = await supabaseAdmin
    .from('alerts')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(8)
  if (e3) console.log(`\n(alerts table: ${e3.message})`)
  else {
    console.log(`\n=== last ${(alerts ?? []).length} alerts ===`)
    for (const a of alerts ?? []) {
      const r = a as Record<string, unknown>
      console.log(`  ${wat(String(r.created_at))}  ${String(r.kind ?? r.type ?? '')}  ${String(r.message ?? r.detail ?? '').slice(0, 120)}`)
    }
  }
}
main()
