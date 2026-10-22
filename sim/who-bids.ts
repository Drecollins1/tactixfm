/** READ ONLY. Who bids for club-owned players, and who ever finds them? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by').limit(2000)
  const byId = new Map((clubs ?? []).map((c) => [c.id as string, c]))
  const human = (id: string | null) => Boolean(id && byId.get(id)?.claimed_by)

  const { data: offers } = await db.from('offers')
    .select('id, from_club_id, to_club_id, status, created_at').limit(5000)
  const rows = offers ?? []
  const kind = { 'ai->human': 0, 'human->ai': 0, 'human->human': 0, 'ai->ai': 0 }
  for (const o of rows) {
    const f = human(o.from_club_id as string), t = human(o.to_club_id as string)
    kind[`${f ? 'human' : 'ai'}->${t ? 'human' : 'ai'}` as keyof typeof kind]++
  }
  console.log('offers ever made, by who bid and who was bid to:')
  for (const [k, n] of Object.entries(kind)) console.log(`   ${k.padEnd(12)} ${n}`)

  const humanToHuman = rows.filter((o) => human(o.from_club_id as string) && human(o.to_club_id as string))
  console.log('')
  console.log('human-to-human bids:', humanToHuman.length)
  for (const o of humanToHuman.slice(0, 6)) {
    console.log(`   ${String(o.created_at).slice(0,10)} ${byId.get(o.from_club_id as string)?.name} -> ` +
      `${byId.get(o.to_club_id as string)?.name}  ${o.status}`)
  }
})()
