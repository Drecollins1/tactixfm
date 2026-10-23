/** READ ONLY. Where the older names come from, and which season bounds them. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const IDS = ['4e649dd9','876b6956','10e086ef','5da4cdb3','595585f5','ccd9011e','1fb68fd6']
;(async () => {
  const { data: one } = await db.from('match_archive').select('*').limit(1)
  console.log('match_archive columns:', Object.keys(one?.[0] ?? {}).join(', '))

  const { data: seasons } = await db.from('seasons')
    .select('id, season_number, start_date, end_date').order('season_number')
  console.log('\nseasons:')
  for (const s of seasons ?? []) console.log(`   ${s.season_number}: ${String(s.start_date).slice(0,10)} .. ${String(s.end_date).slice(0,10)}`)

  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const now = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))

  console.log('\nolder names, by season:')
  const { data: sr } = await db.from('season_results')
    .select('club_id, club_name, season_number').limit(2000)
  for (const pre of IDS) {
    const id = [...now.keys()].find(k => k.startsWith(pre))!
    const rows = (sr ?? []).filter(r => r.club_id === id)
    const arch = await db.from('match_archive').select('season_id, home_name, away_name, home_club_id, away_club_id')
      .or(`home_club_id.eq.${id},away_club_id.eq.${id}`).limit(500)
    const archNames = new Set<string>()
    for (const a of arch.data ?? []) {
      if (a.home_club_id === id) archNames.add(a.home_name as string)
      if (a.away_club_id === id) archNames.add(a.away_name as string)
    }
    console.log(`   ${now.get(id)}  (today)`)
    for (const r of rows) console.log(`      season_results s${r.season_number}: "${r.club_name}"`)
    if (archNames.size) console.log(`      match_archive: ${[...archNames].map(n => `"${n}"`).join(', ')}`)
  }
})().catch(e => { console.error(e); process.exit(1) })
