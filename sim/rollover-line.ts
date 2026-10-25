/** READ ONLY. Exactly what /api/fixtures will send, and what each manager reads. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { rolloverGate } from '../lib/seasonGate'
import { kickoffText } from '../lib/matchClock'
;(async () => {
  const { data: s } = await db.from('seasons')
    .select('season_number, end_date').eq('is_active', true).maybeSingle()
  const rolloverAt = new Date(rolloverGate(s!.end_date as string)).toISOString()
  console.log(`active season ${s!.season_number}, end_date ${s!.end_date}`)
  console.log(`/api/fixtures will send  rolloverAt: ${rolloverAt}\n`)
  console.log('WHAT EACH MANAGER READS ON THE FIXTURES PAGE')
  for (const z of ['Africa/Lagos', 'Europe/London', 'America/New_York',
                   'Asia/Kolkata', 'Pacific/Auckland', null]) {
    console.log(`  ${String(z ?? '(zone not read yet)').padEnd(20)} Season rollover: ${kickoffText(rolloverAt, z, { withDay: true })}`)
  }
})()
