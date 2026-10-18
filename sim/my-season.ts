import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime()+3600000).toISOString().replace('T',' ').slice(0,16)
async function main() {
  const { data: c } = await supabaseAdmin
    .from('clubs').select('id, name, league_tier, league_id, coins').eq('name','Da Newbreed FC').maybeSingle()
  console.log(`${c!.name}  tier ${c!.league_tier}  coins ${c!.coins ?? '-'}`)

  const { data: peers } = await supabaseAdmin
    .from('clubs').select('id, name, league_tier, claimed_by').eq('league_id', c!.league_id)
  const human = (peers ?? []).filter((p) => p.claimed_by)
  console.log(`league of ${(peers ?? []).length} clubs, ${human.length} with a real manager:`)
  for (const p of human) console.log(`   ${p.name}${p.id === c!.id ? '   <- you' : ''}`)

  const { data: next } = await supabaseAdmin
    .from('matches').select('round, match_date, home_club_id, away_club_id, is_friendly')
    .or(`home_club_id.eq.${c!.id},away_club_id.eq.${c!.id}`)
    .eq('status','scheduled').order('match_date',{ascending:true}).limit(3)
  const { data: all } = await supabaseAdmin.from('clubs').select('id, name')
  const nm = new Map((all ?? []).map((x) => [String(x.id), String(x.name)]))
  console.log('\nnext up:')
  for (const m of next ?? []) {
    console.log(`  r${m.round ?? '-'}  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}` +
      `  ${wat(m.match_date as string)} WAT${m.is_friendly ? '  (friendly)' : ''}`)
  }
}
main()
