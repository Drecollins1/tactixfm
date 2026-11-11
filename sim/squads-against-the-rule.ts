/**
 * Tactix FM — would anybody forfeit today? (chat 60)
 *
 *   npx --yes tsx sim/squads-against-the-rule.ts
 *
 * READ ONLY AGAINST PRODUCTION. It counts; it writes nothing, and it has no
 * update, insert or delete in it. The project ref is checked before the
 * client is used, so it cannot be pointed at the bench by accident and
 * report the wrong world.
 *
 * THE QUESTION. Ola's rule is 7-11 eligible players with exactly one
 * goalkeeper, counting only those who can actually take the field. Before
 * anything is enforced, somebody has to be able to say how many clubs would
 * lose a fixture the day it is switched on. This is that number.
 *
 * IT MUST PAGE, and the first version of this file did not. PostgREST caps
 * a response at 1,000 rows and there are over 2,600 players, so the unpaged
 * query returned the first 1,000 and reported SEVENTY-SEVEN clubs unable to
 * field a side -- including Ola's own, and including clubs whose matches had
 * played perfectly well that morning. The missing pages were not the game.
 */
import './env'
import { createClient } from '@supabase/supabase-js'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
if (!url.includes('wsqkmdopnqsipteswngx')) { console.error('expected production'); process.exit(2) }
const db = createClient(url, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } })
const main = async () => {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by')
  // PAGED. PostgREST caps a response at 1000 rows, and there are ~2,000
  // players: the unpaged version of this query reported 77 clubs unable to
  // field a side, which was the missing pages, not the game.
  const players: { club_id: string; position: string; squad_role: string; injured_for: number }[] = []
  for (let page = 0; ; page++) {
    const { data, error } = await db.from('players')
      .select('club_id, position, squad_role, injured_for')
      .is('retired_at', null)
      .order('id', { ascending: true })
      .range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) break
    players.push(...(data as never[]))
    if (data.length < 1000) break
  }
  console.log(`clubs: ${clubs?.length}  players read: ${players.length}`)
  const byClub = new Map<string, typeof players>()
  for (const p of players) {
    const k = String(p.club_id)
    if (!byClub.has(k)) byClub.set(k, [])
    byClub.get(k)!.push(p)
  }
  const bad: string[] = [], thin: string[] = [], tooMany: string[] = []
  let human = 0
  for (const c of clubs ?? []) {
    const squad = byClub.get(String(c.id)) ?? []
    const xi = squad.filter((p) => p.squad_role === 'Starting XI')
    const fit = xi.filter((p) => Number(p.injured_for ?? 0) <= 0)
    const gks = fit.filter((p) => p.position === 'GK').length
    const isHuman = Boolean(c.claimed_by)
    if (isHuman) human++
    const tag = `${c.name}${isHuman ? '' : ' (AI)'}  [XI ${xi.length}, fit ${fit.length}, GK ${gks}]`
    if (gks !== 1) bad.push(tag)
    if (fit.length < 7) thin.push(tag)
    if (fit.length > 11) tooMany.push(tag)
  }
  console.log(`human clubs: ${human}`)
  const show = (label: string, list: string[]) => {
    console.log(`\n${label}: ${list.length}`)
    for (const b of list.slice(0, 30)) console.log('  ' + b)
    if (list.length > 30) console.log(`  ... +${list.length - 30} more`)
  }
  show('WRONG NUMBER OF FIT GOALKEEPERS IN THE XI', bad)
  show('FEWER THAN SEVEN FIT MEN IN THE XI', thin)
  show('MORE THAN ELEVEN FIT MEN IN THE XI', tooMany)
}
main()
