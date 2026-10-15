import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
async function main() {
  const { data: p, error } = await supabaseAdmin
    .from('players')
    .select('id, name, position, squad_role, overall_rating, injured_for, club_id')
    .eq('id', '0fd149a2-832b-493c-a900-4187deeee24e')
    .maybeSingle()
  if (error) throw new Error(error.message)
  console.log('the player:', JSON.stringify(p))
  const { data: club } = await supabaseAdmin.from('clubs').select('id, name').eq('id', p!.club_id as string).maybeSingle()
  console.log('his club  :', club?.name)

  const { data: xi } = await supabaseAdmin
    .from('players').select('name, position').eq('club_id', p!.club_id as string).eq('squad_role', 'Starting XI')
  const LINE = (pos: string) => pos === 'GK' ? 'GK' : ['CB','LB','RB','LWB','RWB'].includes(pos) ? 'DEF' : ['CDM','CM','CAM','LM','RM'].includes(pos) ? 'MID' : 'FWD'
  const c: Record<string, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 }
  for (const m of xi ?? []) c[LINE(String(m.position))]++
  console.log(`\nXI now  : ${(xi ?? []).length}  GK${c.GK} DEF${c.DEF} MID${c.MID} FWD${c.FWD}`)
  c[LINE(String(p!.position))]++
  console.log(`XI after: ${(xi ?? []).length + 1}  GK${c.GK} DEF${c.DEF} MID${c.MID} FWD${c.FWD}   (3-5-2 wants GK1 DEF3 MID5 FWD2)`)
}
main()
