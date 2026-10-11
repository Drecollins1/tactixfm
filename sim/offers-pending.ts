import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const { data: o } = await db.from('offers')
    .select('id, from_club_id, to_club_id, fee, status, player_id').eq('status', 'pending')
  const ids = Array.from(new Set((o ?? []).flatMap(x => [x.from_club_id, x.to_club_id] as string[])))
  const { data: cs } = await db.from('clubs').select('id, name, claimed_by').in('id', ids)
  const n = new Map((cs ?? []).map(c => [c.id as string, c.name as string]))
  console.log('pending offers (what the backfill will announce):', (o ?? []).length)
  for (const x of o ?? []) {
    console.log(`  ${n.get(x.from_club_id as string)} -> ${n.get(x.to_club_id as string)}  ${x.fee} coins`)
  }
}
main()
