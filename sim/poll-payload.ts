/**
 * HOW MUCH JSON THE PHONE PARSES EVERY TWO SECONDS.
 *
 * The poll's cost is not one thing, and I am not going to guess which
 * part of it matters. This measures the part that can be measured
 * without a browser: the size of the body /api/match returns, against
 * REAL live matches, and what parsing it costs.
 *
 * Read-only. It reads the same rows the route reads; it calls nothing
 * and writes nothing.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const kb = (s: string) => (Buffer.byteLength(s, 'utf8') / 1024).toFixed(1)

async function main() {
  const { data: live, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, home_club_id, away_club_id, commentary, engine_state, started_at')
    .eq('status', 'live')
    .limit(4)
  if (error) throw new Error(error.message)
  console.log(`live matches found: ${(live ?? []).length}\n`)

  for (const m of live ?? []) {
    const commentary = Array.isArray(m.commentary) ? m.commentary : []
    const withSeq = commentary.filter((e: Record<string, unknown>) => e.sequence)
    const whole = JSON.stringify(commentary)
    const noSeq = JSON.stringify(
      commentary.map((e: Record<string, unknown>) => { const c = { ...e }; delete c.sequence; return c }),
    )
    const engine = JSON.stringify(m.engine_state ?? null)

    console.log(`match ${String(m.id).slice(0, 8)}  round ${m.round}`)
    console.log(`  events so far            ${commentary.length}  (${withSeq.length} carry a Stage 2 account)`)
    console.log(`  commentary WITH accounts ${kb(whole)} KB   <- what a poll ships`)
    console.log(`  commentary without them  ${kb(noSeq)} KB`)
    console.log(`  the accounts alone       ${(Number(kb(whole)) - Number(kb(noSeq))).toFixed(1)} KB`)
    console.log(`  engine_state (not sent)  ${kb(engine)} KB`)

    // what JSON.parse of that body actually costs, measured
    const body = whole
    for (let w = 0; w < 50; w++) JSON.parse(body)
    const t0 = process.hrtime.bigint()
    const N = 200
    for (let i = 0; i < N; i++) JSON.parse(body)
    const per = Number(process.hrtime.bigint() - t0) / 1e6 / N
    console.log(`  JSON.parse of it         ${per.toFixed(2)} ms on this desktop` +
      `   (${(per * 3).toFixed(1)} ms at 3x, ${(per * 6).toFixed(1)} ms at 6x)`)
    console.log()
  }

  // and how it grows: a full match is 90 minutes of events
  const done = await supabaseAdmin
    .from('matches')
    .select('commentary')
    .eq('status', 'completed')
    .order('match_date', { ascending: false })
    .limit(3)
  console.log('for comparison, the last few COMPLETED matches (a full 90 minutes):')
  for (const m of done.data ?? []) {
    const c = Array.isArray(m.commentary) ? m.commentary : []
    const s = JSON.stringify(c)
    const withSeq = c.filter((e: Record<string, unknown>) => e.sequence).length
    for (let w = 0; w < 20; w++) JSON.parse(s)
    const t0 = process.hrtime.bigint()
    for (let i = 0; i < 100; i++) JSON.parse(s)
    const per = Number(process.hrtime.bigint() - t0) / 1e6 / 100
    console.log(`  ${String(c.length).padStart(3)} events, ${String(withSeq).padStart(3)} with accounts` +
      `  ->  ${kb(s).padStart(7)} KB   parse ${per.toFixed(2)} ms  (${(per * 6).toFixed(1)} ms at 6x)`)
  }
}
main()
