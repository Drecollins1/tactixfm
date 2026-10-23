/** READ ONLY. Not this rollover -- the one after, and the one after that. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const club = new Map((clubs ?? []).map(c => [c.id as string, c]))

  const { data: tr } = await db.from('transfers')
    .select('player_id, from_club_id, to_club_id, swap_with, transfer_type')
  const ids = Array.from(new Set((tr ?? []).flatMap(t => [t.player_id, t.swap_with]).filter(Boolean) as string[]))
  const p = new Map<string, any>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await db.from('players').select('id, club_id').in('id', ids.slice(i, i + 100))
    for (const x of data ?? []) p.set(x.id as string, x)
  }

  // swap partners standing at a computer club: deletable in any future rollover
  const partnersAtRisk = new Set<string>()
  let humanRowsAtRisk = 0
  for (const t of (tr ?? []).filter(t => t.swap_with)) {
    const partner = p.get(t.swap_with as string)
    const pc = partner?.club_id ? club.get(partner.club_id as string) : null
    if (pc && !pc.claimed_by) {
      partnersAtRisk.add(t.swap_with as string)
      const owner = p.get(t.player_id as string)
      const oc = owner?.club_id ? club.get(owner.club_id as string) : null
      if (oc?.claimed_by) humanRowsAtRisk++
    }
  }
  console.log(`swap partners standing at a deletable computer club: ${partnersAtRisk.size}`)
  console.log(`  of which the surviving player is in a MANAGER's squad: ${humanRowsAtRisk}`)

  // and the club-name case: rows whose from/to club is computer-run, where the
  // player himself is in a manager's squad today
  let clubRowsHuman = 0
  const clubsAtRisk = new Set<string>()
  for (const t of tr ?? []) {
    const owner = p.get(t.player_id as string)
    const oc = owner?.club_id ? club.get(owner.club_id as string) : null
    for (const c of [t.from_club_id, t.to_club_id]) {
      if (!c) continue
      const cc = club.get(c as string)
      if (cc && !cc.claimed_by) {
        clubsAtRisk.add(c as string)
        if (oc?.claimed_by) { clubRowsHuman++; break }
      }
    }
  }
  console.log(`\ncomputer clubs named in history: ${clubsAtRisk.size}`)
  console.log(`  transfer rows naming one, where the player is in a MANAGER's squad: ${clubRowsHuman}`)
})().catch(e => { console.error(e); process.exit(1) })
