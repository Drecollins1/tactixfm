import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

/**
 * Item 4, read only: does the badge the recipient sees match the table?
 * This runs the dashboard route's own query, as that route runs it, for
 * every club involved -- without writing anything.
 */
async function main() {
  const { data: fs } = await db.from('friendlies')
    .select('from_club_id, to_club_id, status, kickoff_at')
  const ids = Array.from(new Set((fs ?? []).flatMap(f => [f.from_club_id, f.to_club_id] as string[])))
  const { data: cs } = await db.from('clubs').select('id, name, claimed_by').in('id', ids)

  console.log('=== THE DASHBOARD BADGE, PER CLUB (read only) ===')
  for (const c of cs ?? []) {
    // byte for byte the dashboard route's query
    const { count } = await db.from('friendlies')
      .select('id', { count: 'exact', head: true })
      .eq('to_club_id', c.id)
      .eq('status', 'pending')
      .gt('kickoff_at', new Date().toISOString())

    // and the same thing counted straight from the rows, as a cross-check
    const mine = (fs ?? []).filter(f =>
      f.to_club_id === c.id && f.status === 'pending' &&
      new Date(f.kickoff_at as string).getTime() > Date.now())

    const agree = (count ?? 0) === mine.length
    console.log(` ${String(c.name).padEnd(18)} managed:${c.claimed_by ? 'yes' : 'no '}  ` +
      `badge shows ${count ?? 0}  rows say ${mine.length}  ${agree ? 'agree' : 'DISAGREE'}` +
      `${count ? '   -> "Friendlies (' + count + ')"' : '   -> "Friendlies" with no badge'}`)
  }
}
main()
