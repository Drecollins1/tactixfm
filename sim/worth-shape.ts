import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: c } = await db.from('clubs').select('id, name').eq('name', 'Durban Rovers').maybeSingle()
  const { data, error } = await db.rpc('squad_worth', { p_club: c!.id })
  console.log('error:', error?.message ?? 'none')
  console.log('keys:', Object.keys(((data ?? []) as any[])[0] ?? {}).join(', '))
  for (const p of ((data ?? []) as any[]).slice(0, 5)) console.log('  ', JSON.stringify(p))
})()
