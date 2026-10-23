/** READ ONLY. The three uncertain clubs: when was each name actually in use,
 *  and do any transfer rows predate the rename? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const PRE = ['4e649dd9','10e086ef','1fb68fd6']   // Flaming F/C, Lagos United, Kano Rovers
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const now = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))

  for (const pre of PRE) {
    const id = [...now.keys()].find(k => k.startsWith(pre))!
    console.log(`\n=== today: ${now.get(id)} ===`)
    const seen = new Map<string, { first: string; last: string; n: number }>()
    for (const side of ['home','away'] as const) {
      const { data } = await db.from('match_archive')
        .select(`${side}_name, played_at`).eq(`${side}_club_id`, id).limit(2000)
      for (const r of data ?? []) {
        const n = (r as any)[`${side}_name`] as string
        const d = String((r as any).played_at)
        const e = seen.get(n)
        if (!e) seen.set(n, { first: d, last: d, n: 1 })
        else { if (d < e.first) e.first = d; if (d > e.last) e.last = d; e.n++ }
      }
    }
    for (const [n, e] of [...seen].sort((a,b) => a[1].first < b[1].first ? -1 : 1))
      console.log(`   played as "${n}"  ${e.first.slice(0,10)} .. ${e.last.slice(0,10)}  (${e.n})`)

    const { data: tr } = await db.from('transfers')
      .select('created_at, transfer_type, player_id, from_club_id, to_club_id')
      .or(`from_club_id.eq.${id},to_club_id.eq.${id}`).order('created_at')
    const last = [...seen].sort((a,b) => a[1].last < b[1].last ? 1 : -1)[0]
    console.log(`   transfer rows (${(tr ?? []).length}):`)
    for (const t of tr ?? []) {
      const d = String(t.created_at).slice(0,10)
      // which recorded name was in use on that date?
      const match = [...seen].filter(([, e]) => d >= e.first.slice(0,10) && d <= e.last.slice(0,10)).map(([n]) => n)
      console.log(`      ${d}  ${String(t.transfer_type).padEnd(8)}  name in use then: ${match.length ? match.join('/') : 'no match played in that window'}`)
    }
  }
})().catch(e => { console.error(e); process.exit(1) })
