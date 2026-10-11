import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { rolloverGate, latestFriendlyKickoff } from '../lib/seasonGate'

const utc = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
const wat = (ms: number) => new Date(ms + 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' WAT'
const DAY = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']

async function main() {
  const { data: s } = await db.from('seasons')
    .select('id, season_number, start_date, end_date, is_active')
    .eq('is_active', true).maybeSingle()
  if (!s) { console.log('no active season'); return }

  const end = new Date(s.end_date as string).getTime()
  const g = rolloverGate(s.end_date as string)

  console.log('=== WHEN DOES THE SEASON ACTUALLY TURN? ===')
  console.log('season                   :', s.season_number)
  console.log('end_date as stored       :', s.end_date, ' ->', utc(end), '/', wat(end))
  console.log('  that WAT day           :', DAY[new Date(end + 3600000).getUTCDay()])
  console.log('rollover gate (earliest) :', utc(g), '/', wat(g), ' (' + DAY[new Date(g + 3600000).getUTCDay()] + ')')
  console.log('last friendly kick-off   :', utc(latestFriendlyKickoff(s.end_date as string)), '/', wat(latestFriendlyKickoff(s.end_date as string)))
  console.log('now                      :', utc(Date.now()), '/', wat(Date.now()))
  console.log('gate passed?             :', Date.now() >= g)

  // condition two: is every match finished?
  const { count: total } = await db.from('matches').select('id', { count: 'exact', head: true }).eq('season_id', s.id)
  const { count: left } = await db.from('matches').select('id', { count: 'exact', head: true })
    .eq('season_id', s.id).neq('status', 'completed')
  console.log('\nseason-8 matches         :', total, ' not completed:', left)

  const { data: next } = await db.from('matches')
    .select('match_date, status').eq('season_id', s.id).neq('status', 'completed')
    .order('match_date').limit(3)
  for (const m of next ?? []) console.log('   still to play          :', m.match_date, m.status)

  // per-league counts, for the Bronze League 2 question
  const { data: leagues } = await db.from('leagues').select('id, name, tier').order('tier')
  for (const l of leagues ?? []) {
    const { count: n } = await db.from('matches').select('id', { count: 'exact', head: true })
      .eq('season_id', s.id).eq('league_id', l.id)
    const { count: done } = await db.from('matches').select('id', { count: 'exact', head: true })
      .eq('season_id', s.id).eq('league_id', l.id).eq('status', 'completed')
    console.log(`   ${String(l.name).padEnd(20)} tier ${l.tier}  fixtures ${n}  completed ${done}`)
  }
}
main()
