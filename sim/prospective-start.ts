/**
 * Tactix FM — the policy starts here, and not before
 *
 *   npx --yes tsx sim/prospective-start.ts
 *   npx --yes tsx sim/prospective-start.ts restore      (after a crash)
 *
 * APPROVED BY OLA, 12 November 2026: suspensions start prospectively at
 * activation. Nothing is imposed, and no yellow accumulated, from a match
 * completed before the boundary.
 *
 * WHAT IS BEING CHECKED, which is the release step and not the policy:
 *
 *   1. it refuses to draw the boundary while a match is being played
 *   2. it excludes exactly the matches that are history, and records the
 *      boundary and the count
 *   3. nothing is imposed by it: no ban, no yellow, not one
 *   4. the commentary and the statistics are untouched, field for field --
 *      the cards stay in the record and on the screens that show them
 *   5. a second call changes nothing and says so
 *   6. and football played AFTER the boundary still earns a suspension,
 *      which is the half that makes the other five worth having
 *   7. the pass is INERT between the boundary and the confirmation, which
 *      is what removes the race with the new scheduler rather than
 *      outrunning it
 *   8. and a match the old engine played in that gap is excluded calmly,
 *      by name, before discipline is allowed to begin
 *
 * THE BENCH ONLY. The project is checked by name before the first write;
 * every row touched is recorded to .prospective-start/ first and put back
 * in a `finally`, on Ctrl-C, or afterwards with `restore`, and read back
 * field by field. The activation row this writes is a test artifact and is
 * deleted with the rest: the bench is not left marked as activated.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { assertBenchHttpUrl } from './benchOnly'

const SAVE = '.prospective-start/before.json'
const RESTORE_ONLY = process.argv.includes('restore')

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let pass = 0
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  if (cond) { pass++; say(`   PASS  ${what}${detail ? `  (${detail})` : ''}`) }
  else { fail.push(what); say(`   FAIL  ${what}${detail ? `  (${detail})` : ''}`) }
}

type Row = Record<string, unknown>

/** everything this harness writes, so the recording can put it back */
const MATCH_FIELDS = [
  'status', 'discipline_applied', 'commentary', 'match_stats', 'match_date',
  'home_score', 'away_score', 'started_at', 'full_time_at', 'stats_applied',
  'lineup_before', 'is_friendly', 'league_id',
] as const

interface Saved { matches: Row[]; players: Row[] }

async function main() {
  env()
  const URL = process.env.TEST_SUPABASE_URL
  const SECRET = process.env.TEST_SUPABASE_SECRET_KEY
  if (!URL || !SECRET) throw new Error('.env.test.local is incomplete')
  const ref = assertBenchHttpUrl(URL)
  const db: SupabaseClient = createClient(URL, SECRET, { auth: { persistSession: false } })
  say(`THE POLICY STARTS HERE, AND NOT BEFORE   ${new Date().toISOString()}`)
  say(`   target: ${ref} (bench)`)

  const putBack = async (s: Saved) => {
    for (const m of s.matches) {
      const patch: Row = {}
      for (const k of MATCH_FIELDS) patch[k] = (m as Row)[k] ?? null
      await db.from('matches').update(patch).eq('id', m.id as string)
    }
    for (const p of s.players) {
      const { id, ...rest } = p as { id: string }
      await db.from('players').update(rest).eq('id', id)
    }
    /* the activation row is this harness's, not the bench's */
    await db.from('discipline_activation').delete().eq('one', true)
    let off = 0
    for (const m of s.matches) {
      const { data } = await db.from('matches').select('*').eq('id', m.id as string).maybeSingle()
      for (const k of MATCH_FIELDS) {
        if (JSON.stringify((m as Row)[k] ?? null) !== JSON.stringify((data as Row | null)?.[k] ?? null)) {
          off++; say(`   OFF  match ${String(m.id).slice(0, 8)}.${k}`)
        }
      }
    }
    for (const p of s.players) {
      const { id, ...rest } = p as { id: string }
      const { data } = await db.from('players')
        .select('ban_matches, ban_since, ban_reason, bans, yellows_season')
        .eq('id', id).maybeSingle()
      for (const k of Object.keys(rest)) {
        if (JSON.stringify((rest as Row)[k] ?? null) !== JSON.stringify((data as Row | null)?.[k] ?? null)) {
          off++; say(`   OFF  player ${id.slice(0, 8)}.${k}`)
        }
      }
    }
    const { count } = await db.from('discipline_activation')
      .select('one', { count: 'exact', head: true })
    say(`   ${s.matches.length} matches and ${s.players.length} players read back,`
      + ` ${off} field(s) not as recorded · activation rows left: ${count ?? 0}`)
    return off === 0 && (count ?? 0) === 0
  }

  if (RESTORE_ONLY) {
    if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
    const good = await putBack(JSON.parse(readFileSync(SAVE, 'utf8')) as Saved)
    say(good ? 'put back from the recording.' : 'PUT BACK INCOMPLETE')
    process.exit(good ? 0 : 1)
  }

  /* ------------------------------------------------------- the stage -- */
  const { count: already } = await db.from('discipline_activation')
    .select('one', { count: 'exact', head: true })
  if ((already ?? 0) > 0) {
    throw new Error('the bench is already marked as activated: delete the'
      + ' discipline_activation row before running this')
  }

  const { data: club } = await db.from('clubs')
    .select('id, name').not('claimed_by', 'is', null).order('id').limit(1).maybeSingle()
  if (!club) throw new Error('no claimed club on the bench')

  /* the history: every match that is not still to be played */
  const { data: history } = await db.from('matches').select('*')
    .neq('status', 'scheduled').order('match_date').limit(60)
  if (!history || history.length < 3) throw new Error('the bench has too little history')

  /**
   * EVERY FIXTURE ALREADY PAST ITS KICKOFF TIME.
   *
   * 098 refuses to draw the boundary while one exists, because the old
   * scheduler would start it within the minute -- in the gap, with the old
   * engine. The bench has a couple left lying around from other work, so
   * they are recorded and moved out of reach for the run, exactly as the
   * release would wait for them to play.
   */
  const { data: overdue } = await db.from('matches').select('*')
    .eq('status', 'scheduled').lte('match_date', new Date().toISOString())

  /* and one fixture to play AFTER the boundary */
  const { data: ahead } = await db.from('matches').select('*')
    .eq('status', 'scheduled')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
    .order('match_date').limit(2)
  if (!ahead || ahead.length < 2) throw new Error('needs two scheduled fixtures')
  const FUTURE = (ahead as Row[])[0]
  /** the one section 6 has the OLD engine play, after the boundary */
  const OLD_ENGINE = (ahead as Row[])[1]

  const { data: squad } = await db.from('players')
    .select('id, name, position, ban_matches, ban_since, ban_reason, bans, yellows_season')
    .eq('club_id', club.id).order('id')
  if (!squad || squad.length < 2) throw new Error('that club has no players')
  const OLD = (squad as Row[]).find((p) => p.position !== 'GK')!
  const NEW_MAN = (squad as Row[]).filter((p) => p.position !== 'GK')[1]
  /** sent off in the match the old engine played, and so not suspended */
  const THIRD = (squad as Row[]).filter((p) => p.position !== 'GK')[2]

  mkdirSync('.prospective-start', { recursive: true })
  const touched = [...(history as Row[]), FUTURE, OLD_ENGINE,
    ...((overdue ?? []) as Row[]).filter((m) =>
      m.id !== FUTURE.id && m.id !== OLD_ENGINE.id)]
  const saved: Saved = {
    matches: touched.map((m) => {
      const row: Row = { id: m.id }
      for (const k of MATCH_FIELDS) row[k] = m[k] ?? null
      return row
    }),
    players: (squad as Row[]).map((p) => ({
      id: p.id, ban_matches: p.ban_matches, ban_since: p.ban_since,
      ban_reason: p.ban_reason, bans: p.bans, yellows_season: p.yellows_season,
    })),
  }
  writeFileSync(SAVE, JSON.stringify(saved, null, 1))
  say(`   ${club.name} · ${history.length} historical matches and 1 fixture ahead`
    + ` · ${squad.length} players recorded`)

  let restored = false
  const restore = async () => {
    if (restored) return
    restored = true
    rule('PUTTING THE BENCH BACK')
    const good = await putBack(saved)
    if (good) rmSync(SAVE, { force: true })
    else say(`   LEFT ${SAVE} IN PLACE: put it back with "restore"`)
  }
  process.on('SIGINT', () => { void restore().then(() => process.exit(130)) })

  const minsAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()
  const minsAhead = (n: number) => new Date(Date.now() + n * 60_000).toISOString()
  const matchNow = async (id: string) => (await db.from('matches')
    .select('*').eq('id', id).maybeSingle()).data as Row
  const manNow = async (id: string) => (await db.from('players')
    .select('ban_matches, yellows_season, bans').eq('id', id).maybeSingle()).data as Row
  const card = (minute: number, type: string, who: Row, team: string, redKind?: string) => ({
    minute, type, team, player: who.name, playerId: who.id,
    ...(redKind ? { redKind } : {}),
    commentary: `${String(who.name)}.`,
  })

  try {
    /* =============================================== 1. the staging ==== */
    rule('1. A SEASON OF HISTORY, WITH CARDS IN IT, AND NOBODY SUSPENDED')
    /**
     * This is production's state at the moment 090 lands: the column exists
     * and is false on every row, including matches played weeks ago.
     */
    for (const p of squad as Row[]) {
      await db.from('players').update({
        ban_matches: 0, ban_since: null, ban_reason: null, bans: [], yellows_season: 0,
      }).eq('id', p.id as string)
    }
    const first = (history as Row[])[0]
    const firstSide = first.home_club_id === club.id ? 'home' : 'away'
    const oldCards = [
      card(22, 'yellow_card', OLD, firstSide),
      card(61, 'red_card', OLD, firstSide, 'straight'),
    ]
    for (const m of history as Row[]) {
      await db.from('matches').update({
        discipline_applied: false,
        ...(m.id === first.id ? { commentary: oldCards } : {}),
      }).eq('id', m.id as string)
    }
    const { count: outstanding } = await db.from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('discipline_applied', false).neq('status', 'scheduled')
    ok('every match already played is outstanding, as it would be on the day',
      (outstanding ?? 0) === history.length, `${outstanding ?? 0} of ${history.length}`)
    ok('and a straight red is sitting in one of them',
      JSON.stringify((await matchNow(first.id as string)).commentary).includes('straight'))

    /* ====================================== 2. the settled window ====== */
    rule('2. IT WILL NOT DRAW THE LINE UNLESS THE WINDOW IS REALLY CLEAR')
    await db.from('matches').update({ status: 'live' }).eq('id', first.id as string)
    const refused = await db.rpc('activate_discipline')
    ok('a live match refuses the activation outright',
      /NOT_A_SETTLED_WINDOW/.test(refused.error?.message ?? ''),
      refused.error?.message ?? 'it went ahead')
    const { count: none } = await db.from('discipline_activation')
      .select('one', { count: 'exact', head: true })
    ok('and nothing was written: no boundary, no exclusion',
      (none ?? 0) === 0, String(none ?? 0))
    await db.from('matches').update({ status: first.status }).eq('id', first.id as string)

    /**
     * AND A FIXTURE ALREADY PAST ITS KICKOFF TIME.
     *
     * This is the one that keeps the gap empty. A due fixture will be
     * started by the scheduler within the minute, and in the gap that
     * scheduler is the OLD one -- so the match would be played by the old
     * engine and the release would have to deal with it afterwards.
     */
    await db.from('matches').update({ match_date: minsAgo(5) }).eq('id', FUTURE.id as string)
    const dueOne = await db.rpc('activate_discipline')
    ok('a fixture already due refuses it too',
      /FIXTURES_ALREADY_DUE/.test(dueOne.error?.message ?? ''),
      dueOne.error?.message ?? 'it went ahead')

    /* AND TOO LITTLE ROOM BEFORE THE NEXT ONE.
       Everything else due is moved out of reach first, or the refusal
       above answers again -- which is the right precedence and the wrong
       thing to be measuring here. */
    for (const m of ((overdue ?? []) as Row[]).filter((x) => x.id !== FUTURE.id)) {
      await db.from('matches').update({ match_date: minsAhead(60 * 24 * 7) })
        .eq('id', m.id as string)
    }
    await db.from('matches').update({ match_date: minsAhead(10) }).eq('id', FUTURE.id as string)
    const tooTight = await db.rpc('activate_discipline')
    ok('and ten minutes to the next kickoff is not enough room',
      /NOT_ENOUGH_CLEAR_TIME/.test(tooTight.error?.message ?? ''),
      tooTight.error?.message ?? 'it went ahead')
    ok('still nothing written by any of the three refusals',
      ((await db.from('discipline_activation')
        .select('one', { count: 'exact', head: true })).count ?? 0) === 0)

    /* out of reach, as the release would simply wait for them to play */
    for (const m of [...((overdue ?? []) as Row[]), FUTURE, OLD_ENGINE]) {
      await db.from('matches').update({ match_date: minsAhead(60 * 24 * 7) })
        .eq('id', m.id as string)
    }

    /* and there is nothing for 097 to do while there is no boundary */
    const tooSoon = await db.rpc('exclude_old_engine_match', { p_match: first.id })
    ok('and no match can be excluded by hand before the line exists',
      /ACTIVATION_FIRST/.test(tooSoon.error?.message ?? ''),
      tooSoon.error?.message ?? 'it went ahead')

    /* ============================================= 3. the boundary ===== */
    rule('3. THE LINE, DRAWN ONCE, WITH ITS COUNT WRITTEN DOWN')
    const before = new Map<string, string>()
    for (const m of history as Row[]) {
      const now = await matchNow(m.id as string)
      before.set(m.id as string, JSON.stringify({
        commentary: now.commentary, match_stats: now.match_stats,
        home_score: now.home_score, away_score: now.away_score,
        status: now.status, match_date: now.match_date,
      }))
    }

    const out = await db.rpc('activate_discipline')
    const said = (out.data ?? {}) as {
      already?: boolean; activatedAt?: string; matchesExcluded?: number
      newestExcluded?: string; nextKickoff?: string; minutesClear?: number
      playersCarryingAtActivation?: number; appLiveAt?: string | null
    }
    ok('it ran, and says how many matches it excluded',
      !out.error && said.already === false && said.matchesExcluded === history.length,
      JSON.stringify(said))
    ok('and records the exact boundary',
      typeof said.activatedAt === 'string' && !Number.isNaN(Date.parse(said.activatedAt!)),
      String(said.activatedAt))
    ok('with the room it had, written down beside it',
      (said.minutesClear ?? 0) >= 45, String(said.minutesClear))
    ok('and the application is NOT live yet',
      said.appLiveAt === null || said.appLiveAt === undefined, String(said.appLiveAt))
    const { count: left } = await db.from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('discipline_applied', false).neq('status', 'scheduled')
    ok('no match already played is outstanding any more',
      (left ?? 0) === 0, String(left ?? 0))

    /* ---- and nothing was imposed by it ------------------------------- */
    const oldMan = await manNow(OLD.id as string)
    ok('the straight red in the history imposed NOTHING',
      (oldMan.ban_matches as number) === 0 && (oldMan.bans as unknown[]).length === 0,
      `${String(oldMan.ban_matches)} · ${JSON.stringify(oldMan.bans)}`)
    ok('and the yellow beside it was not accumulated',
      (oldMan.yellows_season as number) === 0, String(oldMan.yellows_season))
    const { count: anyone } = await db.from('players')
      .select('id', { count: 'exact', head: true }).gt('ban_matches', 0)
    ok('nobody anywhere on the bench came out of it suspended',
      (anyone ?? 0) === 0, String(anyone ?? 0))

    /* ---- and the record itself is intact ----------------------------- */
    let changed = 0
    for (const m of history as Row[]) {
      const now = await matchNow(m.id as string)
      const after = JSON.stringify({
        commentary: now.commentary, match_stats: now.match_stats,
        home_score: now.home_score, away_score: now.away_score,
        status: now.status, match_date: now.match_date,
      })
      if (after !== before.get(m.id as string)) changed++
    }
    ok('the commentary, the statistics, the scores and the dates are untouched',
      changed === 0, `${changed} match(es) differed`)

    /* ================================================ 4. the retry ===== */
    rule('4. A SECOND CALL CHANGES NOTHING AND SAYS SO')
    const again = await db.rpc('activate_discipline')
    const twice = (again.data ?? {}) as { already?: boolean; matchesExcluded?: number
      activatedAt?: string }
    ok('it answers "already", with the first call\'s own numbers',
      twice.already === true && twice.matchesExcluded === said.matchesExcluded
      && twice.activatedAt === said.activatedAt, JSON.stringify(twice))
    const { count: rows } = await db.from('discipline_activation')
      .select('one', { count: 'exact', head: true })
    ok('and there is still exactly one boundary on record',
      (rows ?? 0) === 1, String(rows ?? 0))

    /* ================================== 5. the pass is inert yet ======= */
    rule('5. AND NOTHING IS DISCIPLINED UNTIL THE NEW APP IS CONFIRMED LIVE')
    /**
     * THE RACE, REMOVED RATHER THAN OUTRUN.
     *
     * Between the boundary and the deployment the OLD application is
     * still running, and it can still start and finish a fixture. The
     * first tick of the new code would discipline that match within the
     * minute -- long before anybody could read a list and exclude it by
     * hand, and excluding it afterwards is no answer, because by then
     * real players are suspended.
     *
     * So the pass does nothing at all until confirm_app_live(). Here is
     * that match, completed in the gap, and here is the pass declining to
     * touch it.
     */
    const oldSide = OLD_ENGINE.home_club_id === club.id ? 'home' : 'away'
    const inTheGap = new Date(Date.parse(said.activatedAt!) + 120_000).toISOString()
    await db.from('matches').update({
      status: 'completed', is_friendly: false, discipline_applied: false,
      match_date: inTheGap, started_at: inTheGap, full_time_at: inTheGap,
      stats_applied: true, lineup_before: null,
      commentary: [card(60, 'red_card', THIRD, oldSide, 'straight')],
    }).eq('id', OLD_ENGINE.id as string)

    const inert = await db.rpc('apply_due_discipline', { p_max: 50 })
    const waited = (inert.data ?? {}) as { processed?: number; skipped?: string }
    ok('the catch-up pass does nothing, and says what it is waiting for',
      waited.processed === 0 && waited.skipped === 'AWAITING_APP_CONFIRMATION',
      JSON.stringify(waited))
    ok('so the sending-off in the old engine match imposed nothing',
      ((await manNow(THIRD.id as string)).ban_matches as number) === 0,
      String((await manNow(THIRD.id as string)).ban_matches))
    const oneMatch = await db.rpc('apply_match_discipline', { p_match: OLD_ENGINE.id })
    ok('and a direct call on that match is refused the same way',
      ((oneMatch.data ?? {}) as { skipped?: string }).skipped === 'AWAITING_APP_CONFIRMATION',
      JSON.stringify(oneMatch.data ?? oneMatch.error).slice(0, 120))
    ok('the match is still unclaimed, so nothing has been half-done to it',
      (await matchNow(OLD_ENGINE.id as string)).discipline_applied === false)

    /* =========================== 6. excluded, and only then confirmed == */
    rule('6. THE OLD-ENGINE MATCH IS EXCLUDED BY NAME, AND ONLY THEN DOES IT BEGIN')
    const tooEarly = await db.rpc('confirm_app_live')
    ok('confirming is refused while that match is outstanding, and it is named',
      /OLD_ENGINE_MATCHES_OUTSTANDING/.test(tooEarly.error?.message ?? '')
      && (tooEarly.error?.message ?? '').includes(String(OLD_ENGINE.id)),
      (tooEarly.error?.message ?? 'it went ahead').slice(0, 160))

    const excluded = await db.rpc('exclude_old_engine_match', { p_match: OLD_ENGINE.id })
    const ex = (excluded.data ?? {}) as {
      already?: boolean; began?: string; oldEngineMatches?: string[]
    }
    ok('the match the old engine played can be excluded by id',
      !excluded.error && ex.already === false,
      excluded.error?.message ?? JSON.stringify(ex).slice(0, 140))
    ok('and the record says which match it was',
      (ex.oldEngineMatches ?? []).includes(OLD_ENGINE.id as string),
      JSON.stringify(ex.oldEngineMatches))

    const live = await db.rpc('confirm_app_live')
    const confirmed = (live.data ?? {}) as { appLiveAt?: string; outstandingAccepted?: number }
    ok('now the application can be confirmed live',
      !live.error && typeof confirmed.appLiveAt === 'string',
      live.error?.message ?? JSON.stringify(confirmed).slice(0, 140))
    ok('with nothing outstanding when it was',
      confirmed.outstandingAccepted === 0, String(confirmed.outstandingAccepted))
    const twiceLive = await db.rpc('confirm_app_live')
    ok('and confirming twice changes nothing',
      ((twiceLive.data ?? {}) as { already?: boolean }).already === true,
      JSON.stringify(twiceLive.data ?? twiceLive.error).slice(0, 120))

    const sweptAgain = await db.rpc('apply_due_discipline', { p_max: 50 })
    ok('the pass now runs, and has nothing left to do',
      ((sweptAgain.data ?? {}) as { processed?: number }).processed === 0,
      JSON.stringify(sweptAgain.data ?? {}))
    ok('the sending-off in the excluded match still imposed nothing',
      ((await manNow(THIRD.id as string)).ban_matches as number) === 0,
      String((await manNow(THIRD.id as string)).ban_matches))

    const twiceOut = await db.rpc('exclude_old_engine_match', { p_match: OLD_ENGINE.id })
    ok('excluding it twice changes nothing and says so',
      ((twiceOut.data ?? {}) as { already?: boolean }).already === true,
      JSON.stringify(twiceOut.data ?? twiceOut.error).slice(0, 140))

    /* ---- and it cannot be used on anything else ---------------------- */
    await db.from('matches').update({ discipline_applied: false })
      .eq('id', first.id as string)
    const tooOld = await db.rpc('exclude_old_engine_match', { p_match: first.id })
    ok('a match from BEFORE the line is refused: the activation covers it',
      /BEFORE_THE_BOUNDARY/.test(tooOld.error?.message ?? ''),
      tooOld.error?.message ?? 'it went ahead')
    await db.from('matches').update({ discipline_applied: true })
      .eq('id', first.id as string)

    const { data: notYet } = await db.from('matches').select('id')
      .eq('status', 'scheduled').limit(1).maybeSingle()
    const unplayed = await db.rpc('exclude_old_engine_match', { p_match: notYet?.id })
    ok('and a fixture still to play is refused: it will be played in full',
      /NOT_STARTED/.test(unplayed.error?.message ?? ''),
      unplayed.error?.message ?? 'it went ahead')

    /* ============================================ 7. and from here ===== */
    rule('7. BUT FOOTBALL PLAYED AFTER THE LINE STILL EARNS A SUSPENSION')
    /**
     * The half that makes the rest worth having. A fixture completed after
     * the boundary, with a straight red in it, going through the real
     * catch-up pass -- the same one that found nothing to do above.
     */
    const futureSide = FUTURE.home_club_id === club.id ? 'home' : 'away'
    const later = new Date(Date.parse(said.activatedAt!) + 60_000).toISOString()
    await db.from('matches').update({
      status: 'completed', is_friendly: false, discipline_applied: false,
      match_date: later, started_at: later, full_time_at: later,
      stats_applied: true, lineup_before: null,
      commentary: [card(50, 'red_card', NEW_MAN, futureSide, 'straight')],
    }).eq('id', FUTURE.id as string)

    const swept = await db.rpc('apply_due_discipline', { p_max: 50 })
    const done = (swept.data ?? {}) as { processed?: number; matches?: unknown[] }
    ok('the catch-up pass has exactly one match to do: the new one',
      done.processed === 1, JSON.stringify(done.processed))
    const newMan = await manNow(NEW_MAN.id as string)
    ok('and the sending-off in it carries its three matches',
      (newMan.ban_matches as number) === 3, String(newMan.ban_matches))
    const stillClear = await manNow(OLD.id as string)
    ok('while the man sent off before the line is still not suspended',
      (stillClear.ban_matches as number) === 0, String(stillClear.ban_matches))
  } finally {
    await restore()
  }

  say()
  say('='.repeat(64))
  if (fail.length) {
    say(`${pass} passed, ${fail.length} FAILED`)
    for (const f of fail) say('  FAIL  ' + f)
    process.exit(1)
  }
  say(`Every check passed (${pass}).`)
}

main().catch((e: unknown) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
