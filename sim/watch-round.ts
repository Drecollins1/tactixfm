/**
 * READ-ONLY. Watches the first round after the rollout and reports what
 * it finds: missing passages, empty minutes, failures, odd statistics.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const ROUND = Number(process.argv[2] ?? 6)
const wat = (d: string | number) =>
  new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Ev {
  minute: number; type: string; commentary: string
  filler?: boolean; sequence?: { actions?: { kind: string }[] }
}

async function main() {
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))

  const until = Date.now() + 70 * 60 * 1000
  for (let n = 1; Date.now() < until; n++) {
    const { data, error } = await supabaseAdmin
      .from('matches')
      .select('id, status, home_score, away_score, engine_state, commentary, match_stats, home_club_id, away_club_id')
      .eq('round', ROUND)
    if (error) throw new Error(error.message)
    const all = data ?? []
    const done = all.filter((m) => m.status === 'completed')
    if (done.length < all.length) {
      console.log(`${wat(Date.now())} WAT  round ${ROUND}: ${done.length} of ${all.length} played (check ${n})`)
      await sleep(2 * 60 * 1000)
      continue
    }

    console.log(`\n${wat(Date.now())} WAT  ROUND ${ROUND} COMPLETE -- ${all.length} matches\n`)
    const BANNED = new Set(['shot', 'header', 'save', 'block', 'goal', 'wide', 'offside', 'foul'])
    let noFiller = 0, withEmpty = 0, leaked = 0, noStats = 0, decided = 0, goalsOff = 0
    let totalFiller = 0, totalReal = 0

    for (const m of all) {
      const evs = ((m.engine_state as { events?: Ev[] })?.events ?? [])
      const feed = (Array.isArray(m.commentary) ? m.commentary : []) as Ev[]
      const filler = evs.filter((e) => e.filler)
      const real = evs.filter((e) => !e.filler)
      totalFiller += filler.length
      totalReal += real.length

      const withBall = new Set(evs.filter((e) => e.sequence).map((e) => e.minute))
      const last = evs.length ? Math.max(...evs.map((e) => e.minute)) : 0
      let bare = 0
      for (let i = 1; i <= last; i++) if (!withBall.has(i)) bare++

      const name = `${nm.get(String(m.home_club_id))} v ${nm.get(String(m.away_club_id))}`
      if (filler.length === 0) { noFiller++; console.log(`  NO BACKGROUND   ${name}`) }
      if (bare > 0) { withEmpty++; console.log(`  ${bare} EMPTY MINUTES  ${name}`) }
      if (feed.some((e) => e.filler)) { leaked++; console.log(`  FILLER IN FEED  ${name}`) }
      if (!m.match_stats || Object.keys(m.match_stats).length === 0) { noStats++; console.log(`  NO STATS        ${name}`) }
      if (filler.some((e) => (e.sequence?.actions ?? []).some((a) => BANNED.has(a.kind)))) {
        decided++; console.log(`  BACKGROUND DECIDED SOMETHING  ${name}`)
      }
      const goals = real.filter((e) => ['goal', 'own_goal', 'penalty_goal'].includes(e.type)).length
      if (goals !== Number(m.home_score ?? 0) + Number(m.away_score ?? 0)) {
        goalsOff++
        console.log(`  SCORE MISMATCH  ${name}: ${goals} goal events, ${m.home_score}-${m.away_score}`)
      }
    }

    console.log(`\n  matches without background football : ${noFiller}`)
    console.log(`  matches with an empty minute        : ${withEmpty}`)
    console.log(`  matches leaking filler into the feed: ${leaked}`)
    console.log(`  matches missing statistics          : ${noStats}`)
    console.log(`  background deciding something       : ${decided}`)
    console.log(`  score not matching the goals        : ${goalsOff}`)
    console.log(`\n  ${totalReal} real events, ${totalFiller} background` +
      `  (${(totalFiller / all.length).toFixed(0)} a match)`)

    const { data: alert } = await supabaseAdmin
      .from('alerts').select('kind, last_title, last_body, last_seen, seen, times')
      .eq('kind', 'match-failed').maybeSingle()
    console.log(`\n  match-failed alerts: ${alert ? `seen ${alert.seen}, last ${wat(String(alert.last_seen))} WAT` : 'none ever'}`)
    if (alert?.last_body) console.log(`    ${String(alert.last_body).slice(0, 160)}`)

    const clean = noFiller + withEmpty + leaked + noStats + decided + goalsOff === 0
    console.log(clean ? '\n  CLEAN ROUND' : '\n  SOMETHING TO LOOK AT')
    return
  }
  console.log('gave up waiting')
}
main()
