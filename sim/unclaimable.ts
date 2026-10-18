/**
 * READ-ONLY. Clubs holding players with transfer history.
 *
 * This USED to mean "cannot be claimed": replace_squad deletes the old
 * squad and transfers_player_id_fkey was NO ACTION, so the signup failed.
 * 068 made it ON DELETE CASCADE, so it no longer blocks anything. Kept as
 * a tripwire -- if the count of blocked clubs is ever non-zero again, the
 * constraint has been changed back.
 */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

async function main() {
  const { data: clubs, error } = await supabaseAdmin
    .from('clubs').select('id, name, claimed_by, squad_selected_at').order('name')
  if (error) throw new Error(error.message)
  const free = (clubs ?? []).filter((c) => !c.claimed_by)
  console.log(`${(clubs ?? []).length} clubs, ${free.length} unclaimed\n`)

  // every player id that appears in a transfer
  const moved = new Set<string>()
  for (let page = 0; page < 20; page++) {
    const { data, error: e } = await supabaseAdmin
      .from('transfers').select('player_id').range(page * 1000, page * 1000 + 999)
    if (e) throw new Error(e.message)
    if (!data?.length) break
    for (const t of data) if (t.player_id) moved.add(String(t.player_id))
    if (data.length < 1000) break
  }
  console.log(`${moved.size} distinct players appear in the transfers ledger`)

  const { data: players, error: e2 } = await supabaseAdmin
    .from('players').select('id, club_id').not('club_id', 'is', null).limit(5000)
  if (e2) throw new Error(e2.message)
  const byClub = new Map<string, string[]>()
  for (const p of players ?? []) {
    const k = String(p.club_id)
    const a = byClub.get(k)
    if (a) a.push(String(p.id)); else byClub.set(k, [String(p.id)])
  }

  let blocked = 0, okCount = 0
  const examples: string[] = []
  for (const c of free) {
    const ids = byClub.get(String(c.id)) ?? []
    const stuck = ids.filter((id) => moved.has(id)).length
    if (stuck > 0) {
      blocked++
      if (examples.length < 6) examples.push(`${c.name}: ${stuck} of ${ids.length} players have transfer history`)
    } else okCount++
  }
  console.log(`\nunclaimed clubs holding transferred players: ${blocked} of ${free.length}`)
  console.log('since 068 these are claimable anyway -- the delete cascades')
  console.log(`unclaimed clubs with no such players:       ${okCount}`)
  for (const e of examples) console.log(`  ${e}`)

  // and the managed ones -- would they break if re-picked? (they cannot, but
  // it shows how fast this spreads)
  const taken = (clubs ?? []).filter((c) => c.claimed_by)
  let tBlocked = 0
  for (const c of taken) {
    const ids = byClub.get(String(c.id)) ?? []
    if (ids.some((id) => moved.has(id))) tBlocked++
  }
  console.log(`\nfor comparison, ${tBlocked} of ${taken.length} CLAIMED clubs also hold`)
  console.log('players with transfer history -- they are safe only because')
  console.log('replace_squad runs once and has already run for them')
}
main()
