/**
 * Tactix FM — switching wages on, put to the bench  (113)
 *
 *   npx --yes tsx sim/wages-activate.ts
 *
 * THE BENCH ONLY, and all of it inside one transaction that always rolls
 * back -- which is the whole point: this is the one file in 113 that takes
 * coins from real managers, so it is exercised where taking them costs
 * nothing.
 *
 * WHAT IT PROVES. 113_ACTIVATE.sql refuses on every condition separately,
 * through the same wage_activation_blocker() that 113_DISPLAY_SEASON_CHECK
 * prints -- so a verdict of READY and an activation that then refuses cannot
 * both happen. Then, with everything true, it pays every grant, sends every
 * message, writes the activation row, and TAKES NOTHING.
 *
 * AND IT PROVES THE ASSERTIONS BITE. The file checks its own work inside its
 * transaction, so a violation aborts and nothing commits. That is the
 * inspection an earlier version pretended to offer by printing a grid and
 * committing in the same breath.
 *
 * It is a separate harness from sim/wages.ts because it is a separate
 * DECISION: installing 113 starts the display-only season, and this is the
 * other half, on another day, on its own approval.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const M = 'supabase/migrations/'
const env = readFileSync('.env.test.local', 'utf8')
const conn = env.match(/^TEST_PG\s*=\s*"?([^"\r\n]+)"?/m)![1]
const strip = (f: string) => readFileSync(M + f, 'utf8')
  .replace(/^begin;$/m, '').replace(/^commit;$/m, '')
const RAW = strip('113_ACTIVATE.sql')
/** the file as it ships: the arming line is commented out */
const ACTIVATE = RAW
/** and the file as an operator arms it, by deleting two dashes */
const ARMED = RAW.replace(
  "-- create temp table if not exists tactix_begin_wages on commit drop as select 'yes, begin charging wages'::text as acknowledgement;",
  "create temp table if not exists tactix_begin_wages on commit drop as select 'yes, begin charging wages'::text as acknowledgement;")
if (ARMED === RAW) throw new Error('the arming line is not where it was')
const UI_LIVE = strip('113_UI_LIVE.sql')

let pass = 0, fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}

async function main() {
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  const notices: string[] = []
  c.on('notice', n => notices.push(n.message ?? ''))
  await c.connect()
  await requireBenchServer(c, ref)

  say('Tactix FM — switching wages on, on the bench')
  say('===========================================')

  const refuse = async (name: string, want: string, sql = ACTIVATE) => {
    await c.query('savepoint a')
    try {
      await c.query(sql)
      await c.query('release savepoint a')
      ok(name, false, 'it RAN')
    } catch (e) {
      await c.query('rollback to savepoint a')
      const m = (e as Error).message
      ok(name, m.includes(want), m.split('\n').join(' ').slice(0, 130))
    }
  }
  const q = async (s: string, p: unknown[] = []): Promise<Record<string, unknown>> =>
    (await c.query(s, p)).rows[0] as Record<string, unknown>
  const num = async (s: string, p: unknown[] = []) =>
    Number(Object.values(await q(s, p))[0])
  const blocker = async () =>
    String((await q('select wage_activation_blocker() as b')).b ?? '')

  try {
    await c.query('begin')

    /* ============================================================== A
       THE VERDICT AND THE ACTIVATION CANNOT DISAGREE */
    rule('A. ONE DEFINITION OF READY, READ BY BOTH')
    {
      const rows = (await c.query(
        'select code, ok from wage_readiness() order by code')).rows as
        { code: string; ok: boolean }[]
      const failing = rows.filter(r => !r.ok).map(r => r.code)
      const text = await blocker()
      ok('the blocker names every failing condition and no others',
        failing.every(code => text.includes(code)),
        `failing ${failing.join(',')} / blocker ${text.slice(0, 80)}`)
      ok('and a failing condition means the file refuses', failing.length > 0)
      await refuse('with the same words the read-only check prints',
        failing[0])
    }

    /* ============================================================== B
       EACH CONDITION, SEPARATELY */
    rule('B. IT REFUSES ON EACH CONDITION IN TURN')

    await refuse('no deploy recorded, so the season cannot be measured',
      'd_ui_live')

    /* the bench has a club claimed by a manager who does not exist */
    const orphans = await num(`select count(*) from clubs c
      where c.claimed_by is not null
        and not exists (select 1 from managers m where m.id = c.claimed_by)`)
    ok('the bench has a club claimed by a missing manager', orphans > 0,
      String(orphans))
    await refuse('grant integrity refuses, and names the club', 'i_integrity')
    ok('and the message says what to do, without choosing',
      (await blocker()).includes('this will not choose for you'))
    await c.query(`update clubs set claimed_by = null where claimed_by is not null
                    and not exists (select 1 from managers m
                                     where m.id = clubs.claimed_by)`)
    ok('freeing the club clears that condition',
      !(await blocker()).includes('i_integrity'))

    /* record the deploy, which starts the clock */
    await c.query(UI_LIVE)
    ok('recording the deploy starts the display-only season',
      Boolean(await num('select (ui_live_at is not null)::int from wage_system')))
    await refuse('but a season has not elapsed yet', 'e_elapsed')

    await c.query(`update wage_system set ui_live_at = now() - interval '9 days'`)
    await refuse('and no club has been shown a bill at all', 'g_full_season')

    /**
     * A SEASON ACTUALLY PLAYED, AND A STATEMENT FOR EVERY MATCH OF IT.
     *
     * Not statements out of thin air: the readiness test counts matches a
     * club PLAYED since the display began and requires a statement for each,
     * which is what proves the bills were being recorded throughout. So the
     * staging plays the season -- the club's own fixtures, moved inside the
     * window and marked completed -- and writes one preview per match.
     */
    const clubs = (await c.query(
      `select id from clubs where claimed_by is not null order by id`)).rows as
      { id: string }[]
    const season = await num(`select count(*) from matches m
      join seasons s on s.id = m.season_id and s.is_active
      where m.league_id is not null
        and (m.home_club_id = $1 or m.away_club_id = $1)`, [clubs[0].id])
    ok('a season is read from the club\'s own fixtures', season > 0, String(season))

    /* a window function cannot live in UPDATE SET, so the numbering is
       done in a subquery and joined back.

       started_at MOVES WITH match_date, because the readiness check reads
       coalesce(started_at, match_date) -- the kickoff that happened, not the
       one in the fixture list. Leaving a stale started_at behind put two of
       the bench fixtures outside the window while their archived copies,
       which carry match_date, fell inside it. */
    await c.query(`update matches m
       set status = 'completed', stats_applied = true,
           match_date = q.when_, started_at = q.when_
      from (select m2.id,
                   now() - interval '8 days'
                     + (row_number() over (order by m2.match_date)
                        * interval '2 hours') as when_
              from matches m2
              join seasons s on s.id = m2.season_id and s.is_active
             where m2.league_id is not null) q
     where q.id = m.id`)

    /**
     * STAGED AGAINST THE EXPECTED SET ITSELF, not against `matches`.
     *
     * The bench already carries 394 rows in match_archive from earlier
     * rollover work, twelve of them inside the window, and the first version
     * of this staging wrote statements only for live fixtures -- so coverage
     * reported twelve real gaps and it was right to. Staging from
     * wage_fixtures_since() means the harness answers exactly the question
     * the readiness check asks, and the archive path is exercised by
     * construction rather than only in C4.
     */
    await c.query(`insert into match_finances (match_id, club_id, club_name,
        opponent_club_id, opponent_name, league_id, league_name, home,
        kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
        wage_bill, own_bill, settled_at, result, balance_before, income,
        wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
        balance_after)
      select f.match_id, c.id, c.name, null, 'x', gen_random_uuid(), 'x',
             true, f.kicked_off_at, 'preview', c.claimed_by, 'x', 20, 500,
             500, now(), 'win', 1000, 3000, 0, 0, 0, 0, 0, 4000
        from wage_fixtures_since((select ui_live_at from wage_system)) f
        join clubs c on c.id = f.club_id and c.claimed_by is not null
       on conflict (match_id, club_id) do nothing`)

    /* THE SEASON IS NOW ALL PLAYED, which on its own means a rollover is due
       -- the window's own rule. So the staging also puts the season's end
       beyond today and leaves one fixture ahead, between two clubs nobody
       manages so that no managed club's season length changes. That is the
       ordinary mid-season state the window is meant to pass. */
    /* THE LAUNCH COHORT, STAGED EXPLICITLY. The cohort is read from
       clubs.setup_completed_at, and the bench's three managed clubs were set
       up on three different days either side of the window. C5 varies this
       on purpose; everything before it wants a known starting point. */
    await c.query(`update clubs set setup_completed_at =
        (select ui_live_at from wage_system) - interval '1 day'
      where claimed_by is not null`)

    await c.query(`update seasons set end_date = now() + interval '21 days'
                    where is_active`)
    await c.query(`insert into matches (season_id, league_id, home_club_id,
        away_club_id, round, match_date, status)
      select s.id, m.league_id, a.id, b.id, 900, now() + interval '3 days',
             'scheduled'
        from seasons s
        join matches m on m.season_id = s.id and m.league_id is not null
        join clubs a on a.claimed_by is null
        join clubs b on b.claimed_by is null and b.id <> a.id
       where s.is_active limit 1`)

    ok('every club played a full season inside the window',
      await num(`select min(n) from (select count(*) n from matches m
         join seasons s on s.id = m.season_id and s.is_active
         join clubs c on (m.home_club_id = c.id or m.away_club_id = c.id)
        where c.claimed_by is not null and m.league_id is not null
          and m.status = 'completed' group by c.id) q`) >= season)
    ok('now the readiness conditions are all met',
      !(await blocker()).includes('_'), (await blocker()).slice(0, 100))

    /* ============================================================== C
       ZERO-CHARGE EVIDENCE IS ALL OF IT, NOT TWO COLUMNS */
    rule('C. ANY EVIDENCE OF A CHARGE STOPS IT')
    for (const [what, sql] of [
      ['a charge statement', `insert into match_finances (match_id, club_id,
         club_name, opponent_club_id, opponent_name, league_id, league_name,
         home, kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
         wage_bill, own_bill, settled_at, result, balance_before, income,
         wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
         balance_after)
       select gen_random_uuid(), c.id, c.name, null, 'x', gen_random_uuid(),
              'x', true, now(), 'charge', c.claimed_by, 'x', 20, 500, 500,
              now(), 'win', 1000, 3000, 10, 0, 0, 0, 0, 3990
         from clubs c where c.claimed_by is not null limit 1`],
      ['a hardship episode', `insert into wage_protection (club_id, club_name,
         manager_id) select id, name, claimed_by from clubs
         where claimed_by is not null limit 1`],
      ['a grant row', `insert into wage_grants (club_id, club_name, manager_id,
         manager_name, amount, squad_count, bill_per_match, six_matches,
         floor_amount, bound_by)
       select id, name, claimed_by, 'x', 100000, 20, 500, 3000, 100000, 'floor'
         from clubs where claimed_by is not null limit 1`],
    ] as [string, string][]) {
      await c.query('savepoint z')
      await c.query(sql)
      await refuse(`${what} stops it`, 'h_zero_charge')
      await c.query('rollback to savepoint z')
    }

    /* ============================================================== C2
       COVERAGE IS MATCHED FIXTURE BY FIXTURE */
    rule('C2. A SPARE STATEMENT CANNOT STAND IN FOR A MISSING ONE')
    {
      await c.query('savepoint cov')
      /* one completed fixture loses its statement, and one match still being
         played gains one. The two counts cancel; identity does not. */
      const gone = await q(`delete from match_finances
        where id = (select s.id from match_finances s
                      join matches m on m.id = s.match_id
                     where m.status = 'completed' limit 1)
        returning club_id, match_id`)
      ok('a completed fixture lost its statement', Boolean(gone?.match_id))

      const live = await q(`insert into matches (season_id, league_id,
          home_club_id, away_club_id, round, match_date, started_at, status)
        select s.id, m.league_id, $1::uuid, b.id, 901, now(), now(), 'live'
          from seasons s
          join matches m on m.season_id = s.id and m.league_id is not null
          join clubs b on b.id <> $1::uuid and b.claimed_by is null
         where s.is_active limit 1
        returning id`, [gone.club_id])
      await c.query(`insert into match_finances (match_id, club_id, club_name,
          opponent_club_id, opponent_name, league_id, league_name, home,
          kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
          wage_bill, own_bill, settled_at, result, balance_before, income,
          wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
          balance_after)
        select $1::uuid, c.id, c.name, null, 'x', gen_random_uuid(), 'x',
               true, now(), 'preview', c.claimed_by, 'x', 20, 500, 500,
               now(), 'win', 1000, 3000, 0, 0, 0, 0, 0, 4000
          from clubs c where c.id = $2::uuid`, [live.id, gone.club_id])

      const counts = await q(`select
        (select count(*) from wage_fixtures_since(
           (select ui_live_at from wage_system)) f
           join clubs c on c.id = f.club_id and c.claimed_by is not null)
          as fixtures,
        (select count(*) from match_finances s
           join clubs c on c.id = s.club_id and c.claimed_by is not null
          where s.kicked_off_at >= (select ui_live_at from wage_system))
          as stmts`)
      ok('the two counts are level again, so counting would have passed',
        Number(counts.fixtures) === Number(counts.stmts),
        `${counts.fixtures} fixtures, ${counts.stmts} statements`)
      await refuse('but matching by identity catches it', 'f_coverage')
      ok('and it names the fixture that has none, not the total',
        (await blocker()).includes('with no statement'))
      ok('while the spare statement is reported, not counted',
        Number((await q(`select value from wage_readiness()
                          where code = 'note_spare'`)).value
          ?.toString().split(' ')[0]) > 0)
      await c.query('rollback to savepoint cov')
    }

    rule('C3. A STATEMENT THAT IS NOT A SETTLED PREVIEW DOES NOT COUNT')
    {
      /* IT CANNOT BE STAGED BY EDITING A SETTLED ROW, and that is the first
         thing worth asserting: the immutability trigger refuses, because a
         settled statement is what a manager was shown. So each case is a
         fixture whose good statement is removed and replaced by one that
         should not count. */
      await c.query('savepoint c3')
      const victim = await q(`select id, match_id, club_id from match_finances
        where settled_at is not null limit 1`)
      try {
        await c.query('update match_finances set settled_at = null where id = $1',
          [victim.id])
        ok('a settled statement cannot be un-settled', false, 'it was allowed')
      } catch (e) {
        await c.query('rollback to savepoint c3')
        ok('a settled statement cannot be un-settled',
          (e as Error).message.includes('is settled'))
      }

      for (const [what, cols] of [
        ['an unsettled statement', "null, 'preview'"],
        ['a charge statement where a preview belongs', "now(), 'charge'"],
      ] as [string, string][]) {
        await c.query('savepoint c3')
        await c.query('delete from match_finances where id = $1', [victim.id])
        await c.query(`insert into match_finances (match_id, club_id, club_name,
            opponent_club_id, opponent_name, league_id, league_name, home,
            kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
            wage_bill, own_bill, settled_at, result, balance_before, income,
            wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
            balance_after)
          select $1::uuid, c.id, c.name, null, 'x', gen_random_uuid(), 'x',
                 true, now() - interval '2 days', ${cols.split(',')[1]},
                 c.claimed_by, 'x', 20, 500, 500, ${cols.split(',')[0]},
                 'win', 1000, 3000, 0, 0, 0, 0, 0, 4000
            from clubs c where c.id = $2::uuid`,
          [victim.match_id, victim.club_id])
        await refuse(`${what} leaves its fixture unanswered`, 'f_coverage')
        await c.query('rollback to savepoint c3')
      }

      /* and a statement for a DIFFERENT club does not answer for this one */
      await c.query('savepoint c3')
      await c.query('delete from match_finances where id = $1', [victim.id])
      await refuse('and with it simply gone, the fixture is unanswered',
        'f_coverage')
      await c.query('rollback to savepoint c3')
    }

    rule('C4. THE ROLLOVER DELETES FIXTURES AND COVERAGE SURVIVES IT')
    {
      await c.query('savepoint arch')
      const managedFixtures = async () => await num(
        `select count(*) from wage_fixtures_since(
           (select ui_live_at from wage_system)) f
           join clubs c on c.id = f.club_id and c.claimed_by is not null`)
      const before = await managedFixtures()
      /* exactly what apply_rollover does at 004:145 -- 048's trigger
         archives each one on the way out */
      await c.query(`delete from matches m using seasons s
                      where s.id = m.season_id and s.is_active
                        and m.status = 'completed'`)
      ok('the live fixtures are gone', await num(
        `select count(*) from matches m join seasons s
           on s.id = m.season_id and s.is_active
          where m.status = 'completed'`) === 0)
      ok('048 kept them', await num(
        'select count(*) from match_archive') > 0)
      const after = await managedFixtures()
      ok('and the expected set is unchanged, from the archive',
        after === before, `${before} before, ${after} after`)
      ok('so coverage still holds after a rollover',
        !(await blocker()).includes('f_coverage'))

      /* and a missing statement is still caught, with no live fixture left */
      await c.query(`delete from match_finances
        where id = (select id from match_finances limit 1)`)
      await refuse('and a gap in it is still caught', 'f_coverage')
      await c.query('rollback to savepoint arch')
    }

    rule('C5. THE COHORT IS EVIDENCE, NOT A SMALL NUMBER OF MATCHES')
    {
      await c.query('savepoint coh')
      const club = String((await q(`select id from clubs
        where claimed_by is not null order by id limit 1`)).id)

      /* AN EXISTING CLUB WITH MATCHES MISSING IS NOT A NEW JOINER. Its own
         fixtures go, from both the live table and the archive, so its played
         count really does fall short -- and its statements go with them, so
         this is a cohort failure and not a coverage one. */
      await c.query(`delete from match_finances
        where club_id = $1::uuid
          and match_id in (select f.match_id from wage_fixtures_since(
              (select ui_live_at from wage_system)) f
             where f.club_id = $1::uuid limit 5)`, [club])
      await c.query(`delete from matches
        where (home_club_id = $1::uuid or away_club_id = $1::uuid)`, [club])
      await c.query(`delete from match_archive
        where home_club_id = $1::uuid or away_club_id = $1::uuid`, [club])
      await refuse('a club short of a season blocks, it is not excused',
        'g_full_season')
      ok('and it is named, with how far short it is',
        (await blocker()).includes('played'))
      await c.query('rollback to savepoint coh')

      await c.query('savepoint coh')
      /* A CLUB GENUINELY SET UP AFTER THE DISPLAY BEGAN IS EXCLUDED, and the
         others stay in the cohort so that "no cohort at all" is not what is
         being measured. */
      ok('there is more than one managed club to work with',
        await num('select count(*) from clubs where claimed_by is not null') > 1)
      await c.query(`update clubs set setup_completed_at = now()
                      where id = $1::uuid`, [club])
      await c.query(`delete from match_finances where club_id = $1::uuid`, [club])
      await c.query(`delete from matches
        where (home_club_id = $1::uuid or away_club_id = $1::uuid)`, [club])
      await c.query(`delete from match_archive
        where home_club_id = $1::uuid or away_club_id = $1::uuid`, [club])
      ok('a club set up after the display began does not block',
        !(await blocker()).includes('g_full_season'),
        (await blocker()).slice(0, 110))
      ok('and it is counted as a later joiner',
        Number(String((await q(`select value from wage_readiness()
          where code = 'note_joiners'`)).value).split(' ')[0]) > 0)
      await c.query('rollback to savepoint coh')

      await c.query('savepoint coh')
      /* and one that cannot be placed is reported, not guessed */
      await c.query(`update clubs set setup_completed_at = null
                      where id = $1::uuid`, [club])
      await refuse('a club with no setup date is reported, not classified',
        'j_cohort_known')
      ok('and the message says to classify it rather than guessing',
        (await blocker()).includes('reported rather than guessed'))
      await c.query('rollback to savepoint coh')
    }

    /* ============================================================== C6
       A STATEMENT IS OWED ONLY WHERE ONE WAS OWED AT KICKOFF */
    rule('C6. A CLUB NOBODY MANAGED THEN DOES NOT OWE A STATEMENT')
    {
      const value = async (code: string) => String((await q(
        `select value from wage_readiness() where code = $1`, [code])).value)
      const priorCount = async () =>
        Number((await value('note_prior')).split(' ')[0])
      const club = String((await q(`select id, name from clubs
        where claimed_by is not null order by id limit 1`)).id)
      const name = String((await q(`select name from clubs
        where id = $1::uuid`, [club])).name)
      /** the club's own fixtures, earliest first, so a deletion lands on a
          known one rather than on whatever the planner hands back */
      const nth = async (i: number) => String((await q(
        `select f.match_id as m from wage_fixtures_since(
           (select ui_live_at from wage_system)) f
          where f.club_id = $1::uuid
          order by f.kicked_off_at offset $2 limit 1`, [club, i])).m)
      const dropStatement = async (i: number) => {
        const r = await c.query(`delete from match_finances
          where club_id = $1::uuid and match_id = $2::uuid`,
          [club, await nth(i)])
        if (r.rowCount !== 1) throw new Error('nothing deleted')
      }
      /** a takeover TODAY is not late enough: the staging runs some of the
          season's fixtures past today, and a setup date before a kickoff is
          evidence the club was managed at it. So the new manager's setup
          goes an hour after the last match the old one played. */
      const takeOver = async () => await c.query(
        `update clubs set setup_completed_at = (
           select max(f.kicked_off_at) + interval '1 hour'
             from wage_fixtures_since((select ui_live_at from wage_system)) f
            where f.club_id = $1::uuid)
          where id = $1::uuid`, [club])

      /* THE CASE OLA FOUND. A computer club claimed part-way through the
         display season: the fixtures behind it were played by nobody, so
         wage_fix_match wrote no statement for them and none ever could have
         existed. Coverage joined the fixture list to the clubs managed NOW,
         so it demanded them anyway and no amount of waiting would clear it.

         Staged exactly that way round: the club's third kickoff becomes the
         moment it was taken on, and the statements before it -- which the
         staging wrote for every fixture -- are removed, because in the real
         history they were never written. */
      await c.query('savepoint c6')
      const mid = String((await q(`select f.kicked_off_at::text as t
          from wage_expected_statements(
                 (select ui_live_at from wage_system)) f
         where f.club_id = $1::uuid
         order by f.kicked_off_at offset 2 limit 1`, [club])).t)
      await c.query(`update clubs set setup_completed_at = $2
                      where id = $1::uuid`, [club, mid])
      const unmanaged = await num(`select count(*) from match_finances
        where club_id = $1::uuid and kicked_off_at < $2`, [club, mid])
      ok('the club has fixtures behind the day it was taken on',
        unmanaged > 0, String(unmanaged))
      await c.query(`delete from match_finances
        where club_id = $1::uuid and kicked_off_at < $2`, [club, mid])

      ok('a club claimed mid-season does not block on its computer matches',
        !(await blocker()).includes('f_coverage'), (await blocker()).slice(0, 110))
      ok('and those fixtures are reported, not quietly dropped',
        (await priorCount()) === unmanaged,
        `${await priorCount()} reported, ${unmanaged} staged`)
      ok('with the club named and the limit spelled out',
        (await value('note_prior')).includes(name) &&
        (await value('note_prior')).includes('look identical here'))

      /* and the matches it DID play managed are owed as before */
      await dropStatement(2)
      await refuse('but a managed match of its own still has to be answered',
        'f_coverage')
      ok('and it is the club with the gap that is named',
        (await blocker()).includes(name))
      await c.query('rollback to savepoint c6')

      /* A PREVIOUSLY MANAGED CLUB CHANGES MANAGER. Claiming a club clears
         setup_completed_at (lib/claimClub.ts) and the new manager's setup
         re-sets it to today, so the date says nothing about the season the
         OLD manager played. The statements he was shown are what says it,
         and they keep their fixtures in scope. */
      await c.query('savepoint c6')
      await takeOver()
      ok('a takeover does not exempt the old manager\'s matches',
        !(await blocker()).includes('f_coverage'), (await blocker()).slice(0, 110))
      ok('because his statements are themselves the evidence one was owed',
        (await priorCount()) === 0, await value('note_prior'))
      await dropStatement(0)
      ok('and losing one of them is REPORTED, since nothing records who '
        + 'held the club then',
        (await priorCount()) === 1 && (await value('note_prior')).includes(name),
        await value('note_prior'))
      ok('and it is not quietly counted as covered either',
        !(await value('f_coverage')).includes(name),
        (await value('f_coverage')).slice(0, 110))
      await c.query('rollback to savepoint c6')

      /* THE CONTRAST, so that the scoping cannot be read as a loophole: the
         same deletion against a COHORT club blocks outright, because its
         setup predates the whole window and every fixture of its own is
         owed by the date alone. */
      await c.query('savepoint c6')
      await dropStatement(0)
      await refuse('the same loss on a cohort club blocks outright',
        'f_coverage')
      ok('and nothing is reported as unestablished for it',
        (await priorCount()) === 0, await value('note_prior'))
      await c.query('rollback to savepoint c6')

      /* BOTH CASES ACROSS THE ROLLOVER, with the fixtures coming from 048's
         archive and no live match left to read. */
      await c.query('savepoint c6')
      await c.query(`delete from matches m using seasons s
                      where s.id = m.season_id and s.is_active
                        and m.status = 'completed'`)
      ok('no live completed fixture is left', await num(
        `select count(*) from matches where status = 'completed'`) === 0)
      ok('and the expected set is still there, from the archive',
        await num(`select count(*) from wage_expected_statements(
          (select ui_live_at from wage_system))`) > 0)

      await c.query('savepoint c6arch')
      const midA = String((await q(`select f.kicked_off_at::text as t
          from wage_expected_statements(
                 (select ui_live_at from wage_system)) f
         where f.club_id = $1::uuid
         order by f.kicked_off_at offset 2 limit 1`, [club])).t)
      await c.query(`update clubs set setup_completed_at = $2
                      where id = $1::uuid`, [club, midA])
      const unmanagedA = await num(`select count(*) from match_finances
        where club_id = $1::uuid and kicked_off_at < $2`, [club, midA])
      await c.query(`delete from match_finances
        where club_id = $1::uuid and kicked_off_at < $2`, [club, midA])
      ok('archived: a club claimed mid-season still does not block',
        !(await blocker()).includes('f_coverage'), (await blocker()).slice(0, 110))
      ok('archived: and its computer matches are reported',
        (await priorCount()) === unmanagedA,
        `${await priorCount()} of ${unmanagedA}`)
      await dropStatement(2)
      await refuse('archived: and a managed match of its own still blocks',
        'f_coverage')
      await c.query('rollback to savepoint c6arch')

      await c.query('savepoint c6arch')
      await takeOver()
      ok('archived: a takeover does not exempt the old manager\'s matches',
        !(await blocker()).includes('f_coverage'), (await blocker()).slice(0, 110))
      await dropStatement(0)
      ok('archived: and losing one of them is reported',
        (await priorCount()) === 1, await value('note_prior'))
      await c.query('rollback to savepoint c6arch')
      await c.query('rollback to savepoint c6')
    }

    /* ============================================================== C7
       ONE ROW PER CLUB PER FIXTURE, BY IDENTITY AND NOT BY TIME */
    rule('C7. A FIXTURE IN BOTH TABLES IS ONE FIXTURE')
    {
      await c.query('savepoint dedup')
      const m = await q(`select m.id, m.season_id, m.league_id, m.round,
             coalesce(m.started_at, m.match_date)::text as at_,
             m.home_club_id, m.away_club_id
          from matches m
          join seasons s on s.id = m.season_id and s.is_active
          join clubs c on c.id = m.home_club_id and c.claimed_by is not null
         where m.league_id is not null and m.status = 'completed'
           and not exists (select 1 from match_archive a where a.id = m.id)
         limit 1`)
      ok('there is a live fixture with no archived copy yet', Boolean(m))
      const one = async () => await num(
        `select count(*) from wage_fixtures_since(
           (select ui_live_at from wage_system)) f
          where f.match_id = $1::uuid and f.club_id = $2::uuid`,
        [m.id, m.home_club_id])
      ok('it appears once', (await one()) === 1)

      /* 048 copies match_date into played_at and knows nothing of
         started_at, so a delayed kickoff gives the two copies DIFFERENT
         times -- and a plain UNION, which deduplicates on every column it
         selects, kickoff time included, kept both. One fixture then wanted
         two statements. */
      await c.query(`insert into match_archive (id, season_id, season_number,
          league_id, league_name, round, played_at, home_club_id, home_name,
          home_score, away_club_id, away_name, away_score)
        values ($1::uuid, $2::uuid, 1, $3::uuid, 'x', $4::int,
                $5::timestamptz + interval '3 hours', $6::uuid, 'h', 1,
                $7::uuid, 'a', 0)`,
        [m.id, m.season_id, m.league_id, m.round, m.at_,
         m.home_club_id, m.away_club_id])
      ok('with a copy in the archive at a different time, it still appears once',
        (await one()) === 1, String(await one()))
      ok('and the time kept is the live kickoff, not the archived one',
        String((await q(`select f.kicked_off_at::text as t from wage_fixtures_since(
            (select ui_live_at from wage_system)) f
           where f.match_id = $1::uuid and f.club_id = $2::uuid`,
          [m.id, m.home_club_id])).t) === String(m.at_))
      ok('so coverage does not start asking for a second statement',
        !(await blocker()).includes('f_coverage'), (await blocker()).slice(0, 110))
      ok('and no (match, club) pair in the whole set is doubled',
        await num(`select count(*) from (
            select f.match_id, f.club_id from wage_fixtures_since(
              (select ui_live_at from wage_system)) f
             group by f.match_id, f.club_id having count(*) > 1) d`) === 0)
      await c.query('rollback to savepoint dedup')
    }

    /* ============================================================== D
       THE WINDOW REFUSES, IT DOES NOT REMARK */
    rule('D. THE WINDOW IS A GATE, NOT A NOTICE')
    {
      ok('the window is open on the bench right now',
        (await q('select wage_window_blocker() as b')).b === null,
        String((await q('select wage_window_blocker() as b')).b))

      await c.query('savepoint w')
      await c.query(`update matches set status = 'live'
                      where id = (select id from matches
                                   where status = 'scheduled' limit 1)`)
      await refuse('a live match refuses it', 'live or in progress')
      await c.query('rollback to savepoint w')

      await c.query('savepoint w')
      await c.query(`update matches set match_date = now() - interval '1 hour'
                      where id = (select id from matches
                                   where status = 'scheduled'
                                   order by match_date desc limit 1)`)
      await refuse('an overdue fixture refuses it', 'overdue and unplayed')
      await c.query('rollback to savepoint w')

      await c.query('savepoint w')
      await c.query(`update matches set match_date = now() + interval '5 minutes'
                      where id = (select id from matches
                                   where status = 'scheduled'
                                   order by match_date limit 1)`)
      await refuse('a kickoff inside 25 minutes refuses it',
        'until the next kickoff')
      await c.query('rollback to savepoint w')

      /* AND NO FIXTURE AT ALL IS NOT CLEAR AIR: the rollover is next */
      await c.query('savepoint w')
      await c.query(`update matches set status = 'completed', stats_applied = true
                      where status = 'scheduled'`)
      /* nothing left to play AND the gate behind us: that is a rollover due.
         Either on its own is not -- a gate ahead is simply the next event,
         and fixtures remaining mean the gate is a scheduling artefact. */
      await c.query(`update seasons set end_date = now() - interval '3 days'
                      where is_active`)
      await refuse('with nothing left to play, a due rollover refuses it',
        'a rollover is due')
      ok('and it names the gate, not just the end date',
        (await blocker()).includes('rollover gate opened at'))
      await c.query('rollback to savepoint w')

      /**
       * AND THE GATE ARITHMETIC ITSELF, against the case
       * lib/rolloverGate.ts documents: production's season 13 ends
       * 2026-11-15T23:59Z, which is 00:59 WAT on MONDAY, and the gate it
       * describes is Sunday 15 November 22:00 WAT -- 21:00Z, three hours
       * earlier and a day away. "A gate twenty minutes off" cannot be
       * staged without moving the clock, since the gate always lands on a
       * Sunday evening, so the arithmetic is checked instead.
       */
      /* A ROLLOVER THAT IS HALF DONE. 073 freezes the plan and the runner
         resumes it, so it can be under way with fixtures still scheduled and
         the calendar saying nothing at all. "In progress" here is 073's own
         definition, from rollover_health: a plan whose season is still the
         active one. */
      await c.query('savepoint rp')
      await c.query(`insert into rollover_plan (season_id, plan)
        select id, '{}'::jsonb from seasons where is_active
        on conflict (season_id) do nothing`)
      ok('there is a distant next kickoff, so the calendar is clear',
        await num(`select floor(extract(epoch from (min(match_date) - now()))
                     / 60) from matches where status = 'scheduled'
                     and match_date > now()`) > 25)
      await refuse('but a frozen rollover plan refuses it',
        'a rollover is IN PROGRESS')
      await c.query('rollback to savepoint rp')

      await c.query('savepoint rp')
      /* a plan for a season that is NOT active is the leftover of one that
         finished, and must not block */
      await c.query(`insert into rollover_plan (season_id, plan)
        select id, '{}'::jsonb from seasons where not is_active limit 1
        on conflict (season_id) do nothing`)
      ok('a plan for an older season does not block',
        (await q('select wage_window_blocker() as b')).b === null,
        String((await q('select wage_window_blocker() as b')).b))
      await c.query('rollback to savepoint rp')

      ok('the gate is the Sunday 22:00 WAT before the end date, not the end date',
        String((await q(`select to_char(
            wage_rollover_gate('2026-11-15T23:59:00Z'::timestamptz)
              at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as g`)).g)
          === '2026-11-15 21:00',
        String((await q(`select wage_rollover_gate(
          '2026-11-15T23:59:00Z'::timestamptz) as g`)).g))
      ok('and it steps back from a midweek end date to the same Sunday',
        String((await q(`select to_char(
            wage_rollover_gate('2026-11-18T10:00:00Z'::timestamptz)
              at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as g`)).g)
          === '2026-11-15 21:00')
    }

    /* ============================================================== E
       THE PHRASE, AND THEN THE WORK */
    rule('E. THE PHRASE, AND THEN IT RUNS')
    await refuse('as it ships, with the arming line commented out', 'refused')
    ok('and the refusal tells you to uncomment it, in this file',
      (await (async () => {
        await c.query('savepoint p')
        try { await c.query(ACTIVATE); await c.query('release savepoint p'); return '' }
        catch (e) { await c.query('rollback to savepoint p'); return (e as Error).message }
      })()).includes('UNCOMMENT the create temp table line'))

    /* A MARKER LEFT BEHIND BY ANOTHER RUN MUST NOT ARM IT. A session-level
       set_config would have: current_setting cannot tell a transaction-local
       value from one somebody left on a pooled connection an hour ago. The
       temp table is ON COMMIT DROP, so there is nothing to leave behind. */
    await c.query(`select set_config('tactix.begin_wages',
                     'yes, begin charging wages', false)`)
    await refuse('a stale session setting does not arm it', 'refused')
    await c.query(`select set_config('tactix.begin_wages', '', false)`)
    ok('and the marker cannot survive its own transaction',
      ARMED.includes('on commit drop'))

    const before = await num(`select count(*) from notifications
                               where kind = 'wage_grant'`)
    notices.length = 0
    await c.query(ARMED)
    ok('with everything true, it runs', true)
    ok('and its own assertions passed inside the transaction',
      notices.some(n => n.includes('Committing')),
      notices.slice(-2).join(' | '))

    const managed = await num(`select count(*) from clubs c
      join managers m on m.id = c.claimed_by where c.claimed_by is not null`)
    ok('one activation row', await num(
      'select count(*) from wage_activation') === 1)
    ok('the formula recorded says nearest ten',
      String((await q('select formula_tag from wage_activation')).formula_tag)
        .includes('nearest ten'))
    ok('every managed club got a grant',
      await num('select count(*) from wage_grants') === managed)
    ok('and an inbox message each',
      await num(`select count(*) from notifications where kind = 'wage_grant'`)
        - before === managed)
    ok('NOT ONE COIN OF WAGES WAS TAKEN',
      await num('select coalesce(sum(wages_paid),0) from match_finances') === 0)
    ok('and every existing statement is still a preview',
      await num(`select count(*) from match_finances where mode = 'charge'`) === 0)
    const g = await q('select * from wage_grants limit 1')
    ok('the grant is the greater of 100,000 and six matches',
      Number(g.amount) === Math.max(100000, Number(g.bill_per_match) * 6),
      String(g.amount))

    await refuse('and running it twice is refused', 'c_charging', ARMED)

    /* ============================================================== F
       THE READ-ONLY VERIFICATION AGREES, FROM OUTSIDE */
    rule('F. AND THE VERIFICATION AFTERWARDS AGREES')
    {
      const res = await c.query(readFileSync(M + '113_VERIFY_ACTIVATED.sql', 'utf8'))
      const grid = (Array.isArray(res) ? res[res.length - 1] : res).rows as
        Record<string, unknown>[]
      const row = (k: string) => grid.find(r => String(r.row_kind) === k)
      ok('>>> ON reads yes', String(row('>>> ON')?.item) === 'yes',
        String(row('>>> ON')?.item))
      ok('>>> TOOK NOTHING reads yes',
        String(row('>>> TOOK NOTHING')?.item) === 'yes',
        String(row('>>> TOOK NOTHING')?.item))
      ok('>>> EVERYBODY PAID reads yes',
        String(row('>>> EVERYBODY PAID')?.item) === 'yes',
        String(row('>>> EVERYBODY PAID')?.detail))
    }
  } finally {
    await c.query('rollback')
    say()
    say('   (every staged row rolled back)')
    say(`\n${pass} passed, ${fail} failed`)
    await c.end()
  }
  if (fail) process.exit(1)
}

main().catch(e => { console.error(e); process.exit(1) })
