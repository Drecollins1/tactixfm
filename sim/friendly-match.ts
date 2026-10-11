import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
const WAT = (s: string) => new Intl.DateTimeFormat('en-GB',
  { timeZone: 'Africa/Lagos', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(s))

async function main() {
  const { data: m } = await db.from('matches').select('*').eq('is_friendly', true).maybeSingle()
  if (!m) { console.log('no friendly match'); return }
  console.log('=== THE FRIENDLY MATCH ROW, AS THE ROLLOVER WILL SEE IT ===')
  for (const k of ['id','season_id','league_id','round','match_date','status','is_friendly','stats_applied','fatigue_applied','home_score','away_score']) {
    console.log(` ${k.padEnd(16)}: ${JSON.stringify((m as Record<string, unknown>)[k])}`)
  }
  console.log(' kick-off (WAT)  :', WAT(m.match_date as string))

  let bad = 0
  const check = (what: string, ok: boolean) => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}`) }
  console.log('\n=== WILL IT SURVIVE, AND WILL IT LET THE SEASON TURN? ===')
  const { data: s } = await db.from('seasons').select('id, end_date').eq('is_active', true).maybeSingle()
  check('season_id is null, so the rollover delete cannot reach it', m.season_id === null)
  check('season_id is null, so SEASON_NOT_FINISHED cannot see it', m.season_id !== s?.id)
  /**
   * I first asserted stats_applied === true here, reasoning by analogy with
   * fatigue_applied, and it failed. The code was right and the test was
   * wrong: simulate-due FINDS live matches with stats_applied = false, so a
   * friendly born with it true would never be played at all. 054 spells out
   * where the real guarantee lives, and it is these two:
   */
  check('league_id null -> finish_matches joins through it, so no points and no coins',
    m.league_id === null)
  check('fatigue_applied true -> apply_match_fatigue declines it: no apps, goals, assists, freshness',
    m.fatigue_applied === true)
  check('stats_applied FALSE -- required, or the scheduler never plays it',
    m.stats_applied === false)
  check('is_friendly true -> out of the form dots, club morale and the home/away split',
    m.is_friendly === true)

  const { rolloverGate } = await import('../lib/seasonGate')
  const gate = rolloverGate(s!.end_date as string)
  const ko = new Date(m.match_date as string).getTime()
  check('kick-off is before the gate', ko < gate)
  console.log(`        kick-off ${new Date(ko).toISOString().slice(11,16)} UTC, gate ${new Date(gate).toISOString().slice(11,16)} UTC, ` +
    `${Math.round((gate - ko) / 60000)} minutes of room (a match needs about 10)`)

  // the badges, after the accept
  const { data: cs } = await db.from('clubs').select('id, name').not('claimed_by','is',null)
  console.log('\n=== DASHBOARD BADGES NOW ===')
  for (const c of cs ?? []) {
    const { count } = await db.from('friendlies').select('id', { count: 'exact', head: true })
      .eq('to_club_id', c.id).eq('status', 'pending').gt('kickoff_at', new Date().toISOString())
    if (count) console.log(` ${String(c.name).padEnd(18)} Friendlies (${count})`)
  }
  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
