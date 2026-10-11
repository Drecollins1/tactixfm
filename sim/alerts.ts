import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data: m, error } = await db.from('matches').select('*').eq('is_friendly', true)
  if (error) { console.log('err', error.message); return }
  for (const x of m ?? []) {
    console.log('--- friendly match ---')
    for (const [k, v] of Object.entries(x)) if (v !== null) console.log(`  ${k}: ${JSON.stringify(v)}`)
  }
  // is the scheduler running at all? the most recent thing it touched
  const { data: recent } = await db.from('matches')
    .select('id, match_date, status, updated_at')
    .order('match_date', { ascending: false }).limit(3)
  console.log('\nmost recent matches by date:', JSON.stringify(recent))
  console.log('now:', new Date().toISOString())
}
main()
