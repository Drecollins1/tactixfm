/**
 * Tactix FM — did the season turn cleanly?
 *
 * Checked against the baseline taken BEFORE it, not against what I expect.
 * Ola: "report actual before-and-after counts, not expected ones."
 *
 * THE BASELINE, read at 16:28 UTC on 11 Oct while season 8 was still live:
 *
 *   players                2181
 *   freshness below 100     950    min 47   mean 86.3
 *   injured (injured_for>0)  16
 *   stamina                min 30  max 93   mean 56.7
 *   match_archive rows        0
 *   season 8 fixtures      1380, all completed
 *
 * Freshness MUST be restored; injuries and stamina must NOT move. Stamina
 * is an ability, not a condition -- a rollover that "freshened" it would be
 * quietly rewriting every player in the game.
 *
 *   npx tsx sim/after-rollover.ts
 */

import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const BEFORE = {
  players: 2181,
  belowFull: 950,
  injured: 16,
  staminaMin: 30,
  staminaMax: 93,
  staminaMean: 56.7,
  archive: 0,
}

let bad = 0
function say(what: string, ok: boolean, detail = '') {
  if (!ok) bad++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? '  ->  ' + detail : ''}`)
}

/** count rows without pulling them */
async function count(table: string, build: (q: ReturnType<typeof db.from>) => unknown) {
  const q = db.from(table).select('id', { count: 'exact', head: true })
  const { count: n } = (await (build(q as never) as never)) as { count: number | null }
  return n ?? 0
}

async function main() {
  // ---------------------------------------------------------------- seasons
  const { data: seasons } = await db
    .from('seasons')
    .select('id, season_number, is_active, start_date, end_date')
    .order('season_number', { ascending: false })
    .limit(3)

  const live = (seasons ?? []).find((s) => s.is_active)
  const old = (seasons ?? []).find((s) => Number(s.season_number) === Number(live?.season_number) - 1)

  console.log('=== 1. THE SEASON ===')
  for (const s of seasons ?? []) {
    console.log(`  season ${s.season_number}  ${s.is_active ? 'ACTIVE' : 'closed'}  ` +
      `${String(s.start_date).slice(0, 10)} -> ${String(s.end_date).slice(0, 10)}`)
  }
  say('a new season is active', Number(live?.season_number) === 9, `season ${live?.season_number}`)
  say('exactly one season is active', (seasons ?? []).filter((s) => s.is_active).length === 1)
  say('season 8 is closed', old ? !old.is_active : false)

  // ---------------------------------------------------------------- leagues
  console.log('\n=== 2. THE LEAGUES AND THE FIXTURES ===')
  const { data: leagues } = await db.from('leagues').select('id, name, tier').order('name')
  let totalNew = 0
  for (const l of leagues ?? []) {
    const n = await count('matches', (q) => (q as never as { eq: (a: string, b: unknown) => unknown })
      .eq('season_id', live!.id))
    void n
    const { count: fixtures } = await db.from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('season_id', live!.id).eq('league_id', l.id)
    const { count: done } = await db.from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('season_id', live!.id).eq('league_id', l.id).eq('status', 'completed')
    const { count: clubs } = await db.from('league_clubs')
      .select('id', { count: 'exact', head: true }).eq('league_id', l.id)
    totalNew += fixtures ?? 0
    console.log(`  ${String(l.name).padEnd(18)} tier ${String(l.tier).padEnd(8)} ` +
      `clubs ${String(clubs).padStart(2)}  fixtures ${String(fixtures).padStart(3)}  played ${done}`)
  }
  say('the new season has fixtures', totalNew > 0, `${totalNew} in all`)

  const { count: leftOver } = await db.from('matches')
    .select('id', { count: 'exact', head: true }).eq('season_id', old?.id ?? '')
  say('season 8 fixtures are gone from matches', (leftOver ?? 0) === 0, `${leftOver} left`)

  // ---------------------------------------------------------------- archive
  console.log('\n=== 3. THE OLD SEASON, KEPT ===')
  const { count: archived } = await db.from('match_archive')
    .select('id', { count: 'exact', head: true })
  console.log(`  match_archive rows: ${BEFORE.archive} before  ->  ${archived} now`)
  say('the season 8 results were archived, not lost', (archived ?? 0) >= 1300, String(archived))

  const { data: sample } = await db.from('match_archive').select('*').limit(1)
  const cols = Object.keys(sample?.[0] ?? {})
  const named = cols.filter((c) => /name/i.test(c))
  say('the archive carries NAMES, not just ids', named.length >= 2, named.join(', '))

  // ---------------------------------------------------------------- fitness
  console.log('\n=== 4. LEGS, INJURIES AND ABILITY ===')
  const { data: players } = await db.from('players').select('freshness, injured_for, stamina')
  const all = players ?? []
  const fresh = all.map((p) => Number(p.freshness ?? 0))
  const stam = all.map((p) => Number(p.stamina ?? 0))
  const hurt = all.filter((p) => Number(p.injured_for ?? 0) > 0).length
  const mean = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / Math.max(1, xs.length)

  console.log(`  players            ${BEFORE.players} before  ->  ${all.length} now`)
  console.log(`  freshness below 100  ${BEFORE.belowFull} before  ->  ` +
    `${fresh.filter((f) => f < 100).length} now   (min ${Math.min(...fresh)})`)
  console.log(`  injured             ${BEFORE.injured} before  ->  ${hurt} now`)
  console.log(`  stamina            min ${BEFORE.staminaMin}/${Math.min(...stam)}  ` +
    `max ${BEFORE.staminaMax}/${Math.max(...stam)}  mean ${BEFORE.staminaMean}/${mean(stam).toFixed(1)}`)

  say('every player is fully fresh', fresh.every((f) => f === 100),
    `${fresh.filter((f) => f < 100).length} still short`)
  say('the 16 injured players are STILL injured', hurt === BEFORE.injured, `${hurt} now`)
  say('stamina min is untouched', Math.min(...stam) === BEFORE.staminaMin)
  say('stamina max is untouched', Math.max(...stam) === BEFORE.staminaMax)
  say('stamina mean is untouched', Math.abs(mean(stam) - BEFORE.staminaMean) < 0.05,
    mean(stam).toFixed(2))

  // ---------------------------------------------------------------- friendlies
  console.log('\n=== 5. THE FRIENDLIES AND THE INBOX SURVIVED IT ===')
  const { data: fs } = await db.from('friendlies').select('status')
  const byStatus = new Map<string, number>()
  for (const f of fs ?? []) byStatus.set(String(f.status), (byStatus.get(String(f.status)) ?? 0) + 1)
  console.log(`  friendlies: ${JSON.stringify(Object.fromEntries(byStatus))}`)
  const { count: notes } = await db.from('notifications')
    .select('id', { count: 'exact', head: true })
  say('the notifications are still there', (notes ?? 0) > 0, `${notes} rows`)
  const { count: friendlyMatches } = await db.from('matches')
    .select('id', { count: 'exact', head: true }).eq('is_friendly', true)
  console.log(`  friendly matches still in the table: ${friendlyMatches}`)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
