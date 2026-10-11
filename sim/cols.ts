import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  for (const t of ['players', 'clubs', 'league_clubs']) {
    const { data, error } = await db.from(t).select('*').limit(1)
    console.log(`\n${t}: ${error ? 'ERR ' + error.message : Object.keys(data?.[0] ?? {}).join(', ')}`)
  }
}
main()
