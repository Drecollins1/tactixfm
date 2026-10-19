/**
 * READ-ONLY. Da Newbreed FC v Jos United: did it get the background
 * football, and did anything else move that should not have?
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const MINE = '3eba1a72-cf40-41ff-b7ad-aa8f10145208'
const wat = (d: string) =>
  new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)

interface Ev {
  minute: number; type: string; team: string | null; player: string | null
  commentary: string; filler?: boolean; sequence?: { actions?: { kind: string }[] }
}

async function main() {
  const { data: m, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, started_at, full_time_at, home_score, away_score, engine_state, commentary, match_stats, subs_used, home_club_id, away_club_id')
    .eq('id', MINE).maybeSingle()
  if (error) throw new Error(error.message)
  if (!m) { console.log('match not found'); return }

  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const stored = ((m.engine_state as { events?: Ev[] })?.events ?? [])
  const feed = (Array.isArray(m.commentary) ? m.commentary : []) as Ev[]

  let bad = 0
  const ok = (w: string, pass: boolean, d = '') => { if (!pass) bad++; console.log(`  ${pass ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

  console.log(`${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`)
  console.log(`round ${m.round}, ${m.status}, ${m.home_score}-${m.away_score}`)
  console.log(`kicked off ${m.started_at ? wat(m.started_at as string) : 'never'}` +
    ` (due ${wat(m.match_date as string)})\n`)

  console.log('=== 1. THE BACKGROUND FOOTBALL ===')
  const filler = stored.filter((e) => e.filler)
  const real = stored.filter((e) => !e.filler)
  const withBall = new Set(stored.filter((e) => e.sequence).map((e) => e.minute))
  const last = stored.length ? Math.max(...stored.map((e) => e.minute)) : 0
  let bare = 0
  for (let i = 1; i <= last; i++) if (!withBall.has(i)) bare++
  ok('background passages were written', filler.length > 0, `${filler.length} of ${stored.length} events`)
  ok('every minute has football', bare === 0, `${bare} empty of ${last}`)
  const BANNED = new Set(['shot', 'header', 'save', 'block', 'goal', 'wide', 'offside', 'foul'])
  ok('no background passage decides anything',
    filler.every((e) => (e.sequence?.actions ?? []).every((a) => !BANNED.has(a.kind))))

  console.log('\n=== 2. NOTHING ELSE MOVED ===')
  ok('the commentary column holds no background',
    feed.every((e) => !e.filler), `${feed.filter((e) => e.filler).length} leaked`)
  ok('every commentary line has text',
    feed.every((e) => typeof e.commentary === 'string' && e.commentary.length > 0))
  ok('the feed matches the real events', feed.length === real.length,
    `${feed.length} in the feed, ${real.length} real in engine_state`)

  const goals = real.filter((e) => ['goal', 'own_goal', 'penalty_goal'].includes(e.type))
  ok('the score matches the goals narrated',
    goals.length === Number(m.home_score ?? 0) + Number(m.away_score ?? 0),
    `${goals.length} goal events, score ${m.home_score}-${m.away_score}`)

  const st = (m.match_stats ?? {}) as Record<string, Record<string, number>>
  const shots = (st.home?.shots ?? 0) + (st.away?.shots ?? 0)
  const cards = (st.home?.yellowCards ?? 0) + (st.away?.yellowCards ?? 0)
  ok('statistics are present', Object.keys(st).length > 0,
    `shots ${shots}, cards ${cards}, corners ${(st.home?.corners ?? 0) + (st.away?.corners ?? 0)}`)
  const shotEvents = real.filter((e) => String(e.type).startsWith('shot') || e.type === 'goal').length
  ok('shots in the stats are not inflated by background', shots >= shotEvents - 2 && shots <= shotEvents + 40,
    `${shots} in stats, ${shotEvents} shot-ish events`)

  const subs = (m.subs_used ?? {}) as Record<string, number>
  const subEvents = real.filter((e) => e.type === 'substitution').length
  ok('substitutions are recorded', subEvents === (Number(subs.home ?? 0) + Number(subs.away ?? 0)),
    `${subEvents} events, subs_used ${JSON.stringify(subs)}`)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
  process.exitCode = bad === 0 ? 0 : 1
}
main()
