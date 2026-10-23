/** READ ONLY. buildRolloverPlan does not write -- grep for insert/update/delete/rpc
 *  in lib/rollover.ts returns nothing. This asks it what the next rollover
 *  would delete, and how much transfer history that takes with it. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { buildRolloverPlan } from '../lib/rollover'
;(async () => {
  const { data: s } = await db.from('seasons')
    .select('season_number, end_date, is_active').eq('is_active', true).maybeSingle()
  console.log(`season ${s?.season_number} ends ${s?.end_date}  (today 2026-10-23)`)

  let plan
  try {
    const built = await buildRolloverPlan(db as never, { requireReady: false })
    plan = (built as any).plan ?? built
  } catch (e) {
    console.log('plan could not be built:', (e as Error).message)
    return
  }
  const doomed: string[] = plan.delete_club_ids ?? []
  console.log(`\nthe next rollover would delete ${doomed.length} computer clubs`)

  if (!doomed.length) return
  const { data: names } = await db.from('clubs').select('id, name').in('id', doomed.slice(0, 200))
  const nameOf = new Map((names ?? []).map(c => [c.id as string, c.name as string]))

  // how much history names one of them?
  const hit = { from: 0, to: 0 }
  const lostClubs = new Set<string>()
  for (let page = 0; ; page++) {
    const { data } = await db.from('transfers')
      .select('from_club_id, to_club_id').order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const t of data) {
      if (t.from_club_id && doomed.includes(t.from_club_id as string)) { hit.from++; lostClubs.add(t.from_club_id as string) }
      if (t.to_club_id && doomed.includes(t.to_club_id as string)) { hit.to++; lostClubs.add(t.to_club_id as string) }
    }
    if (data.length < 1000) break
  }
  console.log(`transfer rows that would lose a club: ${hit.from} by from_club_id, ${hit.to} by to_club_id`)
  console.log(`distinct clubs whose identity would vanish from history: ${lostClubs.size}`)
  for (const id of [...lostClubs].slice(0, 12)) console.log(`   ${nameOf.get(id) ?? id}`)

  // and the players who would be left with a hole in their career
  const affected = new Set<string>()
  for (let page = 0; ; page++) {
    const { data } = await db.from('transfers')
      .select('player_id, from_club_id, to_club_id').order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const t of data) {
      if ((t.from_club_id && doomed.includes(t.from_club_id as string)) ||
          (t.to_club_id && doomed.includes(t.to_club_id as string))) affected.add(t.player_id as string)
    }
    if (data.length < 1000) break
  }
  // only the ones who themselves survive (a player at a doomed club is deleted too)
  const list = [...affected]
  let survivors = 0
  for (let i = 0; i < list.length; i += 100) {
    const { data } = await db.from('players').select('id, club_id').in('id', list.slice(i, i + 100))
    survivors += (data ?? []).filter(p => !doomed.includes(p.club_id as string)).length
  }
  console.log(`\nplayers named on those rows: ${list.length}; still alive after the rollover: ${survivors}`)
  console.log('those are the careers that would go quiet.')
})().catch(e => { console.error(e); process.exit(1) })
