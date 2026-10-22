/**
 * READ ONLY. What actually happens to a transfer row when a PLAYER is
 * deleted, and when a CLUB is deleted. They are different constraints with
 * different consequences and I ran them together once.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { count: all } = await db.from('transfers').select('id', { count: 'exact', head: true })
  console.log(`transfers rows: ${all}`)

  // a swap always has a club at BOTH ends when it is written (069/043).
  // so a swap row with a null end can only mean the club row has gone.
  const { data: swaps } = await db.from('transfers')
    .select('id, player_id, from_club_id, to_club_id, created_at')
    .eq('transfer_type', 'swap')
  const orphanSwaps = (swaps ?? []).filter((s) => !s.from_club_id || !s.to_club_id)
  console.log(`swap rows: ${(swaps ?? []).length} | with a club end nulled (a deleted club): ${orphanSwaps.length}`)

  // and swap_with, which is ON DELETE SET NULL on players
  const { data: withPartner } = await db.from('transfers')
    .select('id, swap_with').eq('transfer_type', 'swap')
  const named = (withPartner ?? []).filter((r) => r.swap_with)
  console.log(`swap rows naming the other man: ${named.length} of ${(withPartner ?? []).length}`)
  const ids = named.map((r) => r.swap_with as string)
  const { data: alive } = await db.from('players').select('id').in('id', ids)
  console.log(`   of those partners, player rows still existing: ${(alive ?? []).length} of ${ids.length}`)

  // buy rows: from the pool (from_club null by design) vs from a club
  const { data: buys } = await db.from('transfers')
    .select('id, from_club_id').eq('transfer_type', 'buy')
  console.log('')
  console.log(`buy rows: ${(buys ?? []).length}  |  from a club: ${(buys ?? []).filter((b) => b.from_club_id).length}` +
    `  |  from_club_id NULL: ${(buys ?? []).filter((b) => !b.from_club_id).length}`)
  console.log('   a pool purchase and a purchase from a since-deleted club are both NULL here,')
  console.log('   so once a club is gone the two are indistinguishable on a buy row.')

  // do any club ids in transfers point at a club that no longer exists?
  const { data: rows } = await db.from('transfers').select('from_club_id, to_club_id')
  const ids2 = [...new Set((rows ?? []).flatMap((r) => [r.from_club_id, r.to_club_id]).filter(Boolean) as string[])]
  const { data: clubs } = await db.from('clubs').select('id').in('id', ids2)
  const aliveClubs = new Set((clubs ?? []).map((c) => c.id as string))
  console.log('')
  console.log(`club ids named in transfers: ${ids2.length} | still existing: ${aliveClubs.size}` +
    ` | dangling: ${ids2.length - aliveClubs.size}`)
  console.log('   dangling would mean an id survived its club. SET NULL means it cannot,')
  console.log('   which is why the "a club since dissolved" branch can never fire.')
})()
