/** READ ONLY. Why did Da Newbreed 7-1 Durban Rovers produce no reunion line? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const mine = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!

  const { data: ms } = await db.from('matches')
    .select('id, match_date, status, home_club_id, away_club_id, home_score, away_score, lineup_before, commentary')
    .or(`home_club_id.eq.${mine.id},away_club_id.eq.${mine.id}`)
    .order('match_date', { ascending: false }).limit(16)

  const next = (ms ?? []).filter((m) => m.status === 'scheduled')
    .sort((a, b) => new Date(a.match_date as string).getTime() - new Date(b.match_date as string).getTime())[0]
  const last = (ms ?? []).find((m) => m.status === 'completed')

  for (const [label, m] of [['next', next], ['last', last]] as const) {
    if (!m) { console.log(label, ': none'); continue }
    const lu = m.lineup_before as { home?: { xi?: string[] }; away?: { xi?: string[] } } | null
    console.log(`${label}: ${cn.get(m.home_club_id as string)} v ${cn.get(m.away_club_id as string)} ` +
      `${m.status} ${String(m.match_date).slice(0,16)}  score ${m.home_score}-${m.away_score}`)
    console.log(`   lineup_before: ${lu === null ? 'NULL' : `home ${lu.home?.xi?.length ?? 0}, away ${lu.away?.xi?.length ?? 0}`}`)

    const { data: men } = await db.from('players')
      .select('id, name, club_id').in('club_id', [m.home_club_id as string, m.away_club_id as string])
    const { data: mv } = await db.from('transfers')
      .select('player_id, from_club_id, to_club_id, price, created_at')
      .in('player_id', (men ?? []).map((p) => p.id as string))
    const sides = [m.home_club_id as string, m.away_club_id as string]
    let found = 0
    for (const p of men ?? []) {
      const other = sides.find((s) => s !== p.club_id)!
      const hit = (mv ?? []).find((x) => x.player_id === p.id &&
        x.from_club_id === other && x.to_club_id === p.club_id)
      if (!hit) continue
      found++
      const started = lu
        ? [...(lu.home?.xi ?? []), ...(lu.away?.xi ?? [])].includes(p.id as string)
        : false
      console.log(`   REUNION: ${p.name} at ${cn.get(p.club_id as string)}, left ${cn.get(other)} ` +
        `on ${String(hit.created_at).slice(0,10)} for ${hit.price}  | in the kickoff eleven: ${started}`)
    }
    if (found === 0) console.log('   no man in this fixture has left the other club')
  }
})()
