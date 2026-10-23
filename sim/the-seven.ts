/** READ ONLY. The seven careers the 25 October rollover would blank. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { buildRolloverPlan } from '../lib/rollover'
;(async () => {
  const built: any = await buildRolloverPlan(db as never, { requireReady: false })
  const doomed: string[] = (built.plan ?? built).delete_club_ids ?? []

  const { data: tr } = await db.from('transfers')
    .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at, swap_with')
    .in('from_club_id', doomed)
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const club = new Map((clubs ?? []).map(c => [c.id as string, c]))
  const ids = (tr ?? []).map(t => t.player_id as string)
  const { data: players } = await db.from('players')
    .select('id, name, club_id, position, squad_role, overall_rating').in('id', ids)
  const p = new Map((players ?? []).map(x => [x.id as string, x]))

  for (const t of tr ?? []) {
    const me = p.get(t.player_id as string)
    const now = me?.club_id ? club.get(me.club_id as string) : null
    const from = club.get(t.from_club_id as string)
    console.log(`${(me?.name ?? '???').padEnd(14)} ${String(me?.position ?? '').padEnd(4)} ${String(me?.overall_rating ?? '').padStart(2)}  now at ${(now?.name ?? 'free agent').padEnd(18)} ${now?.claimed_by ? '(a manager\'s club)' : '(computer)'}`)
    console.log(`   ${t.transfer_type} on ${String(t.created_at).slice(0,10)} from ${from?.name} for ${Number(t.price).toLocaleString('en-GB')}`)
    console.log(`   today  : "${Number(t.price) > 0 ? Number(t.price).toLocaleString('en-GB') + ' coins to ' + from?.name : 'From ' + from?.name}"`)
    console.log(`   after  : "Signed from the free-agent pool"   <-- the lie`)
    console.log(`   repaired: "${Number(t.price) > 0 ? Number(t.price).toLocaleString('en-GB') + ' coins to ' + from?.name + ' (since dissolved)' : 'From ' + from?.name + ' (since dissolved)'}"`)
    console.log('')
  }
})().catch(e => { console.error(e); process.exit(1) })
