import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const GATE = '2026-10-11T21:00:00+00:00'
async function n(q: PromiseLike<{ count: number | null }>) { return (await q).count ?? 0 }

async function main() {
  console.log('=== THE EXACT POPULATION NOW ===')
  const total = await n(db.from('players').select('id', { count: 'exact', head: true }))
  const atClub = await n(db.from('players').select('id', { count: 'exact', head: true }).not('club_id', 'is', null))
  const free = await n(db.from('players').select('id', { count: 'exact', head: true }).is('club_id', null))
  const retiredFlag = await n(db.from('players').select('id', { count: 'exact', head: true }).not('retired_at', 'is', null))
  console.log(`  players           ${total}`)
  console.log(`    at a club       ${atClub}`)
  console.log(`    no club         ${free}   (market / free agents)`)
  console.log(`    retired_at set  ${retiredFlag}   <- still ROWS, so flagged not deleted`)

  console.log('\n=== ARE RETIRED PLAYERS COUNTED TWICE? ===')
  const retiredAtClub = await n(db.from('players').select('id', { count: 'exact', head: true })
    .not('retired_at', 'is', null).not('club_id', 'is', null))
  console.log(`  retired AND still at a club: ${retiredAtClub}`)
  console.log('  (a retired player keeps his row; if he still had a club he would be')
  console.log('   counted in a squad, which is what this checks)')

  console.log('\n=== HUMAN SQUADS: is anybody missing? ===')
  const { data: clubs } = await db.from('clubs').select('id, name').not('claimed_by', 'is', null)
  let shortest = 99, totalHuman = 0
  for (const c of clubs ?? []) {
    const squad = await n(db.from('players').select('id', { count: 'exact', head: true }).eq('club_id', c.id))
    const xi = await n(db.from('players').select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).eq('squad_role', 'Starting XI'))
    const dead = await n(db.from('players').select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).not('retired_at', 'is', null))
    totalHuman += squad
    shortest = Math.min(shortest, squad)
    const flag = squad < 16 || xi !== 11 ? '  <-- CHECK' : ''
    console.log(`  ${String(c.name).padEnd(18)} squad ${String(squad).padStart(2)}  XI ${xi}  retired-in-squad ${dead}${flag}`)
  }
  console.log(`  total players at managed clubs: ${totalHuman}; smallest squad ${shortest}`)

  console.log('\n=== WHAT THE ROLLOVER SAID IT DID ===')
  const { data: log } = await db.from('rollover_log').select('summary').order('logged_at', { ascending: false }).limit(1)
  const counts = ((log?.[0]?.summary ?? {}) as Record<string, unknown>).counts
  console.log(` ', ${JSON.stringify(counts)}`)
  const born = await n(db.from('players').select('id', { count: 'exact', head: true }).gte('created_at', GATE))
  const retiredNow = await n(db.from('players').select('id', { count: 'exact', head: true }).gte('retired_at', GATE))
  console.log(`  rows created at the rollover: ${born}`)
  console.log(`  rows flagged retired then  : ${retiredNow}`)
  console.log(`  2181 + ${born} - ${total === 2181 + born ? 0 : 2181 + born - total} removed = ${total}`)
}
main()
