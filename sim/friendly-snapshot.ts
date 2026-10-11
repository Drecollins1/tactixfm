import './env'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

/**
 * "A friendly leaves no trace" is a claim, and 054 argues it from the shape
 * of the data rather than from a measurement. This takes the measurement:
 * every number that could move, for both squads and both clubs, written to
 * a file before kick-off and compared with the same numbers afterwards.
 *
 *   npx tsx sim/friendly-snapshot.ts before
 *   npx tsx sim/friendly-snapshot.ts after
 */
const FILE = 'C:/Users/adija/AppData/Local/Temp/claude/C--Users-adija-Documents-club-empire/540dd20b-c306-4733-ac11-266b13ebf0e8/scratchpad/friendly-before.json'

const PLAYER_COLS = 'id, name, club_id, freshness, injured_for, stamina, apps, goals, assists, clean_sheets, plays, push, overall_rating'

async function take() {
  const { data: m } = await db.from('matches')
    .select('id, home_club_id, away_club_id, status, home_score, away_score')
    // the first friendly ever played; a second was arranged while this one
    // was in progress, so 'the friendly match' is no longer singular
    .eq('id', '921f06d0-c3ce-4ccc-a981-77acbcd59aa6').maybeSingle()
  if (!m) throw new Error('no friendly match')
  const clubIds = [m.home_club_id as string, m.away_club_id as string]

  let players: Record<string, unknown>[] = []
  const { data: ps, error } = await db.from('players').select(PLAYER_COLS).in('club_id', clubIds)
  if (error) {
    // some of those columns may not exist; fall back to what does
    const { data: ps2 } = await db.from('players')
      .select('id, name, club_id, freshness, injured_for, stamina').in('club_id', clubIds)
    players = (ps2 ?? []) as Record<string, unknown>[]
    console.log('  (reduced column set:', error.message.slice(0, 80) + ')')
  } else players = (ps ?? []) as Record<string, unknown>[]

  const { data: cs } = await db.from('clubs').select('*').in('id', clubIds)
  const { data: lc } = await db.from('league_clubs').select('*').in('club_id', clubIds)

  return { match: m, players, clubs: cs ?? [], leagueClubs: lc ?? [] }
}

async function main() {
  const mode = process.argv[2] ?? 'before'
  const snap = await take()

  if (mode === 'before') {
    writeFileSync(FILE, JSON.stringify(snap, null, 1))
    console.log('=== BEFORE, WRITTEN ===')
    console.log(' match   :', snap.match.status, `${snap.match.home_score}-${snap.match.away_score}`)
    console.log(' players :', snap.players.length, 'across both squads')
    console.log(' clubs   :', snap.clubs.map(c => String(c.name)).join(' | '))
    console.log(' league_clubs rows:', snap.leagueClubs.length)
    return
  }

  if (!existsSync(FILE)) throw new Error('no before snapshot')
  const before = JSON.parse(readFileSync(FILE, 'utf8')) as typeof snap

  console.log('=== AFTER THE FRIENDLY: WHAT MOVED? ===')
  console.log(' match   :', snap.match.status, `${snap.match.home_score}-${snap.match.away_score}`)

  const was = new Map(before.players.map(p => [p.id as string, p]))
  const moved: string[] = []
  for (const p of snap.players) {
    const b = was.get(p.id as string)
    if (!b) { moved.push(`NEW PLAYER ${p.name}`); continue }
    for (const k of Object.keys(p)) {
      if (k === 'id' || k === 'name' || k === 'club_id') continue
      if (JSON.stringify(b[k]) !== JSON.stringify(p[k])) {
        moved.push(`${p.name}  ${k}: ${JSON.stringify(b[k])} -> ${JSON.stringify(p[k])}`)
      }
    }
  }
  console.log('\n players changed :', moved.length === 0 ? 'NOTHING MOVED' : moved.length + ' values')
  for (const line of moved.slice(0, 40)) console.log('   ', line)

  const cb = new Map(before.clubs.map(c => [c.id as string, c]))
  for (const c of snap.clubs) {
    const b = cb.get(c.id as string)
    const same = JSON.stringify(b) === JSON.stringify(c)
    console.log(` club ${String(c.name).padEnd(16)} ${same ? 'unchanged' : 'CHANGED  ' + JSON.stringify(b) + ' -> ' + JSON.stringify(c)}`)
  }

  const lcSame = JSON.stringify(before.leagueClubs) === JSON.stringify(snap.leagueClubs)
  console.log(' league table rows:', lcSame ? 'unchanged (no points, no goal difference)' : 'CHANGED')

  const clean = moved.length === 0 && lcSame &&
    JSON.stringify(before.clubs) === JSON.stringify(snap.clubs)
  console.log(clean ? '\nNO TRACE -- the claim holds' : '\nSOMETHING MOVED -- see above')
}
main()
