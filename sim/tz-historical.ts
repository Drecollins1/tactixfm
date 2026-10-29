/** READ ONLY. Is a historical fixture converted at ITS date, or today's? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { kickoffText, offsetNote } from '../lib/matchClock'

const LON = 'Europe/London'
;(async () => {
  const { data: club } = await db.from('clubs').select('id, name')
    .eq('name', 'Da Newbreed FC').maybeSingle()
  const { data: ms } = await db.from('matches')
    .select('round, match_date').eq('status', 'completed')
    .or(`home_club_id.eq.${club!.id},away_club_id.eq.${club!.id}`)
    .order('match_date').limit(60)

  console.log('EVERY FIXTURE, CONVERTED AT ITS OWN DATE (zone = Europe/London)')
  console.log('  round  stored (UTC)        what the row prints                      offset then')
  const seen = new Set<string>()
  for (const m of ms ?? []) {
    const iso = m.match_date as string
    const note = offsetNote(iso, LON) ?? 'level with WAT'
    seen.add(note)
    const show = [1, 2, 35, 36, 37].includes(Number(m.round))
    if (show) {
      console.log(`  ${String(m.round).padEnd(6)} ${iso.slice(0, 16).padEnd(19)} ` +
        `${kickoffText(iso, LON).padEnd(40)} ${note}`)
    }
  }
  console.log(`\n  distinct offsets across this one fixture list: ${seen.size}`)
  for (const s of seen) console.log(`    - ${s}`)
  console.log('\n  If the list used TODAY\'s offset for all of them, every row above')
  console.log('  would read one hour early. Rounds 1-36 print the right BST time.')
})()
