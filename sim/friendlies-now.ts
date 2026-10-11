import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const WAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos', weekday: 'short', hour: '2-digit', minute: '2-digit',
})

async function main() {
  const { data: fs } = await db.from('friendlies')
    .select('id, from_club_id, to_club_id, status, kickoff_at, match_id, created_at')
    .order('created_at', { ascending: true })
  const ids = Array.from(new Set((fs ?? []).flatMap(f => [f.from_club_id, f.to_club_id] as string[])))
  const names = new Map<string, string>()
  if (ids.length) {
    const { data: cs } = await db.from('clubs').select('id, name, claimed_by').in('id', ids)
    for (const c of cs ?? []) names.set(c.id as string, c.name as string)
  }

  console.log('=== EVERY FRIENDLY IN THE DATABASE (read only) ===')
  for (const f of fs ?? []) {
    console.log(` ${String(f.status).padEnd(10)} ${WAT.format(new Date(f.kickoff_at as string))}  ` +
      `${names.get(f.from_club_id as string)}  ->  ${names.get(f.to_club_id as string)}` +
      `${f.match_id ? '   match ' + String(f.match_id).slice(0, 8) : ''}`)
  }
  console.log(' total:', (fs ?? []).length)

  // the clash, stated plainly
  const live = (fs ?? []).filter(f => f.status === 'pending' || f.status === 'accepted')
  const bySlot = new Map<string, number>()
  for (const f of live) {
    const k = `${f.from_club_id}@${f.kickoff_at}`
    bySlot.set(k, (bySlot.get(k) ?? 0) + 1)
  }
  const doubled = [...bySlot.entries()].filter(([, n]) => n > 1)
  console.log('\n clubs with more than one live challenge at the same minute:', doubled.length)
  for (const [k, n] of doubled) {
    console.log('   ', names.get(k.split('@')[0]), 'x' + n, WAT.format(new Date(k.split('@')[1])))
  }

  const { data: fm } = await db.from('matches')
    .select('id, home_club_id, away_club_id, match_date, status')
    .eq('is_friendly', true)
  console.log('\n friendly MATCHES so far:', (fm ?? []).length)
  for (const m of fm ?? []) {
    console.log('   ', WAT.format(new Date(m.match_date as string)), m.status,
      names.get(m.home_club_id as string), 'v', names.get(m.away_club_id as string))
  }
}
main()
