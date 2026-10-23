/** READ ONLY. After a substitution, does the man who came on actually appear
 *  in the rest of the match, and the man who went off stop appearing? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: rows } = await db.from('matches')
    .select('id, match_date, home_club_id, away_club_id, subs_used, commentary')
    .not('subs_used', 'eq', '{}')
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const club = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))

  let checked = 0, onAppeared = 0, offAppearedAfter = 0
  for (const m of rows ?? []) {
    const ev = (Array.isArray(m.commentary) ? m.commentary : []) as any[]
    const subs = ev.filter(e => typeof e?.commentary === 'string' && / on for /.test(e.commentary))
    if (!subs.length) continue
    for (const s of subs) {
      const mm = /— (.+?) on for (.+)$/.exec(s.commentary as string)
      if (!mm) continue
      const [, on, off] = mm
      const minute = Number(s.minute)
      const after = ev.filter(e => Number(e.minute) > minute)
      const named = (who: string) => after.some(e =>
        e?.player === who ||
        (typeof e?.commentary === 'string' && e.commentary.includes(who)))
      checked++
      const onSeen = named(on), offSeen = named(off)
      if (onSeen) onAppeared++
      if (offSeen) offAppearedAfter++
      console.log(`${String(m.match_date).slice(0,10)} ${club.get(m.home_club_id)} v ${club.get(m.away_club_id)}  ${minute}'`)
      console.log(`   ON  ${on.padEnd(14)} appears after: ${onSeen ? 'YES' : 'no'}`)
      console.log(`   OFF ${off.padEnd(14)} appears after: ${offSeen ? 'YES  <-- would be wrong' : 'no'}`)
    }
  }
  console.log(`\nsubstitutions examined: ${checked}`)
  console.log(`  the man brought ON later appears : ${onAppeared}`)
  console.log(`  the man taken OFF later appears  : ${offAppearedAfter}`)
})().catch(e => { console.error(e); process.exit(1) })
