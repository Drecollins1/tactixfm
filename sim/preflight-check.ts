/**
 * READ ONLY. Does migration 070's VALUES list still describe the database?
 *
 * It re-reads the twelve rows now, re-derives the repair from the accepted
 * offers exactly as the generator did, and compares all three: the live rows,
 * the derivation, and the list already written into 070. Anything that has
 * shifted since the file was generated shows up here rather than in a
 * half-applied repair.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { readFileSync } from 'node:fs'

let bad = 0
const ok = (name: string, cond: boolean, got = '') => {
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) bad++
}

;(async () => {
  // what 070 says it will do
  const file = readFileSync('supabase/migrations/070_the_six_swaps_say_what_was_paid.sql', 'utf8')
  const want = [...file.matchAll(
    /\('([0-9a-f-]{36})'::uuid,\s*(\d+),\s*'([0-9a-f-]{36})'::uuid,\s*(\d+)\)/g)]
    .map((m) => ({ id: m[1], newPrice: Number(m[2]), newSwap: m[3], oldPrice: Number(m[4]) }))
  ok('070 lists twelve rows', want.length === 12, String(want.length))

  // the rows as they are right now
  const { data: live } = await db.from('transfers')
    .select('id, player_id, from_club_id, to_club_id, price, swap_with, transfer_type, created_at')
    .in('id', want.map((w) => w.id))
  const byId = new Map((live ?? []).map((r) => [r.id as string, r]))
  ok('all twelve still exist', (live ?? []).length === 12, String((live ?? []).length))
  ok('all twelve are still swaps', (live ?? []).every((r) => r.transfer_type === 'swap'))
  ok('all twelve still have a null swap_with', (live ?? []).every((r) => r.swap_with === null),
    `${(live ?? []).filter((r) => r.swap_with).length} already named`)

  const priceDrift = want.filter((w) => Number(byId.get(w.id)?.price) !== w.oldPrice)
  ok('every price is still the one 070 expects', priceDrift.length === 0,
    priceDrift.map((w) => `${w.id.slice(0, 8)} ${byId.get(w.id)?.price} vs ${w.oldPrice}`).join(', '))

  // each row's new swap_with must be the OTHER row of its pair
  const pairOf = new Map<string, string[]>()
  for (const r of live ?? []) {
    const key = [r.from_club_id, r.to_club_id].sort().join('|') + '@' + (r.created_at as string).slice(0, 16)
    pairOf.set(key, [...(pairOf.get(key) ?? []), r.id as string])
  }
  ok('they form six pairs', [...pairOf.values()].every((p) => p.length === 2) && pairOf.size === 6,
    `${pairOf.size} group(s)`)

  let crossOk = true
  for (const [, [a, b]] of pairOf) {
    const wa = want.find((w) => w.id === a)!
    const wb = want.find((w) => w.id === b)!
    if (wa.newSwap !== byId.get(b)!.player_id || wb.newSwap !== byId.get(a)!.player_id) crossOk = false
  }
  ok('each row will name the other man of its own pair', crossOk, 'a swap_with points at the wrong player')

  // the fee must land on the row going TO the buyer named in the accepted offer
  const ids = [...new Set((live ?? []).map((r) => r.player_id as string))]
  const { data: offers } = await db.from('offers')
    .select('player_id, swap_player_id, from_club_id, fee, counter_fee, status')
    .in('player_id', ids).eq('status', 'accepted')
  let feeOk = true
  const detail: string[] = []
  for (const [, [a, b]] of pairOf) {
    const ra = byId.get(a)!, rb = byId.get(b)!
    const o = (offers ?? []).find((x) =>
      [ra.player_id, rb.player_id].includes(x.player_id as string) &&
      [ra.player_id, rb.player_id].includes(x.swap_player_id as string))
    if (!o) { feeOk = false; detail.push(`${a.slice(0, 8)} no offer`); continue }
    const agreed = Number(o.counter_fee ?? o.fee)
    const bought = [ra, rb].find((r) => r.player_id === o.player_id)!
    const given = [ra, rb].find((r) => r.player_id === o.swap_player_id)!
    const wB = want.find((w) => w.id === bought.id)!
    const wG = want.find((w) => w.id === given.id)!
    if (wB.newPrice !== Math.max(agreed, 0) || wG.newPrice !== Math.max(-agreed, 0) ||
        bought.to_club_id !== o.from_club_id) {
      feeOk = false
      detail.push(`${bought.id.slice(0, 8)} agreed ${agreed} -> ${wB.newPrice}/${wG.newPrice}`)
    }
  }
  ok('the fee lands on the club the offer says paid it', feeOk, detail.join(', '))

  const kept = want.filter((w) => w.newPrice > 0).length
  ok('six rows keep a fee, six go to zero', kept === 6 && want.filter((w) => w.newPrice === 0).length === 6,
    `${kept} keep a fee`)

  console.log('')
  console.log(bad === 0
    ? 'The database still matches 070 exactly. Safe to run the block.'
    : `${bad} check(s) failed — do not run the block.`)
  process.exit(bad === 0 ? 0 : 1)
})()
