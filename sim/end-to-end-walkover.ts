/**
 * Tactix FM — the whole resolution path, on real tables (chat 60)
 *
 *   TACTIX_ENFORCE_SHORT_SIDES=1 npx --yes tsx sim/end-to-end-walkover.ts
 *
 * THE BENCH ONLY, AND IT WRITES. Migrations 085 and 086 must already be
 * applied there. It thins two squads, plays the fixtures, resolves them and
 * reads the league table back -- on the bench's own tables, not a scratch
 * schema, because the point is to exercise the real columns, the real
 * triggers and the real TypeScript rather than a miniature of them.
 *
 * Ola, chat 60: "Test the complete resolution path, including retries and
 * concurrent calls, through to league tables and displayed results."
 *
 * sim/forfeit.ts proves resolve_forfeit in isolation, including a genuine
 * two-session race. sim/abandoned.ts proves the abandonment arithmetic and
 * the once-only guarantees. THIS joins them to the code that actually runs:
 *
 *   the scheduler's own query
 *     -> lib/playMatch.ts, which throws CannotFieldSide
 *       -> the route's resolveForfeit(), retries and all
 *         -> resolve_forfeit() in the database
 *           -> league_clubs, read back
 *             -> and the rows the pages will draw from
 *
 * ---------------------------------------------------------------------
 * THE SAFETY GATE IS THE FIRST THING IN THE FILE AND IT IS NOT OPTIONAL.
 *
 * This script awards 3-0 defeats and empties Starting XIs. Pointed at
 * production it would do that to real managers' clubs. sim/env.ts loads
 * .env.local, which IS production, so it is deliberately not imported:
 * the environment is built here from .env.test.local and then checked
 * against the production project ref before a single module that can
 * reach a database is allowed to load.
 * ---------------------------------------------------------------------
 */
import { readFileSync } from 'node:fs'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  const k = line.slice(0, at).trim()
  process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

// the names lib/supabaseAdmin.ts reads, pointed at the bench
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.TEST_SUPABASE_URL
process.env.SUPABASE_SECRET_KEY = process.env.TEST_SUPABASE_SECRET_KEY

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const pg = process.env.TEST_PG ?? ''

if (!url || !pg) {
  console.error('TEST_SUPABASE_URL and TEST_PG must both be set.')
  process.exit(2)
}
if (url.includes(PRODUCTION_REF) || pg.includes(PRODUCTION_REF)) {
  console.error('REFUSING TO RUN: that is the production project.')
  process.exit(2)
}
if (!url.includes(BENCH_REF) || !pg.includes(BENCH_REF)) {
  console.error(`REFUSING TO RUN: expected the bench (${BENCH_REF}), got ${url}`)
  process.exit(2)
}

async function main() {
  // imported only AFTER the gate above, because importing them builds a
  // client from whatever is in the environment at that moment
  const { Client } = await import('pg')
  const { playMatch, CannotFieldSide } = await import('../lib/playMatch')
  const { ENFORCE_SHORT_SIDES } = await import('../lib/engine/match-engine')
  const { awardedFrom, standingFor } = await import('../lib/forfeit')
  const { formByClub } = await import('../lib/leagueForm')

  if (!ENFORCE_SHORT_SIDES) {
    console.error('Run this with TACTIX_ENFORCE_SHORT_SIDES=1 -- it tests the enforced path.')
    process.exit(2)
  }

  let fail = 0
  const say = (s = '') => console.log(s)
  const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
  const ok = (name: string, cond: boolean, got = '') => {
    say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
    if (!cond) fail++
  }

  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows

  say(`THE WHOLE PATH   bench ${BENCH_REF}, real tables`)

  /**
   * EVERYTHING HAPPENS INSIDE ONE TRANSACTION THAT IS ROLLED BACK, so the
   * bench is left exactly as it was found -- but the TypeScript above talks
   * to the bench over HTTP on its OWN connection, which cannot see an
   * uncommitted transaction. So the squad changes have to be committed for
   * playMatch to see them, and undone by hand at the end. The undo is in a
   * finally block and is checked.
   */
  const undo: string[] = []

  try {
    const league = (await q('select id, name from leagues limit 1'))[0]

    /**
     * FIXTURES BETWEEN CLUBS THAT COULD PLAY TODAY.
     *
     * The first draft took the two earliest fixtures and one of them named
     * 'both' when it should have named 'away' -- because the bench is a
     * rehearsal copy and one of those clubs already had two goalkeepers in
     * its eleven, so it failed the rule before anything was thinned. A
     * test that starts from an illegal squad cannot tell a correct answer
     * from a lucky one.
     *
     * (Production, read with paging, has no such club: all 100 field
     * between seven and eleven fit men with exactly one fit goalkeeper.
     * The bench is simply older.)
     */
    const legal = `(select count(*) from players p where p.club_id = %C%
        and p.squad_role = 'Starting XI' and coalesce(p.injured_for, 0) = 0) between 7 and 11
      and (select count(*) from players p where p.club_id = %C%
        and p.squad_role = 'Starting XI' and p.position = 'GK'
        and coalesce(p.injured_for, 0) = 0) = 1`
    const fixtures = await q(
      `select m.id, m.home_club_id, m.away_club_id, h.name as home, a.name as away
         from matches m
         join clubs h on h.id = m.home_club_id
         join clubs a on a.id = m.away_club_id
        where m.status = 'scheduled' and m.league_id = $1
          and ${legal.replace(/%C%/g, 'm.home_club_id')}
          and ${legal.replace(/%C%/g, 'm.away_club_id')}
        order by m.match_date limit 60`, [league.id])

    /**
     * SIX DISTINCT CLUBS, WHICH THE FIRST THREE FIXTURES ARE NOT.
     *
     * This took the first three and `limit 3` was the whole of the choosing.
     * On the bench as it stands after the 1 November rollover, the three
     * earliest fixtures in Bronze League 1 all have the same home club -- so
     * thinning that club for the DOUBLE-forfeit fixture also thinned it in
     * the SINGLE-forfeit one, and the fixture meant to name one side named
     * both. Seven assertions failed and every one of them was the test
     * contradicting its own setup: the rule was right throughout.
     *
     * A fixture list is league data and it changes every season, so the
     * harness picks rather than assumes, and says plainly when it cannot.
     * (chat 61)
     */
    const picked: typeof fixtures = []
    const taken = new Set<string>()
    for (const f of fixtures) {
      const h = String(f.home_club_id)
      const a = String(f.away_club_id)
      if (taken.has(h) || taken.has(a)) continue
      picked.push(f)
      taken.add(h); taken.add(a)
      if (picked.length === 3) break
    }

    if (picked.length < 3) {
      console.error(`The bench has ${fixtures.length} fixtures between clubs that could`
        + ` field a legal side, but only ${picked.length} of them can be chosen without`
        + ' reusing a club. Needs 3 fixtures over 6 distinct clubs.')
      process.exit(2)
    }

    const [one, two, three] = picked
    say(`   league   ${league.name}`)
    say(`   fixture  ${one.home} v ${one.away}   (one side will be short)`)
    say(`   fixture  ${two.home} v ${two.away}   (both sides will be short)`)
    say(`   fixture  ${three.home} v ${three.away}   (two sessions will race for it)`)

    /* asserted, not assumed: a reused club silently turns case 1 into case 2 */
    ok('the three fixtures are between six different clubs', taken.size === 6,
      `${taken.size} distinct clubs`)

    /**
     * THE UNDO IS REGISTERED BEFORE ANYTHING IS CHANGED.
     *
     * It was built at the end of the happy path first time round, so when
     * an assertion threw halfway the finally block ran with a half-empty
     * list and left two forfeits and six moved league rows behind on the
     * bench. A rollback that only works when nothing goes wrong is not a
     * rollback.
     */
    undo.push(
      `update matches set status='scheduled', forfeit=null, home_score=null,`
      + ` away_score=null, stats_applied=false, fatigue_applied=false,`
      + ` abandoned=null, awarded_home=null, awarded_away=null`
      + ` where id in ('${one.id}', '${two.id}', '${three.id}')`,
      `update league_clubs set played=0, won=0, drawn=0, lost=0, forfeited=0,`
      + ` goals_for=0, goals_against=0, points=0 where league_id='${league.id}'`,
    )

    /* ------------------------------------------------------------- setup */
    // the table as it stands, so every number below is a difference
    const before = await q(
      `select club_id, played, won, drawn, lost, forfeited, goals_for,
              goals_against, points from league_clubs where league_id = $1`, [league.id])
    const was = new Map(before.map((r) => [r.club_id as string, r]))

    /**
     * THIN THE SQUADS BY MOVING MEN OUT OF THE ELEVEN, not by deleting
     * them. It is reversible, and it is also what actually happens in the
     * game: retirement empties the XI, it does not delete rows.
     */
    const thin = async (club: string, keep: number) => {
      const xi = await q(
        `select id from players where club_id = $1 and squad_role = 'Starting XI'
          order by position <> 'GK', overall_rating desc`, [club])
      const out = xi.slice(keep).map((r) => r.id as string)
      if (out.length === 0) return
      await q(`update players set squad_role = 'Reserve' where id = any($1::uuid[])`, [out])
      undo.push(`update players set squad_role = 'Starting XI' where id = any('{${out.join(',')}}'::uuid[])`)
      say(`   thinned ${club.slice(0, 8)} to ${keep} in the eleven`)
    }

    await thin(one.away_club_id, 5)        // one side cannot field a team
    await thin(two.home_club_id, 4)        // neither can
    await thin(two.away_club_id, 6)

    /* ------------------------------------------------------------- 1 */
    rule('1. THE SCHEDULER MEETS A FIXTURE IT CANNOT PLAY')
    /**
     * playMatch is called exactly as /api/simulate-due calls it. Its own
     * claim-and-release is in play here too: it sets the fixture to
     * in_progress, finds the squad, and puts it back to scheduled on the
     * way out -- so resolve_forfeit afterwards finds a 'scheduled' row,
     * which is what it claims on.
     */
    const seen: { side: string; why: string }[] = []
    for (const f of [one, two]) {
      try {
        await playMatch(f.id as string)
        ok(`${f.home} v ${f.away} should NOT have played`, false, 'it played')
      } catch (err) {
        if (err instanceof CannotFieldSide) {
          seen.push({ side: err.side, why: err.message })
          say(`   ${String(f.home).slice(0, 18).padEnd(18)} -> ${err.side.padEnd(5)} ${err.message}`)
        } else {
          ok(`${f.home} v ${f.away} threw the wrong error`, false,
            err instanceof Error ? err.message : 'unknown')
        }
      }
    }
    ok('the first fixture named one side', seen[0]?.side === 'away', seen[0]?.side)
    ok('the second named both', seen[1]?.side === 'both', seen[1]?.side)

    const statuses = await q(
      `select id, status from matches where id = any($1::uuid[])`,
      [[one.id, two.id]])
    ok('and BOTH FIXTURES ARE BACK AT scheduled, not stuck in_progress',
      statuses.every((r) => r.status === 'scheduled'),
      JSON.stringify(statuses.map((r) => r.status)))
    say('   -> which is the state resolve_forfeit claims on. If playMatch')
    say('      left them in_progress the walkover could never be awarded.')

    /* ------------------------------------------------------------- 2 */
    rule('2. THE ROUTE RESOLVES THEM, RETRIES AND ALL')
    /**
     * The route's own resolveForfeit, reproduced here: three attempts, and
     * `claimed: false` treated as a success because it means somebody else
     * got there first.
     */
    const resolve = async (match: string, side: string) => {
      let last = 'unknown'
      for (let n = 0; n < 3; n++) {
        try {
          const r = await q('select resolve_forfeit($1, $2) as out', [match, side])
          return r[0].out as { claimed: boolean }
        } catch (e) { last = (e as Error).message }
      }
      throw new Error(last)
    }

    const r1 = await resolve(one.id as string, seen[0].side)
    const r2 = await resolve(two.id as string, seen[1].side)
    ok('the first was claimed', r1.claimed === true)
    ok('the second was claimed', r2.claimed === true)

    // THE RETRY, which is the thing that must not pay twice
    const again = [
      await resolve(one.id as string, seen[0].side),
      await resolve(one.id as string, seen[0].side),
      await resolve(two.id as string, seen[1].side),
    ]
    ok('and calling it again, three times over, claims nothing',
      again.every((r) => r.claimed === false), JSON.stringify(again))

    // TWO CALLERS AT THE SAME INSTANT, on a third fixture and two real
    // connections -- the scheduler overlapping itself
    const third = three
    const a = new Client({ connectionString: pg })
    const b = new Client({ connectionString: pg })
    await a.connect(); await b.connect()
    const [ra, rb] = await Promise.all([
      a.query('select resolve_forfeit($1, $2) as out', [third.id, 'home']),
      b.query('select resolve_forfeit($1, $2) as out', [third.id, 'home']),
    ])
    await a.end(); await b.end()
    const claimedBy = [ra.rows[0].out.claimed, rb.rows[0].out.claimed]
    say(`   two sessions racing the same fixture: ${JSON.stringify(claimedBy)}`)
    ok('EXACTLY ONE OF THEM WON', claimedBy.filter(Boolean).length === 1,
      JSON.stringify(claimedBy))

    /* ------------------------------------------------------------- 3 */
    rule('3. THE LEAGUE TABLE')
    const after = await q(
      `select lc.club_id, c.name, lc.played, lc.won, lc.drawn, lc.lost, lc.forfeited,
              lc.goals_for, lc.goals_against, lc.points
         from league_clubs lc join clubs c on c.id = lc.club_id
        where lc.league_id = $1 and lc.played > 0 order by c.name`, [league.id])

    say('                              P   W   D   L   F  GF  GA  Pts')
    for (const r of after) {
      say(`   ${String(r.name).slice(0, 24).padEnd(24)}`
        + [r.played, r.won, r.drawn, r.lost, r.forfeited, r.goals_for, r.goals_against, r.points]
          .map((x) => String(x).padStart(3)).join(' '))
    }

    ok('played = won + drawn + lost + forfeited, for every club that moved',
      after.every((r) => r.played === r.won + r.drawn + r.lost + r.forfeited))

    const row = (id: string) => after.find((r) => r.club_id === id)
    const winner = row(one.home_club_id as string)!
    const loser = row(one.away_club_id as string)!
    const dh = row(two.home_club_id as string)!
    const da = row(two.away_club_id as string)!
    const delta = (r: Record<string, number>, k: string, id: string) =>
      Number(r[k]) - Number((was.get(id) as Record<string, number> | undefined)?.[k] ?? 0)

    ok('the club that turned up took three points',
      delta(winner, 'points', one.home_club_id as string) === 3
      && delta(winner, 'goals_for', one.home_club_id as string) === 3)
    ok('the club that could not took the 3-0 defeat',
      delta(loser, 'lost', one.away_club_id as string) === 1
      && delta(loser, 'goals_against', one.away_club_id as string) === 3
      && delta(loser, 'points', one.away_club_id as string) === 0)
    ok('NEITHER CLUB IN THE DOUBLE FORFEIT TOOK A POINT',
      delta(dh, 'points', two.home_club_id as string) === 0
      && delta(da, 'points', two.away_club_id as string) === 0)
    ok('nor a draw',
      delta(dh, 'drawn', two.home_club_id as string) === 0
      && delta(da, 'drawn', two.away_club_id as string) === 0)
    ok('nor a goal, either way',
      delta(dh, 'goals_for', two.home_club_id as string) === 0
      && delta(dh, 'goals_against', two.home_club_id as string) === 0)
    ok('but both were counted as having played, and as forfeits',
      delta(dh, 'played', two.home_club_id as string) === 1
      && delta(dh, 'forfeited', two.home_club_id as string) === 1
      && delta(da, 'forfeited', two.away_club_id as string) === 1)

    /* ------------------------------------------------------------- 4 */
    rule('4. NOTHING REACHED THE PLAYERS, BECAUSE NO FOOTBALL WAS PLAYED')
    /**
     * ONLY THE COLUMNS THIS DATABASE ACTUALLY HAS. The bench predates 034,
     * so it has apps but not goals, assists or clean_sheets -- and asking
     * for a column that is not there fails the whole query rather than the
     * one check, which is how the first run of this file died after its
     * assertions had already passed.
     */
    const cols = (await q(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'players'
          and column_name in ('apps','goals','assists','clean_sheets','freshness','injured_for')`
    )).map((r) => r.column_name as string)
    const dirty = cols
      .map((c) => (c === 'freshness' ? 'freshness < 100' : `coalesce(${c}, 0) > 0`))
      .join(' or ')
    say(`   checking: ${cols.join(', ')}`)
    const touched = await q(
      `select count(*)::int as n from players
        where club_id = any($1::uuid[]) and (${dirty})`,
      [[one.home_club_id, one.away_club_id, two.home_club_id, two.away_club_id]])
    ok('no appearances, tiredness or injuries -- nothing reached a player',
      touched[0].n === 0, `${touched[0].n} players were touched`)

    const flags = await q(
      `select id, stats_applied, fatigue_applied, status from matches
        where id = any($1::uuid[])`, [[one.id, two.id]])
    ok('and both fixtures are flagged done, so nothing can pick them up later',
      flags.every((r) => r.status === 'completed' && r.stats_applied && r.fatigue_applied),
      JSON.stringify(flags))

    /* ------------------------------------------------------------- 5 */
    rule('5. THE ROWS THE PAGES WILL DRAW FROM')
    /**
     * The last link. The table page reads league_clubs (above) and the
     * matches themselves for the form strip; the fixtures page and the
     * front page read the same rows. So the rows are read back exactly as
     * those queries read them, and put through the real display functions.
     */
    const asPages = await q(
      `select home_club_id, away_club_id, home_score, away_score, match_date,
              forfeit, awarded_home, awarded_away
         from matches where id = any($1::uuid[]) order by match_date`,
      [[one.id, two.id]])

    for (const m of asPages) {
      const played = { home: m.home_score as number, away: m.away_score as number }
      const award = m.awarded_home === null
        ? played
        : { home: m.awarded_home as number, away: m.awarded_away as number }
      say(`   stored ${played.home}-${played.away}  forfeit=${m.forfeit}`
        + `  -> shown ${award.home}-${award.away}`
        + `  home takes ${standingFor(m.forfeit as never, true, award)},`
        + ` away takes ${standingFor(m.forfeit as never, false, award)}`)
    }

    ok('a pre-match forfeit stores the 3-0 in the score itself',
      asPages[0].home_score === 3 && asPages[0].away_score === 0
      && asPages[0].awarded_home === null,
      `${asPages[0].home_score}-${asPages[0].away_score}`)
    say('   -> no awarded_* columns for this one, and that is correct: no')
    say('      football was played, so there is no other score to keep.')

    const strip = formByClub(asPages.map((m) => ({
      homeClubId: m.home_club_id as string,
      awayClubId: m.away_club_id as string,
      homeScore: m.home_score as number,
      awayScore: m.away_score as number,
      at: m.match_date as string,
      forfeit: m.forfeit as 'home' | 'away' | 'both' | null,
      awardedHome: m.awarded_home as number | null,
      awardedAway: m.awarded_away as number | null,
    })))
    say(`   form strips: ${[...strip].map(([k, v]) => `${k.slice(0, 8)}=${v.join('')}`).join('  ')}`)
    ok('the walkover winner shows W and the loser L',
      strip.get(one.home_club_id as string)?.join('') === 'W'
      && strip.get(one.away_club_id as string)?.join('') === 'L')
    ok('BOTH CLUBS IN THE DOUBLE FORFEIT SHOW F, NOT D',
      strip.get(two.home_club_id as string)?.join('') === 'F'
      && strip.get(two.away_club_id as string)?.join('') === 'F',
      `${strip.get(two.home_club_id as string)} / ${strip.get(two.away_club_id as string)}`)

    const awardCheck = awardedFrom('both', { home: 0, away: 0 })
    ok('and the double forfeit is 0-0 with no winner',
      awardCheck.home === 0 && awardCheck.away === 0)

    say()
    say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
  } finally {
    rule('PUTTING THE BENCH BACK')
    for (const sql of undo) {
      try { await c.query(sql) } catch (e) { say(`   FAILED: ${(e as Error).message}`) }
    }
    const left = await q(
      `select count(*)::int as n from matches where forfeit is not null`)
    const moved = await q(
      `select count(*)::int as n from league_clubs where played > 0`)
    const benched = await q(
      `select count(*)::int as n from clubs c where (
         select count(*) from players p where p.club_id = c.id
           and p.squad_role = 'Starting XI') <> 11`)
    say(`   forfeits left: ${left[0].n}   clubs with a played count: ${moved[0].n}`
      + `   clubs not at eleven: ${benched[0].n}`)
    say('   (the bench is a rehearsal database; production was never touched)')
    await c.end()
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
