/** READ ONLY. Has any club named in transfers been renamed since?
 *  If so, the backfill writes today's name, not the name at the time. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const ids = new Set<string>()
  for (let page = 0; ; page++) {
    const { data } = await db.from('transfers')
      .select('from_club_id, to_club_id').order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const t of data) for (const c of [t.from_club_id, t.to_club_id]) if (c) ids.add(c as string)
    if (data.length < 1000) break
  }
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const now = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))

  // every older name we hold for a club, from the two places that stored one
  const older = new Map<string, Set<string>>()
  const note = (id: string | null, n: string | null) => {
    if (!id || !n) return
    if (!older.has(id)) older.set(id, new Set())
    older.get(id)!.add(n)
  }
  for (let page = 0; ; page++) {
    const { data } = await db.from('match_archive')
      .select('home_club_id, home_name, away_club_id, away_name').order('id').range(page*1000, page*1000+999)
    if (!data?.length) break
    for (const a of data) { note(a.home_club_id as string, a.home_name as string); note(a.away_club_id as string, a.away_name as string) }
    if (data.length < 1000) break
  }
  const { data: sr } = await db.from('season_results').select('club_id, club_name').limit(2000)
  for (const r of sr ?? []) note(r.club_id as string, r.club_name as string)

  let renamed = 0, checked = 0
  for (const id of ids) {
    const cur = now.get(id)
    if (!cur) continue
    const seen = older.get(id)
    if (!seen || seen.size === 0) continue
    checked++
    const different = [...seen].filter(n => n !== cur)
    if (different.length) {
      renamed++
      console.log(`${cur}  <- also recorded as: ${different.join(', ')}`)
    }
  }
  console.log(`\nclubs in transfer history with an older name on record: ${checked} checkable, ${renamed} renamed`)
})().catch(e => { console.error(e); process.exit(1) })
