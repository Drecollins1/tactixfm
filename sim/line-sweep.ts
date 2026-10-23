/** READ ONLY. Every player with a transfer row, old rule vs new. Looking for
 *  any line that has become empty, or newly claims a dissolved club. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { moveFromRow, arrivalLine, type Move, type TransferRow } from '../lib/playerHistory'

const old = (m: Record<string, unknown>, live: Map<string, string>, partner: Map<string, string>): Move => ({
  at: m.created_at as string, kind: m.transfer_type as string,
  fromClub: m.from_club_id ? (live.get(m.from_club_id as string) ?? null) : null,
  toClub: m.to_club_id ? (live.get(m.to_club_id as string) ?? null) : null,
  fromGone: Boolean(m.from_club_id) && !live.has(m.from_club_id as string),
  toGone: Boolean(m.to_club_id) && !live.has(m.to_club_id as string),
  fee: Number(m.price ?? 0),
  swapWith: m.swap_with ? (partner.get(m.swap_with as string) ?? null) : null,
})
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const liveMap = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))
  const live = (id: string) => liveMap.get(id) ?? null

  const rows: Record<string, unknown>[] = []
  for (let page = 0; ; page++) {
    const { data } = await db.from('transfers')
      .select('player_id, from_club_id, from_club_name, to_club_id, to_club_name, price, transfer_type, created_at, swap_with, swap_with_name')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    rows.push(...data as Record<string, unknown>[])
    if (data.length < 1000) break
  }
  const byPlayer = new Map<string, Record<string, unknown>[]>()
  for (const r of rows) {
    const k = r.player_id as string
    if (!byPlayer.has(k)) byPlayer.set(k, [])
    byPlayer.get(k)!.push(r)
  }

  // the old code resolved the swap partner too, so the comparison must
  const partnerIds = Array.from(new Set(rows.map(r => r.swap_with as string | null).filter(Boolean) as string[]))
  const partnerName = new Map<string, string>()
  for (let i = 0; i < partnerIds.length; i += 100) {
    const { data } = await db.from('players').select('id, name').in('id', partnerIds.slice(i, i + 100))
    for (const p of data ?? []) partnerName.set(p.id as string, p.name as string)
  }

  const ids = [...byPlayer.keys()]
  const where = new Map<string, string | null>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await db.from('players').select('id, club_id').in('id', ids.slice(i, i + 100))
    for (const p of data ?? []) where.set(p.id as string, (p.club_id as string | null) ?? null)
  }

  let emptied = 0, changed = 0, newDissolved = 0, checked = 0, gonePlayers = 0
  const samples: string[] = []
  for (const [pid, rs] of byPlayer) {
    if (!where.has(pid)) { gonePlayers++; continue }
    const clubId = where.get(pid) ?? null
    const clubName = clubId ? (liveMap.get(clubId) ?? null) : null
    checked++
    const before = arrivalLine(rs.map(r => old(r, liveMap, partnerName)), clubName)
    const after = arrivalLine(
      rs.map(r => moveFromRow({
        at: r.created_at as string, kind: r.transfer_type as string,
        fromClubId: (r.from_club_id as string | null) ?? null,
        fromClubName: (r.from_club_name as string | null) ?? null,
        toClubId: (r.to_club_id as string | null) ?? null,
        toClubName: (r.to_club_name as string | null) ?? null,
        fee: Number(r.price ?? 0),
        swapWith: (r.swap_with as string | null) ?? null,
        swapWithName: (r.swap_with_name as string | null) ?? null,
      } as TransferRow, live)),
      clubName, new Date(), clubId)

    if (before !== '' && after === '') { emptied++; samples.push(`   EMPTIED  "${before}"`) }
    if (after.includes('since dissolved')) { newDissolved++; samples.push(`   DISSOLVED "${after}"`) }
    if (before !== after) { changed++; if (samples.length < 25) samples.push(`   changed  "${before}"  ->  "${after}"`) }
  }
  console.log(`players with history: ${byPlayer.size} | still alive: ${checked} | since deleted: ${gonePlayers}`)
  console.log(`lines that became EMPTY: ${emptied}`)
  console.log(`lines newly claiming a dissolved club: ${newDissolved}  (should be 0 -- no club has been deleted yet)`)
  console.log(`lines that changed at all: ${changed}`)
  console.log('')
  for (const s of samples.slice(0, 25)) console.log(s)
})().catch(e => { console.error(e); process.exit(1) })
