import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data } = await db.from('seasons').select('season_number, is_active').eq('is_active', true).maybeSingle()
  const n = Number(data?.season_number ?? 0)
  console.log(n > 8 ? `ROLLED: season ${n} is active` : `waiting: season ${n} still active`)
}
main()
