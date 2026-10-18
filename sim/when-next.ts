import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
import { rolloverGate } from '../lib/seasonGate'
async function main() {
  const { data: s } = await supabaseAdmin
    .from('seasons').select('season_number, end_date').eq('is_active', true).maybeSingle()
  const gate = rolloverGate(s!.end_date as string)
  const wat = (ms: number) => new Date(ms + 3600000).toISOString().replace('T', ' ').slice(0, 16)
  console.log(`season ${s!.season_number} ends ${s!.end_date}`)
  console.log(`now                ${wat(Date.now())} WAT`)
  console.log(`rollover gate      ${wat(gate)} WAT`)
  const mins = Math.round((gate - Date.now()) / 60000)
  console.log(mins > 0 ? `season 10 is built in ${mins} minutes` : `the rollover is due (${-mins} min ago)`)
}
main()
