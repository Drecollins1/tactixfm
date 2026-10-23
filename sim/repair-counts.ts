/** READ ONLY. Exact counts, so the 1000-row cap cannot lie to me again. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const n = async (f: (q: any) => any) => {
  const { count, error } = await f(db.from('transfers').select('id', { count: 'exact', head: true }))
  if (error) throw error
  return count ?? 0
}
;(async () => {
  const total = await n((q: any) => q)
  const from = await n((q: any) => q.not('from_club_id', 'is', null))
  const to = await n((q: any) => q.not('to_club_id', 'is', null))
  const swap = await n((q: any) => q.not('swap_with', 'is', null))
  console.log(`transfers rows: ${total}`)
  console.log(`  from_club_id set: ${from}`)
  console.log(`  to_club_id set  : ${to}`)
  console.log(`  swap_with set   : ${swap}`)

  // already-broken rows: a swap always has a club at BOTH ends when written,
  // so a null end on a swap row is a club that has already gone.
  const brokenFrom = await n((q: any) => q.eq('transfer_type', 'swap').is('from_club_id', null))
  const brokenTo = await n((q: any) => q.eq('transfer_type', 'swap').is('to_club_id', null))
  const brokenSwap = await n((q: any) => q.eq('transfer_type', 'swap').is('swap_with', null))
  console.log(`  swap rows already missing a club: from ${brokenFrom}, to ${brokenTo}, partner ${brokenSwap}`)

  // every club id named anywhere in transfers, paged properly
  const ids = new Set<string>()
  const partners = new Set<string>()
  for (let page = 0; ; page++) {
    const { data, error } = await db.from('transfers')
      .select('from_club_id, to_club_id, swap_with')
      .order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw error
    if (!data?.length) break
    for (const t of data) {
      for (const c of [t.from_club_id, t.to_club_id]) if (c) ids.add(c as string)
      if (t.swap_with) partners.add(t.swap_with as string)
    }
    if (data.length < 1000) break
  }
  console.log(`\nclub ids named in transfers: ${ids.size} | swap partners named: ${partners.size}`)

  const { data: clubs } = await db.from('clubs').select('id, claimed_by').limit(2000)
  const alive = new Map((clubs ?? []).map(c => [c.id as string, c.claimed_by]))
  const dangling = [...ids].filter(i => !alive.has(i))
  const computer = [...ids].filter(i => alive.has(i) && !alive.get(i))
  console.log(`  of those, already gone: ${dangling.length}`)
  console.log(`  alive but computer-run (deletable at the rollover): ${computer.length}`)

  // are the 30 partners still alive? (a partner at a deleted club is deleted too)
  const list = [...partners]
  let partnersAlive = 0
  for (let i = 0; i < list.length; i += 100) {
    const { data } = await db.from('players').select('id').in('id', list.slice(i, i + 100))
    partnersAlive += data?.length ?? 0
  }
  console.log(`  swap partners still alive: ${partnersAlive} of ${list.length}`)
})().catch(e => { console.error(e); process.exit(1) })
