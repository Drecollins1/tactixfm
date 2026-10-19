/**
 * READ-ONLY. Did the trial match get background football, and did
 * nothing else?
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const TRIAL = 'd823af14-acfa-4f99-992d-d2207f40c93c'
const wat = (d: string) =>
  new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)

interface Ev { minute: number; type: string; filler?: boolean; sequence?: unknown }

function tally(state: unknown) {
  const evs = ((state as { events?: Ev[] })?.events ?? [])
  const filler = evs.filter((e) => e.filler)
  const real = evs.filter((e) => !e.filler)
  const withFootball = new Set(evs.filter((e) => e.sequence).map((e) => e.minute))
  const last = evs.length ? Math.max(...evs.map((e) => e.minute)) : 0
  let bare = 0
  for (let m = 1; m <= last; m++) if (!withFootball.has(m)) bare++
  return { total: evs.length, filler: filler.length, real: real.length, bare, last }
}

async function main() {
  const { data: t, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, started_at, home_score, away_score, engine_state, home_club_id, away_club_id, league_id')
    .eq('id', TRIAL).maybeSingle()
  if (error) throw new Error(error.message)
  if (!t) { console.log('the trial match is gone'); return }

  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name, claimed_by')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))

  console.log('=== THE TRIAL MATCH ===')
  console.log(`  ${nm.get(String(t.home_club_id))} v ${nm.get(String(t.away_club_id))}`)
  console.log(`  kickoff ${wat(t.match_date as string)} WAT, started ${t.started_at ? wat(t.started_at as string) : 'not yet'}`)
  console.log(`  status ${t.status}, score ${t.home_score ?? '-'}-${t.away_score ?? '-'}`)
  const a = tally(t.engine_state)
  console.log(`  events ${a.total}: ${a.real} real, ${a.filler} BACKGROUND`)
  console.log(`  minutes with no football at all: ${a.bare} of ${a.last}`)

  console.log('\n=== EVERY OTHER MATCH IN ROUND 1 ===')
  const { data: others, error: e2 } = await supabaseAdmin
    .from('matches')
    .select('id, status, engine_state, home_club_id, away_club_id')
    .eq('round', t.round).neq('id', TRIAL).limit(60)
  if (e2) throw new Error(e2.message)

  let clean = 0, dirty = 0, unplayed = 0
  for (const m of others ?? []) {
    const b = tally(m.engine_state)
    if (b.total === 0) { unplayed++; continue }
    if (b.filler === 0) clean++
    else {
      dirty++
      console.log(`  LEAK  ${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}` +
        `  ${b.filler} background events`)
    }
  }
  console.log(`  ${clean} played with NO background football`)
  console.log(`  ${dirty} played WITH background football (should be 0)`)
  console.log(`  ${unplayed} not played yet`)

  console.log(dirty === 0 && a.filler > 0
    ? '\nPASS: the gate held -- only the named match got it'
    : a.filler === 0
      ? '\nthe trial match has no background football yet'
      : '\nFAIL: it leaked')
}
main()
