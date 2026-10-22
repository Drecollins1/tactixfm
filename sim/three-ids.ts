/** READ ONLY. The three rows the recording shows, traced by identity. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { arrivalLine } from '../lib/playerHistory'
;(async () => {
  const want: [string, number, string][] = [
    ['L. Afolabi', 97, 'the STAR row — "Make an offer"'],
    ['W. Diallo', 92, 'no_fee — "Sign"'],
    ['B. Owusu', 87, 'priced — "Buy"'],
  ]
  for (const [name, rating, label] of want) {
    const { data: ps } = await db.from('players')
      .select('id, name, club_id, market_tier, is_star, no_fee, overall_rating, created_at')
      .eq('name', name).eq('overall_rating', rating).is('club_id', null).eq('market_tier', 'Elite')
    const p = (ps ?? [])[0]
    if (!p) { console.log(`${name} ${rating}: not in the Elite pool`); continue }
    const { data: mv } = await db.from('transfers')
      .select('id, transfer_type, created_at').eq('player_id', p.id as string)
    console.log(`${name} ${rating} — ${label}`)
    console.log(`   id              ${p.id}`)
    console.log(`   players.club_id ${p.club_id === null ? 'NULL — nobody owns him' : p.club_id}`)
    console.log(`   market_tier     ${p.market_tier}   is_star ${p.is_star}   no_fee ${p.no_fee}`)
    console.log(`   player row made ${String(p.created_at).slice(0, 10)}`)
    console.log(`   transfers rows  ${(mv ?? []).length}${(mv ?? []).length ? ' -> ' + (mv ?? []).map((m) => m.transfer_type).join(',') : ' (he has never moved)'}`)
    console.log(`   line printed    "${arrivalLine([], null)}"`)
    console.log('')
  }
})()
