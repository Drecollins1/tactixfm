/** READ-ONLY. Where does the football stop in a real match? */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: clubs } = await supabaseAdmin.from('clubs').select('id, name')
  const nm = new Map((clubs ?? []).map((c) => [String(c.id), String(c.name)]))
  const mine = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!
  const { data: m, error } = await supabaseAdmin
    .from('matches')
    .select('id, round, status, match_date, engine_state, commentary')
    .or(`home_club_id.eq.${mine.id},away_club_id.eq.${mine.id}`)
    .eq('round', 25)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!m) return console.log('round 25 not found')

  const es = m.engine_state as { events?: Record<string, unknown>[] } | null
  const evs = Array.isArray(es?.events) ? es!.events! : []
  console.log(`round ${m.round}, ${m.status}, ${evs.length} events in engine_state\n`)

  let noSeq = 0
  const gaps: { from: number; to: number; gap: number; type: string; seq: boolean }[] = []
  let prev: number | null = null
  for (const e of evs) {
    const min = Number(e.minute)
    const hasSeq = Boolean(e.sequence)
    if (!hasSeq) noSeq++
    if (prev !== null && min - prev >= 2) {
      gaps.push({ from: prev, to: min, gap: min - prev, type: String(e.type), seq: hasSeq })
    }
    prev = min
  }
  console.log(`events with NO football account: ${noSeq} of ${evs.length}`)
  const types = new Map<string, number>()
  for (const e of evs) if (!e.sequence) types.set(String(e.type), (types.get(String(e.type)) ?? 0) + 1)
  console.log('their types:', Object.fromEntries([...types].sort((a, b) => b[1] - a[1])))

  console.log(`\ngaps of 2+ match minutes between consecutive events: ${gaps.length}`)
  gaps.sort((a, b) => b.gap - a.gap)
  for (const g of gaps.slice(0, 10)) {
    console.log(`  ${String(g.from).padStart(2)}' -> ${String(g.to).padStart(2)}'   ${g.gap} minutes` +
      ` = ${g.gap * 4}s of real time with nothing new   (next is ${g.type}${g.seq ? '' : ', no account'})`)
  }
  const total = gaps.reduce((s, g) => s + g.gap, 0)
  console.log(`\ntotal match minutes inside a 2+ gap: ${total} of 90  (${Math.round(100 * total / 90)}%)`)
  console.log(`that is ${total * 4} seconds of a ~400s match with no new moment`)

  // what the 25' event looks like
  const e25 = evs.find((e) => Number(e.minute) === 25)
  if (e25) console.log(`\nthe 25' event: type=${e25.type}, account=${e25.sequence ? 'yes' : 'NO'}`)
  console.log(`commentary: ${String((e25 as Record<string, string>)?.commentary ?? '').slice(0, 90)}`)
}
main()
