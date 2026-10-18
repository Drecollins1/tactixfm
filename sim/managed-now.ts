import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await supabaseAdmin
    .from('clubs').select('id, name, league_tier, claimed_by')
    .not('claimed_by','is',null)
  if (error) throw new Error(error.message)
  const { data: lc, error: e2 } = await supabaseAdmin
    .from('league_clubs').select('club_id, league_id')
  if (e2) throw new Error(e2.message)
  const lg = new Map((lc ?? []).map((r) => [String(r.club_id), String(r.league_id)]))
  const order = { Elite: 0, Gold: 1, Silver: 2, Bronze: 3 } as Record<string, number>
  const rows = (data ?? []).sort((a, b) =>
    (order[String(a.league_tier)] ?? 9) - (order[String(b.league_tier)] ?? 9))
  console.log(`${rows.length} managed clubs:\n`)
  for (const c of rows) {
    console.log(`  ${String(c.league_tier).padEnd(7)} ${String(c.name).padEnd(20)} league ${(lg.get(String(c.id)) ?? 'none').slice(0, 8)}`)
  }
}
main()
