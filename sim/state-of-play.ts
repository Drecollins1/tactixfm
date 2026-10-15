/** READ-ONLY. A snapshot of the live game for a status summary. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'

async function main() {
  const q = async (t: string, sel: string) => {
    const { data, error } = await supabaseAdmin.from(t).select(sel)
    if (error) throw new Error(`${t}: ${error.message}`)
    return data ?? []
  }

  const clubs = await q('clubs', 'id, claimed_by, league_tier')
  const human = clubs.filter((c) => (c as { claimed_by?: unknown }).claimed_by)
  console.log(`clubs ${clubs.length}, managed by a real person ${human.length}`)

  const { data: season } = await supabaseAdmin
    .from('seasons').select('season_number, start_date, end_date').eq('is_active', true).maybeSingle()
  console.log(`active season ${season?.season_number}  ${String(season?.start_date).slice(0,10)} -> ${String(season?.end_date).slice(0,10)}`)

  const { count: played } = await supabaseAdmin
    .from('matches').select('*', { count: 'exact', head: true }).eq('status', 'completed')
  const { count: scheduled } = await supabaseAdmin
    .from('matches').select('*', { count: 'exact', head: true }).eq('status', 'scheduled')
  const { count: live } = await supabaseAdmin
    .from('matches').select('*', { count: 'exact', head: true }).eq('status', 'live')
  console.log(`matches  completed ${played}  scheduled ${scheduled}  live now ${live}`)

  const { data: next } = await supabaseAdmin
    .from('matches').select('match_date, round').eq('status', 'scheduled')
    .order('match_date', { ascending: true }).limit(1).maybeSingle()
  if (next?.match_date) {
    const ms = new Date(next.match_date as string).getTime()
    const wat = new Date(ms + 3600000).toISOString().replace('T',' ').slice(0,16)
    const mins = Math.round((ms - Date.now()) / 60000)
    console.log(`next kick-off  ${wat} WAT (round ${next.round}), in ${mins} min`)
  }
}
main()
