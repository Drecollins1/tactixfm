/** READ-ONLY. Whatever the alerts table actually looks like. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await supabaseAdmin.from('alerts').select('*').limit(1)
  if (error) return console.log('alerts:', error.message)
  if (!data?.length) return console.log('alerts table is empty')
  const cols = Object.keys(data[0])
  console.log('columns:', cols.join(', '))
  const order = cols.includes('at') ? 'at' : cols.includes('sent_at') ? 'sent_at' : cols.includes('last_at') ? 'last_at' : cols[0]
  const { data: rows, error: e2 } = await supabaseAdmin
    .from('alerts').select('*').order(order, { ascending: false }).limit(10)
  if (e2) return console.log(e2.message)
  console.log(`\nlast ${rows?.length} by ${order}:\n`)
  for (const r of rows ?? []) console.log(JSON.stringify(r).slice(0, 400), '\n')
}
main()
