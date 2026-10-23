/** READ ONLY. The 30 swap rows: whose, and what a partner deletion would cost. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { buildRolloverPlan } from '../lib/rollover'
;(async () => {
  const built: any = await buildRolloverPlan(db as never, { requireReady: false })
  const doomed: string[] = (built.plan ?? built).delete_club_ids ?? []

  const { data: tr } = await db.from('transfers')
    .select('player_id, from_club_id, to_club_id, price, created_at, swap_with')
    .eq('transfer_type', 'swap')
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const club = new Map((clubs ?? []).map(c => [c.id as string, c]))

  const ids = Array.from(new Set((tr ?? []).flatMap(t => [t.player_id, t.swap_with]).filter(Boolean) as string[]))
  const p = new Map<string, any>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await db.from('players').select('id, name, club_id').in('id', ids.slice(i, i + 100))
    for (const x of data ?? []) p.set(x.id as string, x)
  }

  let human = 0, partnerDoomed = 0
  for (const t of tr ?? []) {
    const to = club.get(t.to_club_id as string)
    const from = club.get(t.from_club_id as string)
    const isHuman = Boolean(to?.claimed_by || from?.claimed_by)
    if (isHuman) human++
    const partner = t.swap_with ? p.get(t.swap_with as string) : null
    const pClub = partner?.club_id as string | undefined
    if (pClub && doomed.includes(pClub)) partnerDoomed++
    if (isHuman) {
      console.log(`${String(p.get(t.player_id as string)?.name ?? '?').padEnd(13)} ${from?.name} -> ${to?.name}   partner: ${partner?.name ?? 'LOST'}  (partner now at ${pClub ? club.get(pClub)?.name : 'free agent / gone'})`)
    }
  }
  console.log(`\nswap rows: ${(tr ?? []).length} | involving a manager's club: ${human}`)
  console.log(`swap partners sitting at a club the next rollover deletes: ${partnerDoomed}`)
})().catch(e => { console.error(e); process.exit(1) })
