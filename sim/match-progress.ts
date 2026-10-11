import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data: m, error } = await db.from('matches').select('*')
    .eq('id', '921f06d0-c3ce-4ccc-a981-77acbcd59aa6').maybeSingle()
  if (error) { console.log('err:', error.message); return }
  if (!m) { console.log('no row'); return }
  const row = m as Record<string, unknown>
  const c = (row.commentary ?? []) as unknown[]
  const es = (row.engine_state ?? {}) as Record<string, unknown>
  console.log('status        :', row.status, `${row.home_score}-${row.away_score}`)
  console.log('started_at    :', row.started_at)
  console.log('commentary    :', Array.isArray(c) ? c.length + ' lines' : typeof c)
  if (Array.isArray(c) && c.length) console.log('last line     :', JSON.stringify(c[c.length - 1]).slice(0, 200))
  console.log('engine_state keys:', Object.keys(es).join(', ') || '(empty)')
  for (const k of Object.keys(es)) {
    const v = es[k]
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') console.log(`   ${k}:`, v)
  }
  console.log('pause_requests:', JSON.stringify(row.pause_requests))
  console.log('now           :', new Date().toISOString())
}
main()
