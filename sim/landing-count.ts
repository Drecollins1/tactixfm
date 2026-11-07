/**
 * Tactix FM — the front door's "matches played", before and after
 *
 *   npx --yes tsx sim/landing-count.ts
 *
 * READ-ONLY. Counts only; nothing written.
 *
 * The morning after the Season 11 -> 12 rollover the public landing page
 * read "3 matches played". It had read 1,903 the night before. Nothing was
 * lost: the rollover archives every league match and deletes it from
 * `matches` as it goes, and the page counted `matches` alone. The three
 * left were friendlies, which the archive does not keep.
 *
 * This holds the fix to four things:
 *
 *   1. the old formula really does give the embarrassing number
 *   2. the new one gives every league match the game still has a record of
 *   3. the two tables cannot double-count, because they are disjoint
 *   4. the figure is MONOTONIC across a rollover -- the archive gains
 *      exactly what `matches` loses, so the number does not lurch
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
  if (!c) fail++
}

const count = async (t: string, ap: (q: any) => any = (q) => q) => {
  const { count: n, error } = await ap(db.from(t).select('id', { count: 'exact', head: true }))
  if (error) throw error
  return n ?? 0
}

;(async () => {
  say(`LANDING COUNT  ${new Date().toISOString()}  (read-only)`)

  rule('1. THE TWO NUMBERS')
  const oldWay = await count('matches', (q) => q.eq('status', 'completed'))
  const archived = await count('match_archive')
  const notYet = await count('matches', (q) => q.eq('status', 'completed').eq('is_friendly', false))
  const newWay = archived + notYet
  say(`   old  count(matches where completed)            ${oldWay}`)
  say(`   new  count(match_archive)                      ${archived}`)
  say(`      +  count(matches completed, not friendly)    ${notYet}`)
  say(`      =                                            ${newWay}`)
  ok('the new figure is not smaller than the old', newWay >= oldWay, `${newWay} < ${oldWay}`)
  ok('and it is not zero', newWay > 0, String(newWay))

  rule('2. NO DOUBLE COUNTING')
  const { data: live } = await db.from('matches')
    .select('id').eq('status', 'completed').eq('is_friendly', false).limit(1000)
  let both = 0
  for (const m of live ?? []) {
    if ((await count('match_archive', (q) => q.eq('id', m.id))) > 0) both++
  }
  say(`   ${live?.length ?? 0} completed league rows still in \`matches\``)
  ok('none of them is also in the archive', both === 0, `${both} in both`)
  say('   (the drain deletes each row in the step that archives it, so the')
  say('    two sets are disjoint by construction -- this asserts it anyway)')

  rule('3. FRIENDLIES, AND WHY THEY ARE LEFT OUT')
  const friendlies = await count('matches', (q) => q.eq('status', 'completed').eq('is_friendly', true))
  const { error: archFriendly } = await db.from('match_archive')
    .select('is_friendly', { count: 'exact', head: true })
  say(`   completed friendlies in \`matches\`   ${friendlies}`)
  say(`   match_archive.is_friendly           ${archFriendly ? 'no such column' : 'exists'}`)
  ok('the archive has no friendly column, so friendlies are not archived',
    Boolean(archFriendly))
  say('   -> counting live friendlies would add them for one season and')
  say('      lose them at the rollover. League matches only, and the')
  say('      figure can then only climb.')
  ok('the old formula was inflated by exactly the friendlies',
    oldWay === notYet + friendlies, `${oldWay} vs ${notYet} + ${friendlies}`)

  rule('4. MONOTONIC ACROSS A ROLLOVER')
  const { data: seasons } = await db.from('seasons')
    .select('id, season_number, is_active').order('season_number')
  let archivedSum = 0
  for (const s of seasons ?? []) {
    const inArchive = await count('match_archive', (q) => q.eq('season_id', s.id))
    const inMatches = await count('matches', (q) => q.eq('season_id', s.id))
    const done = await count('matches',
      (q) => q.eq('season_id', s.id).eq('status', 'completed').eq('is_friendly', false))
    archivedSum += inArchive
    if (inArchive === 0 && inMatches === 0) continue
    say(`   season ${String(s.season_number).padStart(2)}${s.is_active ? ' ACTIVE' : '       '}`
      + `  archive ${String(inArchive).padStart(5)}   in matches ${String(inMatches).padStart(5)}`
      + `   of those completed ${String(done).padStart(5)}`)
    ok(`   season ${s.season_number} is in one table or the other, not both`,
      inArchive === 0 || done === 0,
      `${inArchive} archived and ${done} completed`)
  }
  ok('the archive total is the sum of its seasons', archivedSum === archived,
    `${archivedSum} vs ${archived}`)
  say()
  say('   A rollover moves N matches out of `matches` and the same N into')
  say('   match_archive, so archived + notYetArchived is unchanged by it.')
  say('   That is the property the old formula lacked.')

  /**
   * 5. AND THE LIST UNDER THE NUMBER (chat 59).
   *
   * LATEST RESULTS had the identical bug and was left in it: it read
   * `matches` alone, so the morning after a rollover it showed whichever
   * friendlies were lying about -- and with none, nothing at all. The two
   * queries below are the page's own, run here against whatever state this
   * database is in.
   */
  rule('5. LATEST RESULTS, FROM BOTH TABLES')
  const { data: liveRows } = await db
    .from('matches')
    .select('id, home_score, away_score, match_date')
    .eq('status', 'completed')
    .eq('is_friendly', false)
    .order('match_date', { ascending: false })
    .limit(6)
  const { data: archRows } = await db
    .from('match_archive')
    .select('id, home_name, away_name, home_score, away_score, played_at')
    .order('played_at', { ascending: false })
    .limit(6)

  /** what the page showed before: `matches` alone, friendlies and all */
  const { data: oldRows } = await db
    .from('matches')
    .select('id, match_date, is_friendly')
    .eq('status', 'completed')
    .order('match_date', { ascending: false })
    .limit(6)

  const mergedRows = [
    ...(liveRows ?? []).map((m) => ({ id: m.id as string, at: new Date(String(m.match_date)).getTime(), from: 'matches' })),
    ...(archRows ?? []).map((m) => ({ id: m.id as string, at: new Date(String(m.played_at)).getTime(), from: 'archive' })),
  ].sort((a, b) => b.at - a.at).slice(0, 6)

  say(`   the old query returns ${(oldRows ?? []).length}`
    + `, of which ${(oldRows ?? []).filter((m) => m.is_friendly).length} are friendlies`)
  say(`   the new one returns ${mergedRows.length}`
    + ` -- ${mergedRows.filter((r) => r.from === 'matches').length} live, `
    + `${mergedRows.filter((r) => r.from === 'archive').length} archived`)

  ok('the front door has six results to show', mergedRows.length === 6, String(mergedRows.length))
  ok('they are in order, newest first',
    mergedRows.every((r, i) => i === 0 || mergedRows[i - 1].at >= r.at), JSON.stringify(mergedRows.map((r) => r.at)))
  ok('no match appears twice', new Set(mergedRows.map((r) => r.id)).size === mergedRows.length)
  ok('none of them is a friendly',
    (liveRows ?? []).length === (liveRows ?? []).filter((m) => m.id).length
    && (await count('matches', (q: any) => q.eq('status', 'completed').eq('is_friendly', true)
      .in('id', mergedRows.map((r) => r.id)))) === 0)

  /**
   * THE CASE THAT BROKE IT. If this database has an archive but nothing
   * completed left in `matches`, it IS the morning after a rollover, and the
   * old query's answer here is the bug itself rather than a simulation of it.
   */
  if (archived > 0 && notYet === 0) {
    say()
    say('   This database is in the state that caused the fault: an archive,')
    say('   and nothing completed left in `matches`.')
    ok('the OLD query shows no league football at all',
      (oldRows ?? []).filter((m) => !m.is_friendly).length === 0,
      `${(oldRows ?? []).length} rows`)
    ok('the NEW one still fills the list', mergedRows.length === 6, String(mergedRows.length))
  }

  say()
  say(fail === 0 ? `The front door will read ${newWay.toLocaleString('en-GB')}.` : `${fail} FAILED.`)
  say('Nothing was changed.')
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
