/**
 * READ ONLY. Why does every row on Buy say "Free agent"?
 *
 *   npx --yes tsx sim/why-free-agent.ts
 *
 * Traces three men end to end: what the database says they belong to, what
 * market_pool returns for them, what the route would send, and what
 * arrivalLine() then prints. It writes nothing.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { arrivalLine } from '../lib/playerHistory'
import type { Move } from '../lib/playerHistory'

const TRACE = ['L. Afolabi', 'W. Diallo', 'B. Owusu']

;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const me = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!

  // ---------------------------------------------------------------- 1
  console.log('1. DOES market_pool EVER RETURN A MAN WHO HAS A CLUB?')
  const { data: pool } = await db.rpc('market_pool', { p_tier: 'Elite' })
  const ids = ((pool ?? []) as { id: string }[]).map((p) => p.id)
  const { data: rows } = await db.from('players')
    .select('id, name, club_id, market_tier, no_fee, is_star, overall_rating')
    .in('id', ids)
  const owned = (rows ?? []).filter((p) => p.club_id !== null)
  console.log(`   market_pool('Elite') returned ${ids.length} men`)
  console.log(`   of those, club_id is null for ${(rows ?? []).filter((p) => p.club_id === null).length}`)
  console.log(`   of those, club_id is SET for ${owned.length}` +
    (owned.length ? ': ' + owned.map((p) => `${p.name} -> ${cn.get(p.club_id as string)}`).join(', ') : ''))
  const tiers = [...new Set((rows ?? []).map((p) => p.market_tier))]
  console.log(`   market_tier values present: ${tiers.join(', ')}`)

  // ---------------------------------------------------------------- 2
  console.log('')
  console.log('2. THE THREE MEN, TRACED')
  for (const name of TRACE) {
    const p = (rows ?? []).find((x) => x.name === name)
    if (!p) { console.log(`   ${name}: not in the Elite pool right now`); continue }

    const { data: mv } = await db.from('transfers')
      .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at, swap_with')
      .eq('player_id', p.id as string)
      .order('created_at', { ascending: true })

    const moves: Move[] = (mv ?? []).map((m) => ({
      at: m.created_at as string,
      kind: m.transfer_type as string,
      fromClub: m.from_club_id ? (cn.get(m.from_club_id as string) ?? null) : null,
      toClub: m.to_club_id ? (cn.get(m.to_club_id as string) ?? null) : null,
      fromGone: Boolean(m.from_club_id) && !cn.has(m.from_club_id as string),
      toGone: Boolean(m.to_club_id) && !cn.has(m.to_club_id as string),
      fee: Number(m.price ?? 0),
      swapWith: null,
    }))

    const poolRow = ((pool ?? []) as Record<string, unknown>[]).find((x) => x.id === p.id)!
    console.log('')
    console.log(`   ${name}  id ${p.id}`)
    console.log(`     players.club_id      : ${p.club_id === null ? 'NULL  (nobody owns him)' : cn.get(p.club_id as string)}`)
    console.log(`     players.market_tier  : ${p.market_tier}`)
    console.log(`     is_star / no_fee     : ${p.is_star} / ${p.no_fee}`)
    console.log(`     market_pool price    : ${poolRow.price}`)
    console.log(`     transfers rows       : ${moves.length}${moves.length ? '' : '  (he has never moved)'}`)
    for (const m of moves) {
      console.log(`        ${m.at.slice(0, 10)} ${m.kind} ${m.fromClub ?? 'pool'} -> ${m.toClub ?? 'pool'} ${m.fee}`)
    }
    console.log(`     the button would say : ${p.is_star ? 'Make an offer' : Number(poolRow.price) === 0 ? 'Sign' : 'Buy'}`)
    console.log(`     arrivalLine(moves, null) -> "${arrivalLine(moves, null)}"`)
  }

  // ---------------------------------------------------------------- 3
  console.log('')
  console.log('3. AND THE SAME FUNCTION ON ONE OF HIS OWN MEN, FOR CONTRAST')
  const { data: squad } = await db.from('players')
    .select('id, name, club_id').eq('club_id', me.id).eq('name', 'F. Okafor').maybeSingle()
  if (squad) {
    const { data: mv } = await db.from('transfers')
      .select('from_club_id, to_club_id, price, transfer_type, created_at, swap_with')
      .eq('player_id', squad.id as string)
    const { data: partners } = await db.from('players').select('id, name')
      .in('id', (mv ?? []).map((m) => m.swap_with).filter(Boolean) as string[])
    const pn = new Map((partners ?? []).map((x) => [x.id as string, x.name as string]))
    const moves: Move[] = (mv ?? []).map((m) => ({
      at: m.created_at as string, kind: m.transfer_type as string,
      fromClub: m.from_club_id ? (cn.get(m.from_club_id as string) ?? null) : null,
      toClub: m.to_club_id ? (cn.get(m.to_club_id as string) ?? null) : null,
      fee: Number(m.price ?? 0),
      swapWith: m.swap_with ? (pn.get(m.swap_with as string) ?? null) : null,
    }))
    console.log(`   F. Okafor  club_id = ${cn.get(squad.club_id as string)}`)
    console.log(`     arrivalLine(moves, 'Da Newbreed FC') -> "${arrivalLine(moves, 'Da Newbreed FC')}"`)
    console.log(`     arrivalLine(moves, null)             -> "${arrivalLine(moves, null)}"   <- what a POOL row would print`)
  }

  // ---------------------------------------------------------------- 4
  console.log('')
  console.log('4. HOW MANY FREE AGENTS HAVE A PAST AT ALL?')
  const { data: fa } = await db.from('players').select('id').is('club_id', null).limit(1000)
  const faIds = (fa ?? []).map((p) => p.id as string)
  let withPast = 0
  for (let i = 0; i < faIds.length; i += 200) {
    const { data: m } = await db.from('transfers').select('player_id')
      .in('player_id', faIds.slice(i, i + 200))
    withPast += new Set((m ?? []).map((x) => x.player_id)).size
  }
  console.log(`   free agents: ${faIds.length} | with any transfer row: ${withPast}`)

  const { count: sells } = await db.from('transfers')
    .select('id', { count: 'exact', head: true }).eq('transfer_type', 'sell')
  console.log(`   'sell' rows in the table: ${sells} -- men sold back into a pool at some point`)
  const { data: sold } = await db.from('transfers').select('player_id').eq('transfer_type', 'sell')
  const soldIds = [...new Set((sold ?? []).map((s) => s.player_id as string))]
  const { data: soldNow } = await db.from('players').select('id, club_id').in('id', soldIds)
  console.log(`   of those ${soldIds.length} men, still alive: ${(soldNow ?? []).length}` +
    ` | free agents today: ${(soldNow ?? []).filter((p) => p.club_id === null).length}` +
    ` | back at a club: ${(soldNow ?? []).filter((p) => p.club_id !== null).length}`)
})()
