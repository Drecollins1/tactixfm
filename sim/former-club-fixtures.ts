/**
 * READ ONLY. Exactly what the proposed pre-match derivation would compute,
 * run against the live game so the design can be judged on real stories
 * rather than invented ones. It writes nothing.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const name = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))

  const { data: fx } = await db
    .from('matches')
    .select('id, round, match_date, status, home_club_id, away_club_id')
    .gte('match_date', new Date(Date.now() - 3 * 3600_000).toISOString())
    .order('match_date', { ascending: true })
    .limit(200)

  const { data: moves } = await db
    .from('transfers')
    .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at')
    .not('from_club_id', 'is', null)
    .limit(5000)

  const pastClubs = new Map<string, { club: string; at: string; fee: number; kind: string }[]>()
  for (const m of moves ?? []) {
    const list = pastClubs.get(m.player_id as string) ?? []
    list.push({ club: m.from_club_id as string, at: m.created_at as string,
                fee: Number(m.price ?? 0), kind: m.transfer_type as string })
    pastClubs.set(m.player_id as string, list)
  }

  const { data: players } = await db
    .from('players')
    .select('id, name, club_id, overall_rating, squad_role, position')
    .in('id', [...pastClubs.keys()])
  const byId = new Map((players ?? []).map((p) => [p.id as string, p]))

  let stories = 0
  for (const f of fx ?? []) {
    const sides = [f.home_club_id as string, f.away_club_id as string]
    const lines: string[] = []
    for (const [pid, past] of pastClubs) {
      const p = byId.get(pid)
      if (!p?.club_id) continue
      if (!sides.includes(p.club_id as string)) continue
      const other = sides.find((s) => s !== p.club_id)!
      const hit = past.find((x) => x.club === other && x.club !== p.club_id)
      if (!hit) continue
      lines.push(`      ${p.name} (${p.overall_rating} ${p.position}, ${p.squad_role})` +
        ` — left ${name.get(other)} on ${hit.at.slice(0, 10)}` +
        (hit.fee > 0 ? ` for ${hit.fee.toLocaleString('en-GB')} coins` : ` (${hit.kind})`))
    }
    if (lines.length === 0) continue
    stories++
    console.log(`  r${f.round} ${f.match_date.slice(0, 16).replace('T', ' ')} ${f.status}  ` +
      `${name.get(f.home_club_id as string)} v ${name.get(f.away_club_id as string)}`)
    for (const l of lines) console.log(l)
  }
  console.log('')
  console.log(`${stories} of ${(fx ?? []).length} upcoming/recent fixtures carry a former-club story.`)
})()
