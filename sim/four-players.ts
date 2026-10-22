/** READ ONLY. Club history for the four men the Offers design shows. */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
;(async () => {
  const { data: clubs } = await db.from('clubs').select('id, name').limit(2000)
  const cn = new Map((clubs ?? []).map((c) => [c.id as string, c.name as string]))
  const names = ['K. Adeyemi', 'O. Babatunde', 'C. Asante', 'G. Okonkwo', 'A. Diallo']
  const { data: pl } = await db.from('players')
    .select('id, name, club_id, position, overall_rating, age, profile, squad_role')
    .in('name', names).limit(100)
  const { data: mv } = await db.from('transfers')
    .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at')
    .in('player_id', (pl ?? []).map((p) => p.id as string))
    .order('created_at', { ascending: true })
  const h = new Map<string, string[]>()
  for (const m of mv ?? []) h.set(m.player_id as string, [...(h.get(m.player_id as string) ?? []),
    `${(m.created_at as string).slice(0,10)} ${m.transfer_type} ${cn.get(m.from_club_id as string) ?? 'pool'} -> ${cn.get(m.to_club_id as string) ?? 'pool'} ${Number(m.price).toLocaleString('en-GB')}`])
  for (const p of pl ?? []) {
    console.log(`${p.name} ${p.overall_rating} ${p.position} ${p.profile ?? ''} age ${p.age} — ${cn.get(p.club_id as string) ?? 'free agent'} (${p.squad_role})`)
    for (const line of h.get(p.id as string) ?? ['    no recorded move']) console.log('    ' + line)
  }
})()
