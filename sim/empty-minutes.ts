/** READ-ONLY. How many minutes produce no football, and what filler would cost. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: ms, error } = await supabaseAdmin
    .from('matches').select('id, round, engine_state')
    .eq('status', 'completed').not('engine_state', 'is', null)
    .order('match_date', { ascending: false }).limit(6)
  if (error) throw new Error(error.message)

  let totEmpty = 0, totMin = 0, n = 0
  const seqKb: number[] = []
  for (const m of ms ?? []) {
    const evs = ((m.engine_state as { events?: Record<string, unknown>[] })?.events ?? [])
    if (!evs.length) continue
    n++
    const busy = new Set(evs.map((e) => Number(e.minute)))
    const withFootball = new Set(evs.filter((e) => e.sequence).map((e) => Number(e.minute)))
    const last = Math.max(...[...busy])
    let empty = 0, noFootball = 0
    for (let i = 1; i <= last; i++) {
      if (!busy.has(i)) empty++
      if (!withFootball.has(i)) noFootball++
    }
    totEmpty += empty; totMin += last
    for (const e of evs) if (e.sequence) seqKb.push(Buffer.byteLength(JSON.stringify(e.sequence), 'utf8') / 1024)
    console.log(`round ${m.round}: ${evs.length} events over ${last} minutes` +
      `  |  ${empty} minutes with NO event  |  ${noFootball} with no football`)
  }
  seqKb.sort((a, b) => a - b)
  const med = seqKb[Math.floor(seqKb.length / 2)]
  console.log(`\nacross ${n} matches: ${totEmpty} of ${totMin} minutes have no event at all` +
    `  (${Math.round(100 * totEmpty / totMin)}%)`)
  console.log(`median account size ${med.toFixed(2)} KB`)
  const perMatch = Math.round(totEmpty / n)
  console.log(`\nIF every empty minute got one filler passage:`)
  console.log(`  about ${perMatch} extra passages a match`)
  console.log(`  engine_state grows by roughly ${(perMatch * med).toFixed(0)} KB`)
  console.log(`  a live poll ships at most KEEP_LIVE = 3 accounts, so the poll body`)
  console.log(`  would stay about the same size -- only more often non-empty`)
}
main()
