/** READ ONLY. Of the 14 older names, how many rest on a match played ON OR
 *  BEFORE the transfer (a record) and how many on the earliest archived match
 *  AFTER it (an inference)? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const today = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))

  type Obs = { name: string; at: string }
  const obs = new Map<string, Obs[]>()
  for (let page = 0; ; page++) {
    const { data } = await db.from('match_archive')
      .select('home_club_id, home_name, away_club_id, away_name, played_at')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const a of data) {
      for (const [id, nm] of [[a.home_club_id, a.home_name], [a.away_club_id, a.away_name]] as [string, string][]) {
        if (!id || !nm) continue
        if (!obs.has(id)) obs.set(id, [])
        obs.get(id)!.push({ name: nm, at: String(a.played_at) })
      }
    }
    if (data.length < 1000) break
  }
  for (const l of obs.values()) l.sort((x, y) => x.at < y.at ? -1 : 1)

  let recorded = 0, inferred = 0
  const lines: string[] = []
  for (let page = 0; ; page++) {
    const { data } = await db.from('transfers')
      .select('from_club_id, to_club_id, created_at, transfer_type')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const t of data) {
      for (const which of ['from_club_id', 'to_club_id'] as const) {
        const id = (t as any)[which] as string | null
        if (!id) continue
        const at = String(t.created_at)
        const list = obs.get(id)
        if (!list?.length) continue
        const before = [...list].reverse().find(o => o.at <= at)
        const chosen = before ? before.name : list[0].name
        if (chosen === today.get(id)) continue
        const basis = before ? 'recorded' : 'inferred'
        if (before) recorded++; else inferred++
        lines.push(`   ${at.slice(0,10)} ${String(t.transfer_type).padEnd(8)} ${basis.padEnd(8)} "${chosen}" (now "${today.get(id)}")`)
      }
    }
    if (data.length < 1000) break
  }
  for (const l of lines.sort()) console.log(l)
  console.log(`\nrecorded (a match played on or before the transfer): ${recorded}`)
  console.log(`inferred (earliest archived match, after the transfer): ${inferred}`)
})().catch(e => { console.error(e); process.exit(1) })
