/** READ-ONLY. Polls until the cron clears the stale pending friendlies. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function main() {
  const started = Date.now()
  for (let i = 1; i <= 14; i++) {
    const { data, error } = await supabaseAdmin
      .from('friendlies')
      .select('id, status, kickoff_at, decided_at')
      .eq('status', 'pending')
    if (error) throw new Error(error.message)
    const n = (data ?? []).length
    const secs = Math.round((Date.now() - started) / 1000)
    console.log(`  +${String(secs).padStart(3)}s  pending: ${n}`)
    if (n === 0) {
      const { data: gone } = await supabaseAdmin
        .from('friendlies')
        .select('status, kickoff_at, decided_at')
        .eq('status', 'expired')
        .order('decided_at', { ascending: false })
        .limit(1)
      console.log('\nSWEPT by the cron, with nobody opening a page.')
      console.log(`  most recent expired row decided_at ${gone?.[0]?.decided_at}`)
      return
    }
    await sleep(20000)
  }
  console.log('\nstill pending after ~4.5 minutes -- the cron is not sweeping')
  process.exitCode = 1
}
main()
