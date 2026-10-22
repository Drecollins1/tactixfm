/**
 * READ ONLY. Was any transfer written while one of its two clubs was playing?
 *
 * That is exactly what migration 050's MATCH_IN_PLAY guard exists to prevent,
 * and migration 066 appears to have dropped it. The function body cannot be
 * read through PostgREST, so this looks for the footprint instead.
 *
 * Pages every table: PostgREST caps a response at 1,000 rows, and a truncated
 * read here would look like "no clashes found", which is the wrong answer in
 * the most reassuring possible form.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

async function all<T>(table: string, cols: string, order = 'id'): Promise<T[]> {
  const { count } = await db.from(table).select('id', { count: 'exact', head: true })
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).order(order).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...(data ?? []) as T[])
    if (!data || data.length < 1000) break
  }
  if (out.length !== count) throw new Error(`${table}: read ${out.length} of ${count}`)
  console.log(`${table}: ${out.length} rows read of ${count}`)
  return out
}

;(async () => {
  const clubs = await all<{ id: string; name: string }>('clubs', 'id, name')
  const cn = new Map(clubs.map((c) => [c.id, c.name]))
  const tr = await all<{ id: string; from_club_id: string | null; to_club_id: string | null;
    price: number; transfer_type: string; created_at: string }>(
    'transfers', 'id, from_club_id, to_club_id, price, transfer_type, created_at')
  const ms = await all<{ id: string; home_club_id: string; away_club_id: string;
    started_at: string | null; full_time_at: string | null; status: string }>(
    'matches', 'id, home_club_id, away_club_id, started_at, full_time_at, status')

  const windows = ms
    .filter((m) => m.started_at)
    .map((m) => ({
      id: m.id,
      clubs: [m.home_club_id, m.away_club_id],
      from: new Date(m.started_at as string).getTime(),
      to: new Date((m.full_time_at ?? m.started_at) as string).getTime(),
    }))
  console.log(`matches with a recorded kickoff: ${windows.length}`)
  console.log('')

  let clashes = 0
  for (const t of tr) {
    const at = new Date(t.created_at).getTime()
    for (const w of windows) {
      if (!(w.clubs.includes(t.from_club_id ?? '') || w.clubs.includes(t.to_club_id ?? ''))) continue
      if (at < w.from || at > w.to) continue
      clashes++
      console.log(`  WHILE PLAYING  ${t.created_at.slice(0, 16)}  ${t.transfer_type.padEnd(7)} ` +
        `${(cn.get(t.from_club_id ?? '') ?? 'pool').padEnd(18)} -> ` +
        `${(cn.get(t.to_club_id ?? '') ?? 'pool').padEnd(18)}  kickoff ` +
        `${new Date(w.from).toISOString().slice(11, 16)} full time ` +
        `${new Date(w.to).toISOString().slice(11, 16)}`)
      break
    }
  }
  console.log('')
  console.log(clashes === 0
    ? 'No transfer was written inside a match window.'
    : `${clashes} transfers were written while one of the clubs was playing.`)
})()
