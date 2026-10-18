/** READ-ONLY. What is attached to this club. */
import './env'
import { supabaseAdmin } from '../lib/supabaseAdmin'
const ID = '413ae140-930a-405d-961e-1e30f9fc0605'
async function main() {
  const { data: c, error } = await supabaseAdmin
    .from('clubs').select('*').eq('id', ID).maybeSingle()
  if (error) throw new Error(error.message)
  if (!c) return console.log('no such club')
  console.log(`${c.name}  tier ${c.league_tier}  league ${c.league_id ?? 'none'}`)
  console.log(`  claimed_by        ${c.claimed_by}`)
  console.log(`  squad_selected_at ${c.squad_selected_at ?? 'never'}`)
  console.log(`  coins             ${c.coins ?? '-'}`)

  const count = async (t: string, col: string) => {
    const { count: n, error: e } = await supabaseAdmin
      .from(t).select('*', { count: 'exact', head: true }).eq(col, ID)
    return e ? `error: ${e.message}` : n
  }
  console.log(`\n  players           ${await count('players', 'club_id')}`)
  console.log(`  matches at home   ${await count('matches', 'home_club_id')}`)
  console.log(`  matches away      ${await count('matches', 'away_club_id')}`)
  console.log(`  league_clubs rows ${await count('league_clubs', 'club_id')}`)
  console.log(`  offers from       ${await count('offers', 'from_club_id')}`)
  console.log(`  friendlies from   ${await count('friendlies', 'from_club_id')}`)

  const { data: u } = await supabaseAdmin.auth.admin.getUserById(String(c.claimed_by))
  console.log(`\n  the account       ${u?.user?.email ?? 'unknown'}`)
  console.log(`  last signed in    ${u?.user?.last_sign_in_at ?? 'never'}`)
  console.log(`  created           ${u?.user?.created_at ?? '?'}`)
}
main()
