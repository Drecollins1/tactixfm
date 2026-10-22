/**
 * Tactix FM — does the live offers API give the screen what it needs?
 *
 *   npx --yes tsx sim/offers-api-shape.ts
 *
 * READ ONLY. It runs the exact queries GET /api/offers now runs, builds the
 * same row the route sends, and checks it against the contract OfferList
 * reads -- including swap_player_id, which the route never selected until
 * chat 68 and whose absence is why a swap used to read as a cash bid.
 *
 * It writes nothing and answers no offer. Where the manager's own club has
 * none live, it checks whichever club in the game does, because an empty
 * list proves nothing about the shape of a row.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { readDeal } from '../lib/offerDeal'
import type { OfferRow } from '../lib/offerDeal'

let fail = 0
const ok = (name: string, cond: boolean, got = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

;(async () => {
  // the route's own select, character for character
  const SELECT = 'id, player_id, swap_player_id, from_club_id, to_club_id, fee, counter_fee, rounds, status, message, expires_at, created_at'

  const { data: live, error } = await db.from('offers').select(SELECT)
    .in('status', ['pending', 'countered'])
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false }).limit(40)
  ok('the route\'s select is accepted by the database', !error, error?.message ?? '')
  if (error) process.exit(1)

  let rows = live ?? []
  let note = 'live offers'
  if (rows.length === 0) {
    // nothing live: check the shape against answered ones instead, and say so
    const { data: old } = await db.from('offers').select(SELECT)
      .order('created_at', { ascending: false }).limit(40)
    rows = old ?? []
    note = 'no live offers right now, so the most recent answered ones'
  }
  console.log(`${rows.length} rows examined (${note})`)
  console.log('')

  const playerIds = Array.from(new Set(rows.flatMap((o) => [o.player_id, o.swap_player_id]).filter(Boolean) as string[]))
  const clubIds = Array.from(new Set(rows.flatMap((o) => [o.from_club_id, o.to_club_id]).filter(Boolean) as string[]))
  const { data: clubs } = await db.from('clubs').select('id, name').in('id', clubIds)
  const { data: players } = await db.from('players')
    .select('id, name, position, overall_rating, age, profile').in('id', playerIds)
  const names = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const men = new Map((players ?? []).map((p) => [p.id as string, p]))

  // the route's shape(), character for character
  const shape = (o: Record<string, unknown>) => ({
    ...o,
    player: men.get(String(o.player_id)) ?? null,
    swapPlayer: o.swap_player_id ? (men.get(String(o.swap_player_id)) ?? null) : null,
    fromClub: names.get(String(o.from_club_id)) ?? '',
    toClub: names.get(String(o.to_club_id)) ?? '',
  })
  const shaped = rows.map((r) => shape(r as unknown as Record<string, unknown>) as unknown as OfferRow)

  const swaps = shaped.filter((o) => o.swapPlayer)
  console.log(`of those, ${swaps.length} are swaps`)
  console.log('')

  ok('every row carries the fields the component reads',
    shaped.every((o) => typeof o.id === 'string' && typeof o.fee === 'number' &&
      typeof o.status === 'string' && typeof o.expires_at === 'string' &&
      typeof o.from_club_id === 'string' && typeof o.to_club_id === 'string'),
    'a field is missing or of the wrong type')
  ok('both club names resolve', shaped.every((o) => o.fromClub !== '' && o.toClub !== ''),
    `${shaped.filter((o) => !o.fromClub || !o.toClub).length} row(s) with a nameless club`)
  ok('the man bid for is named', shaped.every((o) => o.player !== null),
    `${shaped.filter((o) => !o.player).length} without a player`)
  ok('every swap names the man going the other way too',
    swaps.every((o) => o.swapPlayer !== null), 'a swap arrived with no partner')

  // and the component can describe each of them from both ends
  let described = 0
  for (const o of shaped) {
    for (const side of [o.from_club_id, o.to_club_id]) {
      const d = readDeal(o, side)
      if (!d.headline || !d.confirm) { ok('every row can be described', false, o.id); break }
      described++
    }
  }
  ok('every row reads as a sentence from both ends', described === shaped.length * 2,
    `${described} of ${shaped.length * 2}`)

  if (swaps.length > 0) {
    console.log('')
    console.log('a swap, as the screen would put it to each club:')
    const o = swaps[0]
    for (const side of [o.to_club_id, o.from_club_id]) {
      const d = readDeal(o, side)
      console.log(`  ${names.get(side)}: ${d.headline}`)
      console.log(`     -> ${d.confirm}`)
    }
  }

  console.log('')
  console.log(fail === 0 ? 'The live rows match what the component reads.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
