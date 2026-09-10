/**
 * Makes the dashboard's league position match the league table.
 *
 * Both sort by points, then goal difference, then goals scored. The table
 * then breaks remaining ties on club name; the dashboard did not, so with
 * every club level the two screens disagreed -- and the dashboard position
 * could change between refreshes.
 *
 * Run once:  node patch-position-sort.js
 */

const fs = require('fs')
const path = 'app/api/dashboard/route.ts'

const before = `      const { data: table } = await supabaseAdmin
        .from('league_clubs')
        .select('club_id, points, goals_for, goals_against')
        .eq('league_id', membership.league_id)

      if (table) {
        const sorted = [...table].sort((a, b) => {
          if (b.points !== a.points) return b.points - a.points
          const aGd = a.goals_for - a.goals_against
          const bGd = b.goals_for - b.goals_against
          if (bGd !== aGd) return bGd - aGd
          return b.goals_for - a.goals_for
        })
        const idx = sorted.findIndex((r) => r.club_id === club.id)
        position = idx >= 0 ? idx + 1 : null
      }`

const after = `      const { data: table } = await supabaseAdmin
        .from('league_clubs')
        .select('club_id, points, goals_for, goals_against')
        .eq('league_id', membership.league_id)

      if (table && table.length > 0) {
        // Club names are needed as the final tiebreaker so this agrees with
        // /table. Without it, clubs level on everything come back in
        // whatever order Postgres happens to return, and the position on
        // this screen can differ from the table -- or change on refresh.
        const { data: named } = await supabaseAdmin
          .from('clubs')
          .select('id, name')
          .in('id', table.map((r) => r.club_id))

        const nameOf = new Map((named ?? []).map((c) => [c.id, c.name]))

        const sorted = [...table].sort((a, b) => {
          if (b.points !== a.points) return b.points - a.points
          const aGd = a.goals_for - a.goals_against
          const bGd = b.goals_for - b.goals_against
          if (bGd !== aGd) return bGd - aGd
          if (b.goals_for !== a.goals_for) return b.goals_for - a.goals_for
          return (nameOf.get(a.club_id) ?? '').localeCompare(
            nameOf.get(b.club_id) ?? '',
          )
        })
        const idx = sorted.findIndex((r) => r.club_id === club.id)
        position = idx >= 0 ? idx + 1 : null
      }`

const source = fs.readFileSync(path, 'utf8')

if (source.includes('final tiebreaker')) {
  console.log('ALREADY PATCHED - no change made.')
  process.exit(0)
}

const hits = source.split(before).length - 1
if (hits !== 1) {
  console.log(`FAILED - expected 1 match, found ${hits}. Nothing changed.`)
  process.exit(1)
}

fs.writeFileSync(path, source.replace(before, after), 'utf8')
console.log('PATCHED OK - dashboard now sorts like the table.')
