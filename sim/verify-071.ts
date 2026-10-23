/** READ ONLY. Did 071 do exactly what it said? Recompute every name from
 *  match_archive independently and compare with what is now stored. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const n = async (f: (q: any) => any) => {
  const { count } = await f(db.from('transfers').select('id', { count: 'exact', head: true }))
  return count ?? 0
}
;(async () => {
  console.log('=== counts ===')
  const total = await n((q: any) => q)
  const fromSet = await n((q: any) => q.not('from_club_id', 'is', null))
  const toSet = await n((q: any) => q.not('to_club_id', 'is', null))
  const swapSet = await n((q: any) => q.not('swap_with', 'is', null))
  const fromNamed = await n((q: any) => q.not('from_club_name', 'is', null))
  const toNamed = await n((q: any) => q.not('to_club_name', 'is', null))
  const swapNamed = await n((q: any) => q.not('swap_with_name', 'is', null))
  console.log(`rows ${total}`)
  console.log(`from: ${fromSet} with an id, ${fromNamed} named  ${fromSet === fromNamed ? 'OK' : 'MISMATCH'}`)
  console.log(`to  : ${toSet} with an id, ${toNamed} named  ${toSet === toNamed ? 'OK' : 'MISMATCH'}`)
  console.log(`swap: ${swapSet} with an id, ${swapNamed} named  ${swapSet === swapNamed ? 'OK' : 'MISMATCH'}`)

  // ---- rebuild the archive rule here, from scratch -------------------
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const today = new Map((clubs ?? []).map(c => [c.id as string, c.name as string]))
  type Obs = { name: string; at: string }
  const obs = new Map<string, Obs[]>()
  for (let page = 0; ; page++) {
    const { data } = await db.from('match_archive')
      .select('home_club_id, home_name, away_club_id, away_name, played_at')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const a of data) {
      for (const [id, nm] of [[a.home_club_id, a.home_name], [a.away_club_id, a.away_name]] as [string, string][]) {
        if (!id || !nm) continue
        if (!obs.has(id)) obs.set(id, [])
        obs.get(id)!.push({ name: nm, at: String(a.played_at) })
      }
    }
    if (data.length < 1000) break
  }
  for (const l of obs.values()) l.sort((x, y) => x.at < y.at ? -1 : 1)

  const expected = (id: string, at: string) => {
    const list = obs.get(id)
    if (!list?.length) return { name: today.get(id) ?? null, basis: 'today' }
    const before = [...list].reverse().find(o => o.at <= at)
    return before ? { name: before.name, basis: 'recorded' } : { name: list[0].name, basis: 'inferred' }
  }

  // ---- compare stored against recomputed ------------------------------
  let checked = 0, wrong = 0, recorded = 0, inferred = 0
  const differing: string[] = []
  const bad: string[] = []
  for (let page = 0; ; page++) {
    const { data } = await db.from('transfers')
      .select('id, created_at, transfer_type, from_club_id, from_club_name, to_club_id, to_club_name, swap_with, swap_with_name')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (!data?.length) break
    for (const t of data) {
      for (const side of ['from', 'to'] as const) {
        const id = (t as any)[`${side}_club_id`] as string | null
        const stored = (t as any)[`${side}_club_name`] as string | null
        if (!id) continue
        checked++
        const e = expected(id, String(t.created_at))
        if (stored !== e.name) { wrong++; bad.push(`   ${t.id} ${side}: stored "${stored}" expected "${e.name}"`) }
        if (e.name !== today.get(id)) {
          if (e.basis === 'recorded') recorded++; else inferred++
          differing.push(`   ${String(t.created_at).slice(0,10)} ${String(t.transfer_type).padEnd(8)} ${side.padEnd(4)} "${stored}" (now "${today.get(id)}") [${e.basis}]`)
        }
      }
    }
    if (data.length < 1000) break
  }
  console.log(`\n=== every stored name recomputed from the archive ===`)
  console.log(`${checked} references checked, ${wrong} disagree with an independent recomputation`)
  for (const b of bad.slice(0, 10)) console.log(b)
  console.log(`\n=== the historical names ===`)
  for (const d of differing.sort()) console.log(d)
  console.log(`recorded ${recorded}, inferred ${inferred}`)

  // ---- swap partners --------------------------------------------------
  const { data: sw } = await db.from('transfers')
    .select('swap_with, swap_with_name').not('swap_with', 'is', null)
  const ids = Array.from(new Set((sw ?? []).map(s => s.swap_with as string)))
  const pn = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await db.from('players').select('id, name').in('id', ids.slice(i, i + 100))
    for (const p of data ?? []) pn.set(p.id as string, p.name as string)
  }
  const swWrong = (sw ?? []).filter(s => s.swap_with_name !== pn.get(s.swap_with as string))
  console.log(`\nswap partners: ${(sw ?? []).length} checked, ${swWrong.length} disagree`)
})().catch(e => { console.error(e); process.exit(1) })
