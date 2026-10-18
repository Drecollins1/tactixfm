import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const names = ['Oshogbo City', 'Calabar Rangers', 'Jos City']
  const { data: lc } = await supabaseAdmin.from('league_clubs').select('club_id, league_id')
  const lg = new Map((lc ?? []).map((r) => [String(r.club_id), String(r.league_id)]))
  for (const n of names) {
    const { data, error } = await supabaseAdmin
      .from('clubs').select('id, name, league_tier, claimed_by, created_at').eq('name', n)
    if (error) { console.log(`${n}: ${error.message}`); continue }
    console.log(`\n${n}:`)
    for (const c of data ?? []) {
      const { count } = await supabaseAdmin
        .from('matches').select('*', { count: 'exact', head: true })
        .or(`home_club_id.eq.${c.id},away_club_id.eq.${c.id}`).eq('status', 'scheduled')
      console.log(`  ${String(c.id).slice(0, 8)}  tier ${String(c.league_tier).padEnd(8)}` +
        ` league ${(lg.get(String(c.id)) ?? 'none').slice(0, 8)}  ${count} fixtures` +
        `  created ${String(c.created_at ?? '?').slice(0, 10)}`)
    }
  }
}
main()
