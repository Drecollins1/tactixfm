import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data, error } = await db.from('offers').select('*').limit(1)
  console.log('offers cols:', error ? error.message : Object.keys(data?.[0] ?? {}).join(', '))
  const { data: s } = await db.from('offers').select('status')
  const counts = new Map<string, number>()
  for (const o of s ?? []) counts.set(String(o.status), (counts.get(String(o.status)) ?? 0) + 1)
  console.log('statuses:', JSON.stringify(Object.fromEntries(counts)))
}
main()
