/** READ ONLY. In the matches where subs happened, how many, and when? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const club = new Map((clubs ?? []).map(c => [c.id as string, c]))
  const rows: any[] = []
  for (let page = 0; ; page++) {
    const { data } = await db.from('matches')
      .select('id, match_date, home_club_id, away_club_id, subs_used, commentary')
      .order('id').range(page * 500, page * 500 + 499)
    if (!data?.length) break
    rows.push(...data); if (data.length < 500) break
  }
  const dist = new Map<number, number>()
  console.log('matches with substitutions:\n')
  for (const m of rows) {
    const su = (m.subs_used ?? {}) as Record<string, number>
    const n = Object.values(su).reduce((x, y) => x + Number(y || 0), 0)
    if (n === 0) continue
    for (const c of Object.values(su)) {
      const k = Number(c || 0); if (k > 0) dist.set(k, (dist.get(k) ?? 0) + 1)
    }
    const ev = (Array.isArray(m.commentary) ? m.commentary : []) as any[]
    const subEvents = ev.filter(e => typeof e?.commentary === 'string' && / on for /.test(e.commentary))
    const ht = ev.find(e => e?.type === 'half_time')
    const when = subEvents.map(e => `${e.minute}' "${e.commentary}"`).join(' / ')
    console.log(`${String(m.match_date).slice(0,10)}  ${club.get(m.home_club_id)?.name} v ${club.get(m.away_club_id)?.name}`)
    console.log(`   subs_used ${JSON.stringify(su)} | announced at: ${when || '(none in commentary)'} | half time was ${ht ? ht.minute + "'" : 'not reached'}`)
  }
  console.log('\nsubs made by one club in one match:')
  for (const [k, c] of [...dist].sort((a,b)=>a[0]-b[0])) console.log(`   ${k} sub(s): ${c} time(s)`)
})().catch(e => { console.error(e); process.exit(1) })
