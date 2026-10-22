/** READ ONLY. The twelve rows exactly as they are this second. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const IDS = [
  '32a6830d-cf21-4509-8913-f5c6b669f53e', '327c6111-867d-48b4-b5de-b183368089bc',
  '57721aba-715b-4e0a-a630-97398e7f77d8', '4c8e409c-9c9c-40a2-bc3b-dc4aafd3999b',
  'eec280e4-5679-4d14-9319-c17e5642a702', '5d17bd5e-c938-4c6e-9d37-39606c7143c7',
  '53e840f1-850e-4128-9cc9-5fe7801eebf3', '13f328d9-5c0a-4741-94c9-402d907defd4',
  '76fe5914-13d9-42ae-9157-31a0b69ca6cd', '46cd57ab-b782-4b0b-86f5-634c1d9d3e8e',
  '1f636874-ac1b-4fec-b0ee-c00e8dcf9436', '9e3ee9f3-1bbf-4a8d-accd-03795f3609df',
]
;(async () => {
  const { data, error } = await db.from('transfers')
    .select('id, player_id, price, swap_with, transfer_type, created_at').in('id', IDS)
  if (error) throw new Error(error.message)
  console.log(new Date().toISOString(), '| rows found:', (data ?? []).length)
  for (const r of data ?? []) {
    console.log(`  ${r.id}  price ${String(r.price).padStart(7)}  ` +
      `swap_with ${r.swap_with ? String(r.swap_with).slice(0, 8) : 'NULL    '}  ` +
      `type ${r.transfer_type}  ${String(r.created_at).slice(0, 19)}`)
  }
  // and every swap row since the 18th, in case the ids are not the whole story
  const { data: all } = await db.from('transfers')
    .select('id, price, swap_with, created_at')
    .eq('transfer_type', 'swap').gte('created_at', '2026-10-18')
    .order('created_at', { ascending: false })
  console.log('')
  console.log('every swap since 18 Oct:', (all ?? []).length)
  for (const r of all ?? []) {
    console.log(`  ${r.id.slice(0, 8)}  price ${String(r.price).padStart(7)}  ` +
      `${r.swap_with ? 'named' : 'NULL '}  ${String(r.created_at).slice(0, 19)}`)
  }
})()
