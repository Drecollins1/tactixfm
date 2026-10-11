import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { rolloverGate, latestFriendlyKickoff } from '../lib/seasonGate'

const WAT = (ms: number) => new Date(ms + 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' WAT'

async function main() {
  const { data: s } = await db.from('seasons')
    .select('id, season_number, end_date').eq('is_active', true).maybeSingle()
  const { data: first } = await db.from('matches')
    .select('match_date').eq('season_id', s!.id).order('match_date').limit(1).maybeSingle()

  const gate = rolloverGate(s!.end_date as string)
  const deadline = latestFriendlyKickoff(s!.end_date as string)
  const firstKick = new Date(first!.match_date as string).getTime()

  console.log('=== WHAT THE PAGE IS COMPUTING RIGHT NOW ===')
  console.log(`  active season          : ${s!.season_number}`)
  console.log(`  its end_date           : ${s!.end_date}`)
  console.log(`  rollover gate          : ${WAT(gate)}`)
  console.log(`  deadline it offers     : ${WAT(deadline)}   <- a WEEK away`)
  console.log(`  first competitive kick : ${WAT(firstKick)}`)
  console.log(`  now                    : ${WAT(Date.now())}`)
  console.log(`  season under way?      : ${Date.now() >= firstKick}`)

  console.log('\n=== WHAT THE RULES SAY IT SHOULD BE ===')
  const twoHours = firstKick - 2 * 60 * 60 * 1000
  const BUFFER = 15 * 60 * 1000
  console.log(`  rule A, rollover gate        : ${WAT(gate)}`)
  console.log(`  rule B, first fixture - 2h   : ${WAT(twoHours)}`)
  console.log(`  earlier of the two, -15 min  : ${WAT(Math.min(gate, twoHours) - BUFFER)}`)
  console.log(`  and friendlies are CLOSED until the season is under way (${WAT(firstKick)})`)

  console.log('\n=== DO ANY EXISTING FRIENDLIES VIOLATE IT? ===')
  const { data: fs } = await db.from('friendlies')
    .select('id, from_club_id, to_club_id, status, kickoff_at, match_id')
  const { data: cs } = await db.from('clubs').select('id, name')
  const n = new Map((cs ?? []).map(c => [c.id as string, c.name as string]))
  for (const f of fs ?? []) {
    const k = new Date(f.kickoff_at as string).getTime()
    const live = f.status === 'pending' || f.status === 'accepted'
    const bad = live && (k < firstKick) && k > Date.now()
    console.log(`  ${String(f.status).padEnd(10)} ${WAT(k)}  ${n.get(f.from_club_id as string)} -> ` +
      `${n.get(f.to_club_id as string)}${bad ? '   <-- WOULD VIOLATE' : ''}`)
  }
  const live = (fs ?? []).filter(f => f.status === 'pending' || f.status === 'accepted')
  console.log(`\n  live friendlies (pending or accepted): ${live.length}`)
}
main()
