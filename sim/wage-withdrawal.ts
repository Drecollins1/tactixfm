/**
 * Tactix FM — rehearsing the wage withdrawal
 *
 *   npx --yes tsx sim/wage-withdrawal.ts
 *
 * THE BENCH ONLY, and this one CANNOT roll back: a withdrawal that is only
 * ever run inside an aborted transaction has not been rehearsed. So it
 * commits, checks, and then puts the bench back by re-applying 113 -- which
 * is itself the thing worth knowing, because a withdrawal you cannot undo is
 * not a withdrawal, it is a decision.
 *
 * WHAT IT PROVES
 *
 *   1. The ten production bodies come back character for character. Not
 *      "look right" -- the file re-hashes every one against the 23 November
 *      capture and raises if a single byte differs.
 *   2. Nothing can charge afterwards. The triggers are gone, the activation
 *      row is gone, and every function that could charge, restrict or open
 *      an episode is gone.
 *   3. THE RECORDS SURVIVE, all of them: statements, settled figures,
 *      arrears, grant history, hardship episodes, the ledger, the claims.
 *   4. The restrictions do NOT survive. A club sitting on arrears can buy a
 *      player the moment it commits, which is the requirement that retained
 *      schema must not go on enforcing rules whose controls have gone.
 *   5. Already-paid grants and already-collected wages are still gone. They
 *      are coins, and this is not a financial correction.
 *   6. 113 can be re-applied afterwards, onto the records that were kept.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

let fail = 0, pass = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, String(got) === String(want), `got ${String(got)}, wanted ${String(want)}`)

type Row = Record<string, unknown>
const one = async (c: Client, sql: string, p: unknown[] = []): Promise<Row> =>
  ((await c.query(sql, p)).rows[0] ?? {}) as Row
const val = async (c: Client, sql: string, p: unknown[] = []): Promise<unknown> => {
  const r = await one(c, sql, p)
  return r[Object.keys(r)[0] ?? '']
}
const num = async (c: Client, sql: string, p: unknown[] = []): Promise<number> =>
  Number(await val(c, sql, p))

const M = 'supabase/migrations/'
const OPEN_WINDOW =
  "create or replace function public.transfer_window_open() returns boolean"
  + " language sql stable set search_path to 'public' as $f$ select true $f$"

async function main() {
  env()
  const conn = String(process.env.TEST_PG ?? '')
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await requireBenchServer(c, ref)

  say('Tactix FM — the wage withdrawal, rehearsed on the bench')
  say('======================================================')

  const made = {
    club: '', mgr: '', claimed: null as string | null, coins: 0, window: '',
  }
  try {
    /* ================================================================ A */
    rule('A. SOMETHING TO WITHDRAW FROM')
    {
      if (await num(c, `select count(*) from pg_class where relname = 'wage_system'`) === 0) {
        await c.query(readFileSync(M + '113_players_are_paid_wages.sql', 'utf8'))
        say('   (113 was not installed; applied it first)')
      }

      const club = String(await val(c, 'select id from clubs order by id limit 1'))
      const mgr = String(await val(c, 'select id from managers order by id limit 1'))
      made.club = club; made.mgr = mgr
      made.claimed = (await val(c, 'select claimed_by from clubs where id = $1', [club])) as string | null
      made.coins = await num(c, 'select coalesce(coins,0) from managers where id = $1', [mgr])

      await c.query('update clubs set claimed_by = $2, squad_selected_at = now() where id = $1',
        [club, mgr])
      await c.query('delete from wage_ledger')
      await c.query('delete from wage_credits')
      await c.query('delete from match_finances')
      await c.query('delete from wage_protection')
      await c.query('delete from wage_grants')
      await c.query('delete from wage_anomaly')
      await c.query('delete from wage_activation')
      await c.query(`insert into wage_activation (one, activated_at, base_rate,
                       formula_tag, clubs_granted, coins_granted, note)
                     values (true, now(), wage_base(), 'withdrawal rehearsal',
                             1, 100000, 'sim/wage-withdrawal.ts')`)
      await c.query(`insert into wage_grants (club_id, club_name, manager_id,
                       manager_name, amount, squad_count, bill_per_match,
                       six_matches, floor_amount, bound_by)
                     select $1, c.name, $2, '(test)', 100000, 20, 500, 3000,
                            100000, 'floor' from clubs c where c.id = $1`, [club, mgr])

      /* two charged statements -- one paid, one with arrears -- and a
         preview, so the withdrawal has all three kinds to keep */
      const mk = async (bill: number, paid: number, unpaid: number) => String(await val(c,
        `insert into match_finances (match_id, club_id, club_name,
            opponent_club_id, opponent_name, league_id, league_name, home,
            kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
            wage_bill, own_bill, settled_at, result, balance_before, income,
            wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
            balance_after)
         select gen_random_uuid(), $1, c.name, null, '(rehearsal)',
                gen_random_uuid(), '(rehearsal league)', true, now(), 'charge',
                $2, '(test)', 20, $3, $3, now(), 'loss', $4, 0, $5, 0, 0, $6,
                $6, 0
           from clubs c where c.id = $1 returning id`,
        [club, mgr, bill, paid, paid, unpaid]))
      await mk(5000, 5000, 0)
      const owing = await mk(5000, 1000, 4000)
      await c.query(`insert into match_finances (match_id, club_id, club_name,
            opponent_club_id, opponent_name, league_id, league_name, home,
            kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
            wage_bill, own_bill, settled_at, result, balance_before, income,
            wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
            balance_after)
         select gen_random_uuid(), $1, c.name, null, '(rehearsal)',
                gen_random_uuid(), '(rehearsal league)', true, now(), 'preview',
                $2, '(test)', 20, 5000, 5000, now(), 'win', 0, 3000, 0, 0, 0,
                0, 0, 3000
           from clubs c where c.id = $1`, [club, mgr])
      await c.query(`insert into wage_protection (club_id, club_name, manager_id,
                       entered_on, relief_total)
                     select $1, c.name, $2, $3, 2500 from clubs c where c.id = $1`,
        [club, mgr, owing])
      await c.query('update managers set coins = 0 where id = $1', [mgr])

      eq('wages are on', await num(c, 'select count(*) from wage_activation'), 1)
      eq('three statements', await num(c, 'select count(*) from match_finances'), 3)
      eq('the club owes 4,000', await num(c, 'select wage_debt_of($1)', [club]), 4000)
      eq('it is protected', await val(c, 'select wage_protected($1)', [club]), true)
      eq('a grant of 100,000 is on record',
        await num(c, 'select amount from wage_grants where club_id = $1', [club]), 100000)
      eq('6,000 of wages have been collected',
        await num(c, 'select coalesce(sum(wages_paid),0) from match_finances'), 6000)
      eq('and a buy is refused while it is protected',
        await val(c, 'select wage_spend_block($1, 100, false)', [club]),
        'WAGE_PROTECTED_NO_PAYROLL')
    }

    /* ================================================================ B */
    rule('B. THE WITHDRAWAL')
    const notices: string[] = []
    c.on('notice', n => notices.push(n.message ?? ''))
    {
      await c.query(readFileSync(M + '113_WITHDRAW.sql', 'utf8'))
      const restored = notices.filter(n => /restored$/.test(n)).length
      say(`   ${restored} bodies reported restored`)
      eq('all twelve bodies match the captures', restored, 12)
      ok('and the file said so in one line',
        notices.some(n => n.includes('all twelve bodies match')),
        notices.slice(-3).join(' | '))
    }

    rule('B2. NOTHING CAN CHARGE ANY MORE')
    {
      eq('the kickoff trigger is gone',
        await num(c, `select count(*) from pg_trigger
                       where tgname = 'matches_wage_fix' and not tgisinternal`), 0)
      eq('the departure write-off trigger is gone',
        await num(c, `select count(*) from pg_trigger
                       where tgname = 'wage_writeoff_on_manager_delete'
                         and not tgisinternal`), 0)
      eq('nothing is switched on',
        await num(c, 'select count(*) from wage_activation'), 0)
      for (const f of [
        'activate_wages(text)',
        'wage_settle_match(uuid)',
        'wage_fix_match(uuid,timestamptz)',
        'wage_settle_credit(text,uuid,uuid,integer,text,uuid)',
        'wage_write_off_regime(uuid,uuid)',
        'wage_protection_step(uuid,integer,uuid,integer)',
        'wage_gate(uuid,integer,boolean)',
        'wage_spend_block(uuid,integer,boolean)',
        'wage_entry_block(uuid,integer)'])
        eq(`${f.replace(/\(.*/, '')} is gone`,
          await val(c, `select to_regprocedure($1) is null`, ['public.' + f]), true)

      eq('finish_matches is the captured production body',
        await val(c, `select md5(replace(prosrc, chr(13), '')) from pg_proc p
                       join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname='public' and p.proname='finish_matches'`),
        '8494827a974c85108907afe04f19e3db')
      eq('and it no longer mentions wages',
        await num(c, `select count(*) from pg_proc p
                       join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname='public' and p.proname='finish_matches'
                        and p.prosrc like '%wage%'`), 0)
      eq('no restored body carries a 113 marker',
        await num(c, `select count(*) from pg_proc p
                       join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname='public' and p.prosrc like '%/* 113-%'`), 0)
      /* the two capital gates were spliced, not replaced, because neither
         body was in the capture -- so they come out by exact string and the
         rest of those bodies is whatever it was */
      for (const f of ['upgrade_stadium', 'upgrade_training']) {
        eq(`${f} still exists and no longer calls the gate`,
          await num(c, `select count(*) from pg_proc p
                         join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname='public' and p.proname = $1
                          and p.prosrc not like '%wage_gate%'`, [f]), 1)
      }
      /* and the academy replacement keeps working, without the wage rule */
      eq('academy_replace survives, so the button still works',
        await val(c, `select to_regprocedure(
          'public.academy_replace(uuid,uuid,uuid)') is not null`), true)
      eq('and it no longer consults the wage gate',
        await num(c, `select count(*) from pg_proc p
                       join pg_namespace n on n.oid = p.pronamespace
                      where n.nspname='public' and p.proname='academy_replace'
                        and p.prosrc like '%wage_%'`), 0)
      eq("and 110's twelve splices are all still there",
        await num(c, `select count(*) from (
                        select m from unnest(array['110-8b','110-9','110-10',
                          '110-11','110-12','110-13','110-14','110-17',
                          '110-18','110-19','110-21','110-21a']) m) x
                       where exists (select 1 from pg_proc p
                         join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname='public'
                          and p.prosrc like '%/* ' || x.m || ' */%')`), 12)
    }

    rule('B2b. AND THE RELEASE-DAY FILE AGREES')
    {
      /**
       * THE SAME TEN FINGERPRINTS, FROM THE OTHER DIRECTION. 113_RELEASE_DAY
       * refuses the release unless production's ten bodies still match the
       * 23 November capture -- that is what makes the withdrawal safe, since
       * it restores that captured text. Right now the bench IS that text, so
       * the release-day file must read `same` for all ten. If it does not,
       * the two files disagree about what they are comparing, and one of
       * them is wrong.
       */
      const rd = readFileSync(M + '113_RELEASE_DAY.sql', 'utf8')
      const res = await c.query(rd)
      const grid = (Array.isArray(res) ? res[res.length - 1] : res).rows as Row[]
      const all = grid.find(r => String(r.row_kind) === 'base: all twelve')
      eq('the release-day file reads "same" for all twelve bodies',
        all?.item, 'same')
      eq('and its window check runs', grid.some(r =>
        String(r.row_kind) === '>>> WINDOW VERDICT'), true)
      const differs = grid.filter(r => String(r.item) === 'DIFFERS')
        .map(r => String(r.row_kind))
      eq('no body differs', differs.join(', '), '')
    }

    rule('B3. EVERY RECORD IS STILL THERE')
    {
      eq('three statements, untouched',
        await num(c, 'select count(*) from match_finances'), 3)
      eq('the charged ones are still marked charged',
        await num(c, `select count(*) from match_finances where mode = 'charge'`), 2)
      eq('and the preview is still a preview',
        await num(c, `select count(*) from match_finances where mode = 'preview'`), 1)
      eq('the settled figures are intact',
        await num(c, 'select coalesce(sum(wages_paid),0) from match_finances'), 6000)
      eq('the grant history is intact',
        await num(c, 'select coalesce(sum(amount),0) from wage_grants'), 100000)
      eq('the hardship episode is kept',
        await num(c, 'select count(*) from wage_protection'), 1)
      eq('its relief total still reads',
        await num(c, 'select relief_total from wage_protection'), 2500)
      eq('the statements are still protected from being rewritten',
        await num(c, `select count(*) from pg_trigger
                       where tgname = 'match_finances_immutable'
                         and not tgisinternal`), 1)
      eq('and the arrears can still be read off the rows',
        await num(c, `select coalesce((select sum(unpaid_added) from match_finances),0)
                       - coalesce((select sum(amount) from wage_ledger),0)`), 4000)
      eq('the withdrawal is written down',
        await val(c, 'select withdrawn_at is not null from wage_system'), true)
    }

    rule('B4. BUT THE RESTRICTIONS ARE NOT')
    {
      eq('no episode is left open',
        await num(c, 'select count(*) from wage_protection where left_at is null'), 0)
      eq('so nothing answers "protected" for ever',
        await val(c, 'select wage_protected($1)', [made.club]), false)

      /* the thing that matters: the club still has 4,000 of arrears on paper
         and may spend as if it had none */
      await c.query('update managers set coins = 900000 where id = $1', [made.mgr])
      const spare = String(await val(c,
        `select id from players where club_id is null and market_tier =
            (select league_tier from clubs where id = $1)
            and not coalesce(is_star, false) order by overall_rating limit 1`,
        [made.club]) ?? '')
      if (spare && spare !== 'null' && spare !== 'undefined') {
        const price = await num(c,
          'select player_price(overall_rating, age) from players where id = $1', [spare])
        /**
         * THE WINDOW IS FORCED OPEN FOR ONE STATEMENT, and put back in the
         * finally below. 076 answers from the day of the week, so without
         * this the test would prove only that today is a Tuesday. The real
         * definition is captured first, so the restore is 076's own text and
         * not something retyped from memory.
         */
        made.window = String(await val(c,
          `select pg_get_functiondef(p.oid) from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'transfer_window_open'`))
        await c.query(OPEN_WINDOW)
        try {
          await c.query('select buy_player($1, $2, $3)', [made.mgr, spare, price])
          ok('a club with 4,000 of arrears on paper can buy a player again', true)
          await c.query(`update players set club_id = null, market_tier =
                           (select league_tier from clubs where id = $2)
                          where id = $1`, [spare, made.club])
        } catch (e) {
          ok('a club with 4,000 of arrears on paper can buy a player again', false,
            (e as Error).message.split('\n')[0])
        }
      } else {
        say('   (no free player on the bench; the gate function is gone, which is the check)')
        ok('a club with arrears is no longer gated', true)
      }
    }

    rule('B5. WHAT WAS NOT PUT BACK, AND WAS NEVER GOING TO BE')
    {
      say('   The grant of 100,000 was paid into a purse. It is still spent, or still')
      say('   sitting there, exactly as the manager left it. Nothing above touched it.')
      say('   The 6,000 of wages collected left the economy. They are still gone.')
      say('   The 2,500 of relief was never a coin movement, so there is nothing to')
      say('   reverse.')
      eq('the record of the grant survives, for a correction to be computed from',
        await num(c, 'select count(*) from wage_grants'), 1)
      eq('and so does the record of every coin collected',
        await num(c, `select count(*) from match_finances
                       where mode = 'charge' and wages_paid > 0`), 2)
      ok('the file says so in words, where somebody running it will read it',
        readFileSync(M + '113_WITHDRAW.sql', 'utf8')
          .includes('WHAT IS NOT REVERSED, AND CANNOT BE'))
    }

    /* ================================================================ C */
    rule('C. AND IT CAN BE PUT BACK')
    {
      await c.query(readFileSync(M + '113_players_are_paid_wages.sql', 'utf8'))
      eq('113 is installed again',
        await num(c, `select count(*) from pg_trigger
                       where tgname = 'matches_wage_fix' and not tgisinternal`), 1)
      eq('onto the records that were kept',
        await num(c, 'select count(*) from match_finances'), 3)
      eq('the arrears are still 4,000, and mean something again',
        await num(c, 'select wage_debt_of($1)', [made.club]), 4000)
      eq('but wages are still OFF until somebody switches them on',
        await num(c, 'select count(*) from wage_activation'), 0)
      eq('and withdrawn_at still records that it happened',
        await val(c, 'select withdrawn_at is not null from wage_system'), true)
      eq('the gate is back', await val(c,
        `select to_regprocedure('public.wage_spend_block(uuid,integer,boolean)')
           is not null`), true)
      eq('and it refuses nothing while wages are off',
        await val(c, 'select wage_spend_block($1, 100000, false) is null', [made.club]), true)
    }
    /* ================================================================ D */
    rule('D. AND THE PURGE IS A DIFFERENT FILE, WITH ITS OWN LOCKS')
    {
      const purge = readFileSync(M + '113_PURGE.sql', 'utf8')
      const refuse = async (name: string, want: string, sql: string) => {
        await c.query('savepoint p')
        try {
          await c.query(sql)
          await c.query('release savepoint p')
          ok(name, false, 'it RAN')
        } catch (e) {
          await c.query('rollback to savepoint p')
          ok(name, (e as Error).message.includes(want),
            (e as Error).message.split('\n')[0].slice(0, 90))
        }
      }
      /* the file carries its own begin/commit, so the guards are tested
         against the body alone, inside a transaction that rolls back */
      const body = purge.replace(/^begin;$/m, '').replace(/^commit;$/m, '')
      await c.query('begin')
      await c.query('update wage_system set withdrawn_at = null')
      await refuse('it refuses while wages are still installed and not withdrawn',
        'have NOT been withdrawn', body)
      /**
       * SETTING THE COLUMN BY HAND IS NOT A WITHDRAWAL, and the first version
       * of this file believed it was: with withdrawn_at set and 113 still
       * fully installed it dropped the tables out from under ten spliced
       * bodies, and the next league match to finish would have failed. The
       * guard now checks the thing itself.
       */
      await c.query(`update wage_system set withdrawn_at = now()`)
      await refuse('a claim that it was withdrawn is not enough',
        'STILL INSTALLED', body)

      /* so withdraw it properly, inside the same transaction */
      const wd = readFileSync(M + '113_WITHDRAW.sql', 'utf8')
        .replace(/^begin;$/m, '').replace(/^commit;$/m, '')
      await c.query(wd)
      await refuse('and after a real withdrawal it still wants the phrase',
        'refused', body)
      await c.query(
        `select set_config('tactix.purge_wages', 'not the phrase', false)`)
      await refuse('a near miss is still a refusal', 'refused', body)

      await c.query(`select set_config('tactix.purge_wages',
                       'yes, destroy the wage records', false)`)
      try {
        await c.query(body)
        ok('with the phrase, it runs', true)
      } catch (e) {
        ok('with the phrase, it runs', false, (e as Error).message.split('\n')[0])
        await c.query('rollback'); await c.query('begin')
      }
      eq('with the phrase, every table goes',
        await num(c, `select count(*) from pg_class where relname in
                       ('wage_activation','match_finances','wage_credits',
                        'wage_ledger','wage_grants','wage_protection',
                        'wage_system','wage_anomaly')`), 0)
      eq('and every wage function with them',
        await num(c, `select count(*) from pg_proc p join pg_namespace n
                        on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname like 'wage%'`), 0)
      /**
       * AND WITH 113 GONE, THE DRY RUN GETS ITS REAL TEST.
       *
       * Run against a database that already has 113, the dry run reports
       * "already" for every splice and proves nothing about a FRESH apply --
       * which is the only kind production will ever see. Here, inside the
       * same transaction, 113 has just been purged out of existence, so this
       * is the first-time path: every table created, every body spliced,
       * every check run, against real squads and real league tiers.
       *
       * Its own begin/rollback are stripped because we are already inside a
       * transaction that will roll the whole lot back anyway.
       */
      const dry = readFileSync(M + '113_DRY_RUN.sql', 'utf8')
        .replace(/^begin;$/m, '').replace(/^rollback;$/m, '')
      const said: string[] = []
      const collect = (nn: { message?: string }) => said.push(nn.message ?? '')
      c.on('notice', collect)
      try {
        await c.query(dry)
        ok('the dry run passes on a database that has never had 113',
          said.some(x => x.includes('DRY RUN PASSED')),
          said.slice(-3).join(' | '))
        eq('and it spliced for real this time, not "already"',
          said.filter(x => /: already$/.test(x)).length, 0)
        ok('it wrote one preview statement from production-shaped data',
          said.some(x => /would pay \d+ a match for \d+ players \(preview\)/.test(x)),
          said.filter(x => x.startsWith('DRY RUN')).join(' | ').slice(0, 160))
      } catch (e) {
        ok('the dry run passes on a database that has never had 113', false,
          (e as Error).message.split('\n')[0])
        await c.query('rollback'); await c.query('begin')
      } finally {
        c.off('notice', collect)
      }

      await c.query('rollback')
      eq('(rolled back: the bench still has all eight tables)',
        await num(c, `select count(*) from pg_class where relname in
                       ('wage_activation','match_finances','wage_credits',
                        'wage_ledger','wage_grants','wage_protection',
                        'wage_system','wage_anomaly')`), 8)
      eq('with the record section C left behind, untouched',
        await val(c, 'select withdrawn_at is not null from wage_system'), true)
    }
  } finally {
    rule('Z. PUTTING THE BENCH BACK')
    try { await c.query('rollback') } catch { /* nothing open */ }
    await c.query('delete from wage_ledger')
    await c.query('delete from wage_credits')
    await c.query('delete from match_finances')
    await c.query('delete from wage_protection')
    await c.query('delete from wage_grants')
    await c.query('delete from wage_anomaly')
    await c.query('delete from wage_activation')
    await c.query(`update wage_system set withdrawn_at = null,
                     note = '113 players are paid wages'`)
    if (made.mgr)
      await c.query('update managers set coins = $2 where id = $1', [made.mgr, made.coins])
    if (made.club)
      await c.query('update clubs set claimed_by = $2 where id = $1',
        [made.club, made.claimed])
    if (made.window && made.window !== 'null') {
      await c.query(made.window)
      eq("the transfer window is back as 076 wrote it",
        await val(c, `select pg_get_functiondef(p.oid) = $1 from pg_proc p
                        join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname='public'
                         and p.proname='transfer_window_open'`, [made.window]), true)
    }
    eq("the rehearsal's own rows are gone",
      await num(c, 'select count(*) from match_finances'), 0)
    eq('113 is the live state of the bench',
      await num(c, `select count(*) from pg_trigger
                     where tgname = 'matches_wage_fix' and not tgisinternal`), 1)
    say()
    say(`${pass} passed, ${fail} failed`)
    await c.end()
  }
  if (fail) process.exit(1)
}

main().catch(e => { console.error(e); process.exit(1) })
