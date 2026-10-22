/**
 * READ ONLY. Evidence about the live complete_offer, gathered from behaviour
 * because the function body itself is not reachable through PostgREST.
 *
 *   1. Were any transfers written while one of the two clubs was playing?
 *      That is what migration 050's MATCH_IN_PLAY guard exists to prevent.
 *   2. Does any club currently field fewer than eleven? That is what
 *      migration 066's protection exists to prevent.
 *   3. Can the six double-billed swap pairs be repaired from the offers
 *      table, which is where the agreed fee was recorded?
 *
 * It writes nothing.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const money = (n: number) => Number(n).toLocaleString('en-GB')

;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))

  // ---------------------------------------------------------------- 1
  const { data: tr } = await db
    .from('transfers')
    .select('id, player_id, from_club_id, to_club_id, price, transfer_type, created_at')
    .order('created_at', { ascending: false })
    .limit(600)

  const { data: ms } = await db
    .from('matches')
    .select('id, home_club_id, away_club_id, started_at, full_time_at, match_date, status')
    .not('started_at', 'is', null)
    .limit(3000)

  console.log('transfers examined', (tr ?? []).length, '| matches with a kickoff time', (ms ?? []).length)
  const windows = (ms ?? []).map((m) => ({
    clubs: [m.home_club_id as string, m.away_club_id as string],
    from: new Date(m.started_at as string).getTime(),
    to: new Date((m.full_time_at ?? m.started_at) as string).getTime(),
    id: m.id as string,
  }))

  let clashes = 0
  for (const t of tr ?? []) {
    const at = new Date(t.created_at as string).getTime()
    for (const w of windows) {
      const involved = w.clubs.includes(t.from_club_id as string) || w.clubs.includes(t.to_club_id as string)
      if (!involved) continue
      if (at < w.from || at > w.to) continue
      clashes++
      console.log(`  DURING A MATCH  ${(t.created_at as string).slice(0, 16)} ${t.transfer_type} ` +
        `${cn.get(t.from_club_id as string) ?? 'pool'} -> ${cn.get(t.to_club_id as string) ?? 'pool'}` +
        `  (match ${w.id.slice(0, 8)}, ${new Date(w.from).toISOString().slice(11, 16)}` +
        `-${new Date(w.to).toISOString().slice(11, 16)})`)
      break
    }
  }
  console.log(clashes === 0
    ? '  no transfer was written inside a match window'
    : `  ${clashes} transfers written while a club was playing`)

  // ---------------------------------------------------------------- 2
  console.log('')
  const { data: xi } = await db.from('players').select('club_id, squad_role').limit(5000)
  const count = new Map<string, number>()
  for (const p of xi ?? []) {
    if (p.squad_role !== 'Starting XI' || !p.club_id) continue
    count.set(p.club_id as string, (count.get(p.club_id as string) ?? 0) + 1)
  }
  const short = [...count.entries()].filter(([, n]) => n !== 11)
  console.log(`clubs with players: ${count.size} | with an eleven that is not 11: ${short.length}`)
  for (const [id, n] of short) console.log(`  ${cn.get(id) ?? id}: ${n}`)

  // ---------------------------------------------------------------- 3
  console.log('')
  const { data: sw } = await db
    .from('transfers')
    .select('id, player_id, from_club_id, to_club_id, price, created_at, swap_with')
    .eq('transfer_type', 'swap')
    .order('created_at', { ascending: false })
    .limit(500)
  const pairs = new Map<string, typeof sw>()
  for (const r of sw ?? []) {
    const key = [r.from_club_id, r.to_club_id].sort().join('|') + '@' + (r.created_at as string).slice(0, 16)
    pairs.set(key, [...(pairs.get(key) ?? []), r])
  }
  const broken = [...pairs.values()].filter((p) => p && p.length === 2 && p.every((r) => Number(r.price) > 0))
  console.log(`double-billed swap pairs: ${broken.length}`)

  const ids = [...new Set(broken.flatMap((p) => p!.map((r) => r.player_id as string)))]
  const { data: pl } = await db.from('players').select('id, name').in('id', ids)
  const pn = new Map((pl ?? []).map((p) => [p.id as string, p.name as string]))

  const { data: off } = await db
    .from('offers')
    .select('id, player_id, swap_player_id, fee, counter_fee, status, decided_at, from_club_id, to_club_id')
    .in('player_id', ids)
    .limit(500)

  for (const pair of broken) {
    const [a, b] = pair!
    const match = (off ?? []).find((o) =>
      ((o.player_id === a.player_id && o.swap_player_id === b.player_id) ||
       (o.player_id === b.player_id && o.swap_player_id === a.player_id)) &&
      o.status === 'accepted')
    const agreed = match ? Number(match.counter_fee ?? match.fee) : null
    console.log(`  ${pn.get(a.player_id as string)} / ${pn.get(b.player_id as string)}  ` +
      `recorded ${money(a.price as number)} on both  ->  ` +
      (match
        ? `accepted offer ${match.id.slice(0, 8)}: fee ${money(Number(match.fee))}` +
          `${match.counter_fee !== null ? `, counter ${money(Number(match.counter_fee))}` : ''}` +
          `, agreed ${money(agreed!)}, decided ${String(match.decided_at).slice(0, 16)}` +
          `, buyer ${cn.get(match.from_club_id as string)}`
        : 'NO ACCEPTED OFFER FOUND'))
  }
})()
