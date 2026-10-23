/**
 * READ ONLY. The real rows, through the real functions.
 *
 *   npx --yes tsx sim/real-lines.ts
 *
 * The browser pane's session has lapsed, so this takes the place of the
 * visual check for the part a screenshot would have shown: it pulls the
 * actual production rows for the players the rename affects, feeds them to
 * the same moveFromRow and arrivalLine the Market calls, and prints what a
 * manager would now read -- beside what he read yesterday.
 *
 * It writes nothing.
 */

import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { moveFromRow, arrivalLine, spells, type TransferRow } from '../lib/playerHistory'

/** the old rule, kept here only so the two can be shown side by side */
function theOldWay(m: Record<string, unknown>, liveName: Map<string, string>) {
  const fromId = m.from_club_id as string | null
  const toId = m.to_club_id as string | null
  return {
    at: m.created_at as string,
    kind: m.transfer_type as string,
    fromClub: fromId ? (liveName.get(fromId) ?? null) : null,
    toClub: toId ? (liveName.get(toId) ?? null) : null,
    fromGone: Boolean(fromId) && !liveName.has(fromId as string),
    toGone: Boolean(toId) && !liveName.has(toId as string),
    fee: Number(m.price ?? 0),
    swapWith: null as string | null,
  }
}

;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const liveName = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const live = (id: string) => liveName.get(id) ?? null

  // the men whose history the rename touches, plus a swap and a free agent
  const names = ['C. Mokoena', 'O. Toure', 'M. Asante', 'F. Musa']
  const { data: players } = await db.from('players')
    .select('id, name, club_id, squad_role, overall_rating').in('name', names)

  for (const p of players ?? []) {
    const { data: rows } = await db.from('transfers')
      .select('player_id, from_club_id, from_club_name, to_club_id, to_club_name, price, transfer_type, created_at, swap_with, swap_with_name')
      .eq('player_id', p.id as string)
      .order('created_at', { ascending: true })
    if (!rows?.length) continue

    const here = p.club_id ? (liveName.get(p.club_id as string) ?? null) : null
    console.log(`\n=== ${p.name}  (${p.squad_role}, ${p.overall_rating}) -- now at ${here ?? 'free agent'} ===`)

    const moves = rows.map((r) => moveFromRow({
      at: r.created_at as string,
      kind: r.transfer_type as string,
      fromClubId: (r.from_club_id as string | null) ?? null,
      fromClubName: (r.from_club_name as string | null) ?? null,
      toClubId: (r.to_club_id as string | null) ?? null,
      toClubName: (r.to_club_name as string | null) ?? null,
      fee: Number(r.price ?? 0),
      swapWith: (r.swap_with as string | null) ?? null,
      swapWithName: (r.swap_with_name as string | null) ?? null,
    } as TransferRow, live))

    const old = rows.map((r) => theOldWay(r as Record<string, unknown>, liveName))

    const hereId = (p.club_id as string | null) ?? null
    const before = arrivalLine(old, here)
    const after = arrivalLine(moves, here, new Date(), hereId)
    console.log(`   yesterday: "${before}"`)
    console.log(`   today    : "${after}"`)
    console.log(`   ${before !== after ? '>>> CHANGED' : '    (unchanged)'}`)
    if (after === '' && before !== '') console.log('   *** REGRESSION: the line has vanished')

    const career = spells(moves, here, hereId)
    if (career.length) console.log(`   career   : ${career.map((s) => s.club).join('  ->  ')}`)
  }

  console.log('\nNothing was written.')
})().catch((e) => { console.error(e); process.exit(1) })
