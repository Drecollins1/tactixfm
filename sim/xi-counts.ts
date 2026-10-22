/**
 * READ ONLY. How many men each club has in its eleven.
 *
 * The first attempt at this asked for every player in one request and
 * believed the answer. PostgREST caps a response at 1,000 rows, so two
 * thirds of the game were missing and most clubs looked short. This pages
 * through properly and says how many rows it actually read.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { count: total } = await db.from('players').select('id', { count: 'exact', head: true })
  type Row = { club_id: string | null; squad_role: string | null }
  const rows: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('players')
      .select('club_id, squad_role').order('id').range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as unknown as Row[]))
    if (!data || data.length < 1000) break
  }
  console.log(`players in the table: ${total} | rows read: ${rows.length}`)
  if (rows.length !== total) { console.log('INCOMPLETE READ — not reporting counts'); return }

  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c]))

  const xi = new Map<string, number>()
  const squad = new Map<string, number>()
  for (const p of rows) {
    if (!p.club_id) continue
    squad.set(p.club_id, (squad.get(p.club_id) ?? 0) + 1)
    if (p.squad_role === 'Starting XI') xi.set(p.club_id, (xi.get(p.club_id) ?? 0) + 1)
  }
  const bad = [...squad.keys()].filter((id) => (xi.get(id) ?? 0) !== 11)
  console.log(`clubs holding players: ${squad.size} | eleven is not 11: ${bad.length}`)
  for (const id of bad) {
    const c = cn.get(id)
    console.log(`  ${(c?.name ?? id).padEnd(24)} xi ${xi.get(id) ?? 0}  squad ${squad.get(id)}` +
      `${c?.claimed_by ? '  [managed]' : ''}`)
  }
})()
