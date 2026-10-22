/**
 * READ ONLY. Who would appear under "At other clubs" for an Elite manager,
 * and what each is worth. squad_worth returns {id, price} only -- the club
 * page joins it to the player rows itself, and so does this.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, league_tier, claimed_by').eq('league_tier', 'Elite')
  const me = (clubs ?? []).find((c) => c.name === 'Da Newbreed FC')!
  const others = (clubs ?? []).filter((c) => c.id !== me.id)

  const rows: { name: string; pos: string; rating: number; role: string; club: string; worth: number; human: boolean }[] = []
  for (const c of others) {
    const [{ data: w }, { data: men }] = await Promise.all([
      db.rpc('squad_worth', { p_club: c.id }),
      db.from('players').select('id, name, position, overall_rating, squad_role').eq('club_id', c.id),
    ])
    const worth = new Map(((w ?? []) as { id: string; price: number }[]).map((x) => [x.id, Number(x.price)]))
    for (const p of men ?? []) {
      rows.push({
        name: p.name as string, pos: p.position as string, rating: Number(p.overall_rating),
        role: String(p.squad_role), club: c.name as string, worth: worth.get(p.id as string) ?? 0,
        human: Boolean(c.claimed_by),
      })
    }
  }
  console.log(`${rows.length} players at ${others.length} other Elite clubs`)
  console.log('')
  console.log('the ten best, as the list would rank them:')
  for (const p of rows.sort((a, b) => b.rating - a.rating).slice(0, 10)) {
    console.log(`  ${p.pos.padEnd(3)} ${p.name.padEnd(14)} ${p.rating}  ${p.role.padEnd(11)} ` +
      `${(p.club + (p.human ? ' [managed]' : '')).padEnd(22)} worth ${p.worth.toLocaleString('en-GB')}`)
  }
  const byPos = new Map<string, number>()
  for (const p of rows) byPos.set(p.pos, (byPos.get(p.pos) ?? 0) + 1)
  console.log('')
  console.log('by position:', [...byPos.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '))
})()
