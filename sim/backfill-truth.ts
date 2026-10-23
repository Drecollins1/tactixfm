/** READ ONLY. For every transfer row, compare the name the club carries TODAY
 *  with the name it was playing under when the row was written, per the
 *  match_archive. Counts how many rows a naive backfill would get wrong. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const today = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))

  // every (club, name, played_at) the archive holds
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
  for (const list of obs.values()) list.sort((x, y) => x.at < y.at ? -1 : 1)

  /** the rule: latest archived name at or before the date; else the earliest
   *  archived name; else the name the club carries today. */
  const nameAt = (id: string, at: string): { name: string | null; how: string } => {
    const list = obs.get(id)
    if (!list || !list.length) return { name: today.get(id) ?? null, how: 'today (no archive)' }
    let pick: Obs | null = null
    for (const o of list) { if (o.at <= at) pick = o; else break }
    if (pick) return { name: pick.name, how: 'archive at/before' }
    return { name: list[0].name, how: 'archive earliest after' }
  }

  let rows = 0, differs = 0, noArchive = 0, afterOnly = 0
  const changed: string[] = []
  for (let page = 0; ; page++) {
    const { data } = await db.from('transfers')
      .select('id, player_id, from_club_id, to_club_id, created_at, transfer_type')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const t of data) {
      for (const which of ['from_club_id', 'to_club_id'] as const) {
        const id = (t as any)[which] as string | null
        if (!id) continue
        rows++
        const at = String(t.created_at)
        const r = nameAt(id, at)
        if (r.how === 'today (no archive)') noArchive++
        if (r.how === 'archive earliest after') afterOnly++
        if (r.name !== today.get(id)) {
          differs++
          changed.push(`   ${String(t.created_at).slice(0,10)} ${String(t.transfer_type).padEnd(8)} ${which.replace('_club_id','').padEnd(4)} today="${today.get(id)}"  then="${r.name}"  [${r.how}]`)
        }
      }
    }
    if (data.length < 1000) break
  }
  console.log(`club references in transfers: ${rows}`)
  console.log(`  where the archive proves a DIFFERENT name was in use: ${differs}`)
  console.log(`  clubs with no archive coverage at all (fall back to today): ${noArchive}`)
  console.log(`  dated before all archive coverage (earliest name used): ${afterOnly}`)
  console.log(`\nthe rows a naive backfill would mislabel:`)
  for (const c of changed) console.log(c)
})().catch(e => { console.error(e); process.exit(1) })
