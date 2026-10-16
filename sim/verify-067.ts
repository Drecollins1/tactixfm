/** READ-ONLY. Did 067 add the columns? Writes nothing. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await supabaseAdmin
    .from('alerts')
    .select('kind, last_sent, times, last_title, last_body, last_seen, seen')
  if (error) return console.log('FAIL:', error.message)
  console.log('columns readable: kind, last_sent, times, last_title, last_body, last_seen, seen\n')
  for (const r of data ?? []) console.log(' ', JSON.stringify(r))
  console.log(`\n${(data ?? []).length} row(s). The match-failed row keeps its history;`)
  console.log('last_title/last_body are null because they predate 067 -- the next')
  console.log('occurrence will fill them.')
}
main()
