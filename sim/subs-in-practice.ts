/** READ ONLY. Has anyone ever managed to make a substitution in a live match? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const club = new Map((clubs ?? []).map(c => [c.id as string, c]))

  let total = 0, human = 0, withSubs = 0, withPause = 0
  const madeBy = new Map<string, number>()
  const rows: any[] = []
  for (let page = 0; ; page++) {
    const { data } = await db.from('matches')
      .select('id, status, home_club_id, away_club_id, subs_used, pause_requests, commentary, started_at, full_time_at')
      .order('id').range(page * 500, page * 500 + 499)
    if (!data?.length) break
    rows.push(...data)
    if (data.length < 500) break
  }
  for (const m of rows) {
    total++
    const h = club.get(m.home_club_id as string), a = club.get(m.away_club_id as string)
    const isHuman = Boolean(h?.claimed_by || a?.claimed_by)
    if (isHuman) human++
    const su = (m.subs_used ?? {}) as Record<string, number>
    const n = Object.values(su).reduce((x, y) => x + Number(y || 0), 0)
    if (n > 0) {
      withSubs++
      for (const [side, c] of Object.entries(su)) {
        const cid = side === 'home' ? m.home_club_id : m.away_club_id
        const nm = club.get(cid as string)?.name ?? '?'
        madeBy.set(nm, (madeBy.get(nm) ?? 0) + Number(c || 0))
      }
    }
    const pr = (m.pause_requests ?? {}) as Record<string, any>
    const used = pr.used ? Object.values(pr.used).reduce((x: number, y: any) => x + Number(y || 0), 0) : 0
    if (used > 0) withPause++
  }
  console.log(`matches in the table: ${total} | involving a manager: ${human}`)
  console.log(`matches where a SUBSTITUTION was made: ${withSubs}`)
  console.log(`matches where a PAUSE was spent:       ${withPause}`)
  console.log('')
  if (madeBy.size) { console.log('subs by club:'); for (const [n, c] of [...madeBy].sort((x, y) => y[1] - x[1])) console.log(`   ${n}: ${c}`) }
  else console.log('no substitution has ever been recorded.')

  // how many human matches actually reached a half-time whistle
  let whistles = 0, booked = 0
  for (const m of rows) {
    const h = club.get(m.home_club_id as string), a = club.get(m.away_club_id as string)
    if (!(h?.claimed_by || a?.claimed_by)) continue
    const ev = Array.isArray(m.commentary) ? m.commentary : []
    if (ev.some((e: any) => e?.type === 'half_time')) whistles++
    const pr = (m.pause_requests ?? {}) as Record<string, any>
    if (pr.atHalfTime && Object.keys(pr.atHalfTime).length) booked++
  }
  console.log(`\nhuman matches that reached half time: ${whistles}`)
  console.log(`human matches still holding an unspent half-time booking: ${booked}`)
})().catch(e => { console.error(e); process.exit(1) })
