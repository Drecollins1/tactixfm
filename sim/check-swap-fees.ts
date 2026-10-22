/**
 * READ ONLY. Does migration 043's rule still hold -- swap_with filled in, and
 * the balance billed to ONE side only?
 *
 * The first version of this script grouped rows by swap_with and so silently
 * skipped every row where swap_with is null, which is the very case that is
 * broken. It now pairs by club pair and timestamp instead.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: t } = await db
    .from('transfers')
    .select('id, player_id, from_club_id, to_club_id, price, transfer_type, created_at, swap_with')
    .eq('transfer_type', 'swap')
    .order('created_at', { ascending: false })
    .limit(500)
  const rows = t ?? []
  console.log('swap rows', rows.length,
    '| swap_with filled', rows.filter((r) => r.swap_with).length,
    '| swap_with NULL', rows.filter((r) => !r.swap_with).length)

  const { data: c } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((c ?? []).map((x) => [x.id as string, x.name as string]))
  const ids = [...new Set(rows.map((r) => r.player_id as string))]
  const { data: p } = await db.from('players').select('id, name').in('id', ids)
  const pn = new Map((p ?? []).map((x) => [x.id as string, x.name as string]))

  // pair by the two clubs and the minute the deal was written
  const pairs = new Map<string, typeof rows>()
  for (const r of rows) {
    const key = [r.from_club_id, r.to_club_id].sort().join('|') + '@' + (r.created_at as string).slice(0, 16)
    pairs.set(key, [...(pairs.get(key) ?? []), r])
  }
  let both = 0, one = 0, odd = 0
  for (const [, pair] of pairs) {
    if (pair.length !== 2) { odd++; continue }
    const billed = pair.filter((r) => Number(r.price) > 0).length
    if (billed === 2) {
      both++
      console.log('  BOTH BILLED  ' + pair.map((r) =>
        `${pn.get(r.player_id as string)} ${Number(r.price).toLocaleString('en-GB')} ` +
        `(${cn.get(r.from_club_id as string)}->${cn.get(r.to_club_id as string)})`).join('   ||   ') +
        '   ' + (pair[0].created_at as string).slice(0, 10) +
        (pair.every((r) => !r.swap_with) ? '   [swap_with null]' : ''))
    } else one++
  }
  console.log('')
  console.log(`pairs: ${both} billed on both sides, ${one} billed on one side, ${odd} unpaired`)
})()
