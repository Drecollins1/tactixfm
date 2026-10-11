import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  for (const t of ['news','notifications','alerts','inbox','messages','push_subscriptions','club_news']) {
    const { data, error } = await db.from(t).select('*').limit(1)
    if (error) { console.log(` ${t.padEnd(20)} absent/denied: ${error.message.slice(0,70)}`); continue }
    console.log(` ${t.padEnd(20)} EXISTS  cols: ${Object.keys(data?.[0] ?? {}).join(', ') || '(empty table)'}`)
  }
}
main()
