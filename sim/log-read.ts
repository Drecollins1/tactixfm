import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data } = await db.from('rollover_log').select('*').order('logged_at', { ascending: false })
  for (const l of data ?? []) {
    const o = l as Record<string, unknown>
    console.log(`\n--- logged ${o.logged_at}  season ${o.season_id}`)
    const s = o.summary as Record<string, unknown> | null
    if (s) for (const k of Object.keys(s)) {
      const v = s[k]
      console.log(`   ${k}: ${typeof v === 'object' ? JSON.stringify(v).slice(0, 300) : v}`)
    }
  }
}
main()
