/** READ ONLY. The four inferred rows: whose are they, and can a manager see them? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const club = new Map((clubs ?? []).map(c => [c.id as string, c]))

  type Obs = { name: string; at: string }
  const obs = new Map<string, Obs[]>()
  for (let page = 0; ; page++) {
    const { data } = await db.from('match_archive')
      .select('home_club_id, home_name, away_club_id, away_name, played_at')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const a of data) for (const [id, nm] of [[a.home_club_id, a.home_name],[a.away_club_id, a.away_name]] as [string,string][]) {
      if (!id || !nm) continue
      if (!obs.has(id)) obs.set(id, [])
      obs.get(id)!.push({ name: nm, at: String(a.played_at) })
    }
    if (data.length < 1000) break
  }
  for (const l of obs.values()) l.sort((x, y) => x.at < y.at ? -1 : 1)

  const { data: tr } = await db.from('transfers')
    .select('id, player_id, created_at, transfer_type, from_club_id, from_club_name, to_club_id, to_club_name')
  const inferred: any[] = []
  for (const t of tr ?? []) {
    for (const side of ['from','to'] as const) {
      const id = (t as any)[`${side}_club_id`] as string | null
      const stored = (t as any)[`${side}_club_name`] as string | null
      if (!id) continue
      const list = obs.get(id); if (!list?.length) continue
      const before = [...list].reverse().find(o => o.at <= String(t.created_at))
      if (before) continue                       // recorded
      if (stored === club.get(id)?.name) continue // not an older name
      inferred.push({ ...t, side, id, stored })
    }
  }

  const pids = Array.from(new Set(inferred.map(i => i.player_id as string)))
  const { data: players } = await db.from('players')
    .select('id, name, club_id, squad_role, overall_rating').in('id', pids)
  const p = new Map((players ?? []).map(x => [x.id as string, x]))

  console.log(`inferred rows: ${inferred.length}\n`)
  for (const i of inferred) {
    const me = p.get(i.player_id as string)
    const where = me?.club_id ? club.get(me.club_id as string) : null
    const owner = me ? (where ? `${where.name}${where.claimed_by ? " (A MANAGER'S CLUB)" : ' (computer)'}` : 'free agent') : 'PLAYER DELETED'
    const cl = club.get(i.id)
    console.log(`${String(i.created_at).slice(0,10)} ${String(i.transfer_type).padEnd(8)} ${i.side.padEnd(4)} "${i.stored}" -> club now "${cl?.name}" ${cl?.claimed_by ? '(human)' : '(computer)'}`)
    console.log(`   player: ${me?.name ?? '(gone)'} ${me ? `[${me.squad_role}, ${me.overall_rating}]` : ''} -- now at ${owner}`)
  }
})().catch(e => { console.error(e); process.exit(1) })
