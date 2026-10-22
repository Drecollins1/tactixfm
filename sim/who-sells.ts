/** READ ONLY. Which clubs have ever sold a man back into a pool, and in which tier? */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, league_tier, claimed_by').limit(2000)
  const byId = new Map((clubs ?? []).map((c) => [c.id as string, c]))
  console.log('managed clubs by tier:')
  const managed = (clubs ?? []).filter((c) => c.claimed_by)
  const tiers = new Map<string, string[]>()
  for (const c of managed) {
    const t = String(c.league_tier)
    tiers.set(t, [...(tiers.get(t) ?? []), c.name as string])
  }
  for (const [t, names] of tiers) console.log(`   ${t}: ${names.join(', ')}`)

  const { data: sells } = await db.from('transfers')
    .select('from_club_id, created_at').eq('transfer_type', 'sell')
  const who = new Map<string, number>()
  for (const s of sells ?? []) {
    const c = byId.get(s.from_club_id as string)
    const key = c ? `${c.name} (${c.league_tier})` : 'a club since dissolved'
    who.set(key, (who.get(key) ?? 0) + 1)
  }
  console.log('')
  console.log('clubs that have sold a man back into a pool:')
  for (const [k, n] of [...who.entries()].sort((a, b) => b[1] - a[1])) console.log(`   ${n} x ${k}`)
})()
