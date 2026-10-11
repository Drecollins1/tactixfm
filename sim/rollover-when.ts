import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data: s } = await db.from('seasons')
    .select('season_number, is_active, start_date, end_date, aged_at, created_at')
    .order('season_number', { ascending: false }).limit(3)
  console.log('=== SEASONS ===')
  for (const x of s ?? []) console.log(' ', JSON.stringify(x))
  const { data: log } = await db.from('rollover_log').select('*').order('created_at', { ascending: false }).limit(3)
  console.log('\n=== ROLLOVER LOG ===')
  for (const l of log ?? []) {
    const o = l as Record<string, unknown>
    console.log(`  at ${o.created_at}  season ${o.season_id}`)
    const sum = o.summary as Record<string, unknown> | null
    if (sum) for (const k of Object.keys(sum)) {
      const v = sum[k]
      console.log(`     ${k}: ${typeof v === 'object' ? JSON.stringify(v).slice(0,200) : v}`)
    }
  }
  const { data: al } = await db.from('alerts').select('*')
  console.log('\n=== ALERTS (a rollover or match failure would be here) ===')
  for (const a of al ?? []) console.log(' ', JSON.stringify(a))
}
main()
