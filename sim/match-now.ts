import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const WAT = (s: string) => new Intl.DateTimeFormat('en-GB',
  { timeZone: 'Africa/Lagos', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(s))
async function main() {
  const { data: ms } = await db.from('matches').select('*').eq('is_friendly', true).order('match_date')
  const { data: cs } = await db.from('clubs').select('id, name')
  const n = new Map((cs ?? []).map(c => [c.id as string, c.name as string]))
  console.log('now:', new Date().toISOString(), '=', WAT(new Date().toISOString()))
  for (const m of ms ?? []) {
    console.log(`\n ${n.get(m.home_club_id as string)} v ${n.get(m.away_club_id as string)}  ${WAT(m.match_date as string)}`)
    console.log(`   status ${m.status}  score ${m.home_score}-${m.away_score}` +
      `  minute ${JSON.stringify((m as Record<string, unknown>).minute ?? null)}` +
      `  stats_applied ${m.stats_applied}`)
    for (const k of ['kicked_off_at','full_time_at','paused_until','waiting']) {
      const v = (m as Record<string, unknown>)[k]
      if (v !== undefined) console.log(`   ${k}: ${JSON.stringify(v)}`)
    }
  }
  const { data: fs } = await db.from('friendlies').select('status, kickoff_at, match_id')
  console.log('\nfriendlies:', JSON.stringify(fs))
}
main()
