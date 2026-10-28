/**
 * Tactix FM — where did 65,750 coins come from today? READ ONLY.
 *
 *   npx --yes tsx sim/coins-today.ts
 *
 * sim/after-076.ts found the league's coin total up 65,750 since the
 * morning with no transfer behind it, and my first guess -- league
 * matches -- was wrong: none has been played in 24 hours. Guessing twice
 * is how the Thursday "enforcement defect" happened, so this asks the
 * tables instead.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const say = (s = '') => console.log(s)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const watOf = (iso: string) => new Date(new Date(iso).getTime() + 3_600_000)
const watLabel = (iso: string | null | undefined) => {
  if (!iso) return '(null)'
  const l = watOf(iso)
  return `${DAYS[l.getUTCDay()]} ${l.toISOString().slice(0, 10)} ` +
         `${String(l.getUTCHours()).padStart(2, '0')}:${String(l.getUTCMinutes()).padStart(2, '0')}`
}

;(async () => {
  // What columns does matches actually carry? It is hand-made, so the
  // name I assumed may not be the name it uses.
  const { data: oneMatch } = await db.from('matches').select('*').limit(1)
  const cols = Object.keys((oneMatch ?? [{}])[0] ?? {})
  say(`matches columns: ${cols.join(', ')}`)
  say()

  const since = new Date(Date.now() - 36 * 3_600_000).toISOString()

  // NOTE THE ABSENCE OF played_at. after-076.ts asked for it, PostgREST
  // returned an error, the error went into `data ?? []` and the check
  // read "0 matches played". A column that does not exist answers zero
  // to everything, which is the most convincing kind of wrong answer.
  for (const col of ['played_at', 'full_time_at', 'match_date', 'started_at', 'created_at']) {
    const { count, error } = await db.from('matches')
      .select('id', { count: 'exact', head: true }).gte(col, since)
    say(`  matches with ${col} in the last 36h: ` +
        `${error ? `ERROR -- ${error.message}` : count}`)
  }
  const { count: ftToday } = await db.from('matches')
    .select('id', { count: 'exact', head: true }).gte('full_time_at', since)
  const { data: recent } = await db.from('matches')
    .select('id, full_time_at, is_friendly, home_score, away_score')
    .gte('full_time_at', since).order('full_time_at', { ascending: false }).limit(10)
  say(`\n  ${ftToday ?? 0} matches finished in the last 36h:`)
  for (const m of (recent ?? []) as { id: string; full_time_at: string; is_friendly: boolean; home_score: number; away_score: number }[]) {
    say(`    ${m.id.slice(0, 8)}  ${watLabel(m.full_time_at)}  ${m.home_score}-${m.away_score}` +
        `${m.is_friendly ? '  (friendly)' : ''}`)
  }

  // Friendlies: it is a Wednesday, which is when they run.
  const { data: friendly } = await db.from('friendlies').select('*').limit(1)
  if (friendly) {
    const fcols = Object.keys((friendly ?? [{}])[0] ?? {})
    say(`\nfriendlies columns: ${fcols.join(', ')}`)
    for (const col of ['played_at', 'created_at', 'kickoff_at']) {
      if (!fcols.includes(col)) continue
      const { count } = await db.from('friendlies')
        .select('id', { count: 'exact', head: true }).gte(col, since)
      say(`  friendlies with ${col} in the last 36h: ${count}`)
    }
  }

  // Who holds the coins, and did anyone's jump?
  const { data: mgrs } = await db.from('managers').select('*').limit(1)
  const mcols = Object.keys((mgrs ?? [{}])[0] ?? {})
  say(`\nmanagers columns: ${mcols.join(', ')}`)

  const { data: all } = await db.from('managers')
    .select('id, coins').order('coins', { ascending: false })
  const rows = (all ?? []) as { id: string; coins: number }[]
  say(`  ${rows.length} managers, ${rows.reduce((t, m) => t + (m.coins ?? 0), 0).toLocaleString()} coins`)
  for (const m of rows.slice(0, 20)) {
    say(`    ${m.id.slice(0, 8)}  ${(m.coins ?? 0).toLocaleString()}`)
  }
})().catch((e) => { say(`threw: ${e.message}`); process.exit(1) })
