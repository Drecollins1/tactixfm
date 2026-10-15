/** READ-ONLY. Why is this club's XI one short? */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const wat = (d: string) => new Date(new Date(d).getTime() + 3600000).toISOString().replace('T', ' ').slice(0, 16)
async function main() {
  const { data: club } = await supabaseAdmin
    .from('clubs').select('id, name, selected_formation').eq('name', 'Da Newbreed FC').maybeSingle()
  if (!club) return console.log('club not found')

  const { data: squad, error } = await supabaseAdmin
    .from('players')
    .select('id, name, position, squad_role, injured_for, overall_rating')
    .eq('club_id', club.id)
    .order('squad_role')
  if (error) throw new Error(error.message)

  const by = new Map<string, number>()
  for (const p of squad ?? []) by.set(String(p.squad_role), (by.get(String(p.squad_role)) ?? 0) + 1)
  console.log(`${club.name}  formation ${club.selected_formation}  squad ${(squad ?? []).length}`)
  console.log('roles:', Object.fromEntries([...by]))

  console.log('\nStarting XI:')
  for (const p of (squad ?? []).filter((p) => p.squad_role === 'Starting XI')) {
    console.log(`  ${String(p.position).padEnd(4)} ${String(p.name).padEnd(22)} ${p.overall_rating}` +
      `${Number(p.injured_for ?? 0) > 0 ? `   INJURED for ${p.injured_for}` : ''}`)
  }
  const inj = (squad ?? []).filter((p) => Number(p.injured_for ?? 0) > 0)
  console.log(`\ninjured anywhere in the squad: ${inj.length}`)
  for (const p of inj) console.log(`  ${p.squad_role}  ${p.position} ${p.name}  out for ${p.injured_for}`)

  const { data: tr } = await supabaseAdmin
    .from('transfers')
    .select('player_id, from_club_id, to_club_id, price, transfer_type, created_at')
    .or(`from_club_id.eq.${club.id},to_club_id.eq.${club.id}`)
    .order('created_at', { ascending: false })
    .limit(6)
  console.log('\nlast transfers:')
  for (const t of tr ?? []) {
    const out = t.from_club_id === club.id
    console.log(`  ${wat(String(t.created_at))}  ${out ? 'OUT' : 'IN '}  ${t.transfer_type}  ${t.price}`)
  }
}
main()
