/** READ-ONLY. How many matches share a kickoff slot, and how late they start. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const since = new Date(Date.now() - 12 * 3600000).toISOString()
  const { data, error } = await supabaseAdmin
    .from('matches')
    .select('match_date, started_at, round')
    .gte('match_date', since)
    .not('started_at', 'is', null)
  if (error) throw new Error(error.message)
  const bySlot = new Map<string, number[]>()
  for (const m of data ?? []) {
    const slot = String(m.match_date)
    const d = (new Date(m.started_at as string).getTime() - new Date(slot).getTime()) / 1000
    if (!bySlot.has(slot)) bySlot.set(slot, [])
    bySlot.get(slot)!.push(d)
  }
  const sizes = new Map<number, { n: number; worst: number; late: number }>()
  for (const [, ds] of bySlot) {
    const k = ds.length
    const cur = sizes.get(k) ?? { n: 0, worst: 0, late: 0 }
    cur.n++
    cur.worst = Math.max(cur.worst, ...ds)
    cur.late += ds.filter((d) => d > 120).length
    sizes.set(k, cur)
  }
  console.log('matches sharing one kickoff minute -> how late they start\n')
  console.log('  per slot   slots   worst delay   started >2 min late')
  for (const k of [...sizes.keys()].sort((a, b) => a - b)) {
    const v = sizes.get(k)!
    console.log(`  ${String(k).padStart(8)}   ${String(v.n).padStart(5)}   ${String(Math.round(v.worst) + 's').padStart(11)}   ${String(v.late).padStart(19)}`)
  }
  console.log(`\nDEFAULT_LIMIT is 5 matches per cron run; the cron runs once a minute.`)
}
main()
