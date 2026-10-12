import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
async function main() {
  const now = new Date()
  console.log('now:', now.toISOString(), '=', new Date(now.getTime() + 3600000).toISOString().slice(11,16), 'WAT')
  const { data: s } = await db.from('seasons').select('id, season_number').eq('is_active', true).maybeSingle()
  for (const st of ['completed', 'live', 'scheduled']) {
    const { count } = await db.from('matches').select('id', { count: 'exact', head: true })
      .eq('season_id', s!.id).eq('status', st)
    console.log(`  season ${s!.season_number} ${st}: ${count}`)
  }
  // how big is a stored match now?
  const { data: done } = await db.from('matches')
    .select('id, commentary').eq('season_id', s!.id).eq('status', 'completed').limit(3)
  for (const m of done ?? []) {
    const evs = (m.commentary ?? []) as Record<string, unknown>[]
    const withSeq = JSON.stringify(evs).length
    const hasSeq = evs.filter((e) => e.sequence).length
    console.log(`  a completed match: ${(withSeq / 1024).toFixed(0)} KB, ${hasSeq} of ${evs.length} events carry an account`)
  }
  if (!done?.length) console.log('  (no season 9 match has finished yet)')
}
main()
