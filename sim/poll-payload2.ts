/** READ-ONLY. The REAL poll body: commentary plus the accounts the route attaches. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const kb = (s: string) => (Buffer.byteLength(s, 'utf8') / 1024).toFixed(1)

async function main() {
  const { data: live, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, commentary, engine_state')
    .eq('status', 'live')
    .limit(3)
  if (error) throw new Error(error.message)

  for (const m of live ?? []) {
    const es = m.engine_state as { events?: Record<string, unknown>[] } | null
    const evs = Array.isArray(es?.events) ? es!.events! : []
    const withSeq = evs.filter((e) => e.sequence)
    const sizes = withSeq.map((e) => Buffer.byteLength(JSON.stringify(e.sequence), 'utf8') / 1024)
    sizes.sort((a, b) => a - b)
    const commentary = Array.isArray(m.commentary) ? m.commentary : []
    const base = JSON.stringify(commentary)

    console.log(`match ${String(m.id).slice(0, 8)}  round ${m.round}`)
    console.log(`  engine_state.events        ${evs.length}, of which ${withSeq.length} carry an account`)
    if (sizes.length) {
      console.log(`  one account                median ${sizes[Math.floor(sizes.length / 2)].toFixed(1)} KB` +
        `, worst ${sizes[sizes.length - 1].toFixed(1)} KB`)
      const three = sizes.slice(-3).reduce((a, b) => a + b, 0)
      console.log(`  KEEP_LIVE = 3 of them      ${three.toFixed(1)} KB`)
      console.log(`  plus commentary            ${kb(base)} KB`)
      console.log(`  => a poll body is about    ${(Number(kb(base)) + three).toFixed(1)} KB`)
      const body = JSON.stringify({ events: commentary, seqs: withSeq.slice(-3).map((e) => e.sequence) })
      for (let w = 0; w < 50; w++) JSON.parse(body)
      const t0 = process.hrtime.bigint()
      for (let i = 0; i < 200; i++) JSON.parse(body)
      const per = Number(process.hrtime.bigint() - t0) / 1e6 / 200
      console.log(`  JSON.parse of that         ${per.toFixed(2)} ms desktop, ${(per * 6).toFixed(2)} ms at 6x`)
    } else {
      console.log('  no accounts in engine_state at all')
    }
    console.log()
  }
}
main()
