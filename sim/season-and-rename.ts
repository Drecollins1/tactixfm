/** READ ONLY. When does the season turn, and can a club be renamed? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const probe = await db.from('seasons').select('*').eq('is_active', true).maybeSingle()
  console.log('season columns:', Object.keys(probe.data ?? {}).join(', '))
  console.log('active season:', JSON.stringify(probe.data))
})()
