import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await db.rpc('exec_sql', { q: '' }).then(
    () => ({ data: null, error: null }),
    () => ({ data: null, error: 'no exec_sql' }),
  )
  void data; void error
  // no generic SQL runner -- read what we can through the API instead
  const { data: fs, error: e2 } = await db
    .from('pg_proc_defs')
    .select('*')
    .limit(1)
  console.log(e2 ? 'no view either: ' + e2.message : JSON.stringify(fs))
}
main()
