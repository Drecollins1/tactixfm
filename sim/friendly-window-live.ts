/** READ-ONLY. What the new rule answers for the real active season. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
import { friendlyWindow, rolloverGate, MATCH_ROOM_MS } from '../lib/seasonGate'

const WAT = (ms: number) =>
  new Date(ms + 3600000).toISOString().replace('T', ' ').slice(0, 16) + ' WAT'
const DOW = (ms: number) =>
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ms + 3600000).getUTCDay()]
const when = (ms: number) => `${DOW(ms)} ${WAT(ms)}`

async function main() {
  const { data: season, error: e1 } = await supabaseAdmin
    .from('seasons')
    .select('id, season_number, start_date, end_date, is_active')
    .eq('is_active', true)
    .maybeSingle()
  if (e1) throw new Error(e1.message)
  if (!season) throw new Error('no active season')

  console.log(`active season ${season.season_number}   ends ${season.end_date}`)

  const { data: first, error: e2 } = await supabaseAdmin
    .from('matches')
    .select('match_date, round, status')
    .eq('season_id', season.id)
    .not('league_id', 'is', null)
    .order('match_date', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (e2) throw new Error(e2.message)

  const { data: last, error: e3 } = await supabaseAdmin
    .from('matches')
    .select('match_date, round, status')
    .eq('season_id', season.id)
    .not('league_id', 'is', null)
    .order('match_date', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (e3) throw new Error(e3.message)

  const firstMs = first?.match_date ? new Date(first.match_date as string).getTime() : null
  const lastMs = last?.match_date ? new Date(last.match_date as string).getTime() : null
  console.log(`first competitive fixture   ${firstMs ? when(firstMs) : 'none'}  (round ${first?.round})`)
  console.log(`last  competitive fixture   ${lastMs ? when(lastMs) : 'none'}  (round ${last?.round}, ${last?.status})`)

  const gate = rolloverGate(season.end_date as string)
  console.log(`rollover gate               ${when(gate)}`)
  console.log(`friendlies must kick off by ${when(gate - MATCH_ROOM_MS)}`)

  const now = Date.now()
  console.log(`\nnow                         ${when(now)}`)

  const after = friendlyWindow({ endDate: season.end_date as string, lastKickoff: lastMs, now })
  const before = friendlyWindow({ endDate: season.end_date as string, lastKickoff: firstMs, now })

  console.log(`\nOLD rule (bound by FIRST fixture): ${before.open ? 'OPEN' : 'shut'}${before.why ? '  ' + before.why : ''}`)
  console.log(`NEW rule (bound by LAST  fixture): ${after.open ? 'OPEN' : 'shut'}${after.why ? '  ' + after.why : ''}`)
  if (after.opensAt) console.log(`  the page will say they open at ${when(after.opensAt)}`)
  if (!after.open && after.opensAt) {
    const hrs = ((after.opensAt - now) / 3600000).toFixed(1)
    const win = ((gate - MATCH_ROOM_MS - after.opensAt) / 3600000).toFixed(1)
    console.log(`  that is ${hrs}h away, and the window will then be ${win}h long`)
  }

  // is any friendly currently arranged that the new rule would have refused?
  const { data: fs, error: e4 } = await supabaseAdmin
    .from('friendlies')
    .select('id, status, kickoff_at, created_at')
    .in('status', ['pending', 'accepted'])
  if (e4) throw new Error(e4.message)
  console.log(`\nfriendlies currently pending or accepted: ${(fs ?? []).length}`)
  for (const f of fs ?? []) {
    const k = new Date(f.kickoff_at as string).getTime()
    console.log(`  ${f.status}  kickoff ${when(k)}  ${lastMs !== null && k < lastMs ? '<-- the new rule would refuse this' : 'allowed'}`)
  }
}
main()
