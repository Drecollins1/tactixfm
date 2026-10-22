/**
 * Tactix FM — repairing the six swaps migration 066 mis-recorded.
 *
 *   npx --yes tsx sim/repair-swap-fees.ts
 *
 * READ ONLY. It reads, works out the repair, and PRINTS the SQL. It does not
 * run it, and it has no code path that writes.
 *
 * WHY THE REPAIR IS NOT A GUESS
 *
 * complete_offer takes the fee from the offer itself --
 * `v_fee := coalesce(v_o.counter_fee, v_o.fee)` -- and the same v_fee drives
 * the coin movement. So the accepted offer is not a reconstruction of what
 * happened: it is the figure the function actually charged. Every broken
 * transfer pair still has its accepted offer, with the agreed fee, the buyer,
 * the two players and the minute it was decided.
 *
 * 043's rule, which 069 restores, is that the row for the man the BUYER
 * acquired (offers.player_id) carries greatest(fee, 0), and the row for the
 * man going the other way (offers.swap_player_id) carries greatest(-fee, 0).
 * The repair applies exactly that, plus the swap_with that 066 left null.
 *
 * The SQL it prints is ONE do-block. Every row carries its own precondition
 * -- the wrong price it must still hold, and a null swap_with -- and the
 * block counts what it matched and raises unless the count is exactly 12,
 * which rolls the whole thing back. There is no path where some rows change
 * and others do not.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const money = (n: number) => Number(n).toLocaleString('en-GB')

;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))

  const { data: sw } = await db
    .from('transfers')
    .select('id, player_id, from_club_id, to_club_id, price, created_at, swap_with, transfer_type')
    .eq('transfer_type', 'swap')
    .order('created_at', { ascending: false })
    .limit(500)

  const pairs = new Map<string, NonNullable<typeof sw>>()
  for (const r of sw ?? []) {
    const key = [r.from_club_id, r.to_club_id].sort().join('|') + '@' + (r.created_at as string).slice(0, 16)
    pairs.set(key, [...(pairs.get(key) ?? []), r])
  }
  const broken = [...pairs.values()].filter((p) => p.length === 2 && p.every((r) => Number(r.price) > 0))

  const ids = [...new Set(broken.flatMap((p) => p.map((r) => r.player_id as string)))]
  const { data: pl } = await db.from('players').select('id, name').in('id', ids)
  const pn = new Map((pl ?? []).map((p) => [p.id as string, p.name as string]))

  const { data: off } = await db
    .from('offers')
    .select('id, player_id, swap_player_id, from_club_id, to_club_id, fee, counter_fee, status, decided_at')
    .in('player_id', ids)
    .eq('status', 'accepted')
    .limit(500)

  console.log(`double-billed swap pairs found: ${broken.length}`)
  console.log('')

  const rows: string[] = []
  const before: string[] = []
  let unrepairable = 0

  for (const pair of broken) {
    const o = (off ?? []).find((x) =>
      pair.some((r) => r.player_id === x.player_id) &&
      pair.some((r) => r.player_id === x.swap_player_id))

    const names = pair.map((r) => pn.get(r.player_id as string)).join(' / ')
    if (!o) { unrepairable++; console.log(`  ${names}: NO ACCEPTED OFFER — left alone`); continue }

    const fee = Number(o.counter_fee ?? o.fee)
    const bought = pair.find((r) => r.player_id === o.player_id)!
    const given = pair.find((r) => r.player_id === o.swap_player_id)!

    if (!(bought.to_club_id === o.from_club_id && given.to_club_id === o.to_club_id)) {
      unrepairable++
      console.log(`  ${names}: rows do not match the offer's direction — left alone`)
      continue
    }

    console.log(`  ${(o.decided_at as string).slice(0, 16)}  agreed ${money(fee)}, buyer ${cn.get(o.from_club_id as string)}`)
    for (const [r, next] of [[bought, Math.max(fee, 0)], [given, Math.max(-fee, 0)]] as [typeof bought, number][]) {
      console.log(`      ${String(pn.get(r.player_id as string)).padEnd(14)} ` +
        `${money(r.price as number).padStart(9)} -> ${money(next).padStart(9)}   ` +
        `(${cn.get(r.from_club_id as string)} -> ${cn.get(r.to_club_id as string)})`)
      before.push(`  ${r.id}  price ${r.price}  swap_with null  ${pn.get(r.player_id as string)}`)
    }

    rows.push(`      ('${bought.id}'::uuid, ${Math.max(fee, 0)}, '${given.player_id}'::uuid, ${bought.price}),`)
    rows.push(`      ('${given.id}'::uuid, ${Math.max(-fee, 0)}, '${bought.player_id}'::uuid, ${given.price}),`)
  }

  console.log('')
  console.log(`repairable from an accepted offer: ${broken.length - unrepairable} of ${broken.length}`)
  console.log('')
  console.log('--- THE ROWS AS THEY STAND NOW (the preconditions) -----------------')
  for (const b of before) console.log(b)

  console.log('')
  console.log('--- PRE-FLIGHT, read-only: run this first, expect 12 rows ----------')
  console.log(`select id, player_id, price, swap_with, transfer_type, created_at
  from transfers
 where id in (
${rows.map((r) => '   ' + r.trim().split(',')[0].replace('(', '')).join(',\n')}
 )
 order by created_at desc;`)

  console.log('')
  console.log('--- THE REPAIR: one block, all or nothing --------------------------')
  console.log(`do $repair$
declare
  v_updated integer;
begin
  with want (id, new_price, new_swap, old_price) as (
    values
${rows.join('\n').replace(/,$/, '')}
  ),
  done as (
    update transfers t
       set price = w.new_price,
           swap_with = w.new_swap
      from want w
     where t.id = w.id
       and t.transfer_type = 'swap'
       and t.price = w.old_price
       and t.swap_with is null
    returning 1
  )
  select count(*) into v_updated from done;

  if v_updated <> 12 then
    raise exception 'REPAIR ABORTED: % rows matched, expected 12. Nothing was changed.', v_updated;
  end if;

  raise notice 'Repaired % rows.', v_updated;
end
$repair$;`)

  console.log('')
  console.log('--- AFTERWARDS, read-only: expect six pairs, one fee each ----------')
  console.log(`select t.id, t.price, t.swap_with is not null as named, t.created_at
  from transfers t
 where t.transfer_type = 'swap' and t.created_at >= '2026-10-18'
 order by t.created_at desc;`)
})()
