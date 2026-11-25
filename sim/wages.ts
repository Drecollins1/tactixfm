/**
 * Tactix FM — players' wages, put to the bench
 *
 *   npx --yes tsx sim/wages.ts
 *
 * THE BENCH ONLY. The address is checked and the cluster is asked which it is
 * before the first write, through sim/benchOnly.ts.
 *
 * WHAT IT IS FOR. 113 charges wages, and the two things that must be true of
 * it before anybody switches it on are not provable by reading the SQL:
 *
 *   1. THE DISPLAY-ONLY SEASON SHOWS EVERYTHING AND TAKES NOTHING. Not
 *      "charges nothing" -- that part is easy -- but shows a real bill, a
 *      real result, a real income and the manager's REAL closing balance,
 *      while his coins move by exactly the income and not a coin more.
 *   2. THE ACTIVATION BOUNDARY HOLDS FROM BOTH SIDES. A match that kicked
 *      off before activation is never charged however late it finishes, and
 *      a match that kicked off after it is charged exactly once however many
 *      times settlement is run, retried or caught up.
 *
 * HOW THE STAGING IS RESTORED. Sections B to K run inside ONE transaction
 * that always rolls back, so the claimed clubs, the coins, the fixtures, the
 * statements, the grants and the activation row all disappear whether the run
 * passes or fails. DDL is transactional in Postgres, which is why the
 * transfer window can be forced open and the league's tier changed for the
 * length of the test with nothing to put back.
 *
 * SECTION L CANNOT SHARE THAT TRANSACTION, because two sessions contending
 * for the same lock have to be able to see each other's committed rows. It
 * stages its own club and statement, commits, and removes both in a
 * `finally` -- by id, so a failure in the middle still restores.
 *
 * EVERY EXPECTED REFUSAL IS WRAPPED IN A SAVEPOINT. A failed statement
 * poisons a Postgres transaction, so a test that proves a refusal has to be
 * able to carry on afterwards.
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

let fail = 0
let pass = 0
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
const rows = async (c: Client, sql: string, p: unknown[] = []): Promise<Row[]> =>
  (await c.query(sql, p)).rows as Row[]

/** Run something that is expected to be refused, and report the code. */
async function refused(c: Client, name: string, want: string, sql: string, p: unknown[] = []) {
  await c.query('savepoint s')
  try {
    await c.query(sql, p)
    await c.query('release savepoint s')
    ok(name, false, 'it was ALLOWED')
  } catch (e) {
    await c.query('rollback to savepoint s')
    const msg = (e as Error).message
    ok(name, msg.includes(want), `got "${msg.split('\n')[0]}", wanted ${want}`)
  }
}
async function allowed(c: Client, name: string, sql: string, p: unknown[] = []) {
  await c.query('savepoint s')
  try {
    await c.query(sql, p)
    await c.query('release savepoint s')
    ok(name, true)
  } catch (e) {
    await c.query('rollback to savepoint s')
    ok(name, false, (e as Error).message.split('\n')[0])
  }
}

const ACTIVE = '22222222-2222-2222-2222-222222222222'

async function main() {
  env()
  const conn = String(process.env.TEST_PG ?? '')
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  const warnings: string[] = []
  c.on('notice', n => { if (/warning/i.test(String(n.severity))) warnings.push(n.message ?? '') })
  await c.connect()
  await requireBenchServer(c, ref)

  say('Tactix FM — players\' wages on the bench')
  say('=======================================')

  /* ================================================================== A
     THE ARITHMETIC. Read-only, outside any transaction. */
  rule('A. WHAT A PLAYER COSTS')
  {
    eq('the approved rate is 22', await val(c, 'select wage_base()'), 22)

    /* one win buys the same number of matchdays at every tier -- the
       property the whole design rests on, and the reason no part of it
       carries a tier-specific number */
    const tiers = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']
    const days: number[] = []
    let formulaHolds = true
    for (const t of tiers) {
      const ref = await num(c, 'select wage_tier_avg($1)', [t])
      const w = await num(c, 'select wage_of($1, 26, $2)', [ref, t])
      const want = await num(c,
        'select (round(wage_base() * wage_tier_mult($1) / 10) * 10)::int', [t])
      const income = await num(c, 'select round(3000 * wage_tier_mult($1))::int', [t])
      if (w !== want) formulaHolds = false
      days.push(income / (w * 20))
      say(`   ${t.padEnd(9)} reference ${ref}  wage ${w} (formula ${want})`
        + `  win ${income}`
        + `  = ${(income / (w * 20)).toFixed(2)} matchdays of a 20-man bill`)
    }
    /**
     * THE FORMULA IS ASSERTED; THE MATCHDAYS FIGURE IS REPORTED.
     *
     * At a tier's reference rating the price terms cancel exactly, so the
     * wage must be BASE x the tier multiplier, rounded the way wage_of
     * rounds. That is a real check against production's player_price.
     *
     * The matchdays figure is NOT asserted to be equal across tiers. It is
     * only equal when nothing rounds, and this candidate rounds to ten
     * because that is what was approved. An earlier version of this test
     * demanded equality on the strength of a squad of twenty
     * identically-rated players -- the one arrangement where every wage
     * rounds the same way -- and real squads differ by under 1%
     * (113_ROUNDING_IMPACT.sql).
     */
    ok('the reference wage is BASE x the tier multiplier, at every tier',
      formulaHolds, days.map((d, i) => tiers[i]).join(' '))
    say(`   (matchdays spread ${(Math.max(...days) - Math.min(...days)).toFixed(3)}`
      + ' -- reported, not asserted: this candidate rounds to ten)')

    /* a reference-rated 26-year-old costs the same share of his tier at
       every tier, which is what makes that true */
    /* unrounded it would be 3000/(20*22) = 6.818 everywhere, exactly; with
       rounding to ten it lands between 6.25 and 7.50 for this hypothetical
       uniform squad, and within 1% of the unrounded figure for a real one */
    ok('and every tier is within a tenth of 6.8 matchdays',
      days.every(d => Math.abs(d - 6.818) < 0.7),
      days.map(d => d.toFixed(2)).join(' '))
    eq('a wage is a multiple of ten, as approved',
      await num(c, "select wage_of(70, 24, 'Gold') % 10"), 0)
    ok('nobody is paid a negative wage',
      await num(c, 'select count(*) from (select wage_of(g, a, t) w'
        + ' from generate_series(40, 95) g, generate_series(16, 40) a,'
        + ' unnest(array[\'Bronze\',\'Elite\']) t) x where w < 0') === 0)
    ok('a 21-year-old costs more than a 33-year-old of the same rating',
      await num(c, 'select wage_of(70,21,\'Gold\')') > await num(c, 'select wage_of(70,33,\'Gold\')'))
  }

  /* the one-row tables are shaped so a second row is impossible */
  rule('A2. THE SHAPE OF THE RECORDS')
  {
    eq('wage_system has exactly one row', await num(c, 'select count(*) from wage_system'), 1)
    eq('113 recorded when it was installed',
      await val(c, 'select installed_at is not null from wage_system'), true)
    eq('nothing has been withdrawn',
      await val(c, 'select withdrawn_at is null from wage_system'), true)
    eq('a settled statement is protected by a trigger',
      await num(c, `select count(*) from pg_trigger
                     where tgname = 'match_finances_immutable'
                       and not tgisinternal`), 1)
    eq('the kickoff trigger is on matches',
      await num(c, `select count(*) from pg_trigger
                     where tgname = 'matches_wage_fix' and not tgisinternal`), 1)
    eq('the departure write-off is on managers',
      await num(c, `select count(*) from pg_trigger
                     where tgname = 'wage_writeoff_on_manager_delete'
                       and not tgisinternal`), 1)
    /* WALKED, NOT LISTED. A list is a list of the ones I remembered, and
       three functions written after section 16 had been left open to anon
       exactly that way. */
    eq('every wage function is service_role only',
      await num(c, `select count(*) from pg_proc p
                      join pg_namespace ns on ns.oid = p.pronamespace
                     where ns.nspname = 'public'
                       and (p.proname like 'wage\\_%'
                            or p.proname = 'activate_wages'
                            or p.proname = 'match_finances_immutable')
                       and (p.proacl is null
                            or p.proacl::text like '%anon=%'
                            or p.proacl::text like '%authenticated=%'
                            or p.proacl::text like '%{=X%')`), 0)
    eq('the splice helpers did not outlive the migration',
      await num(c, `select count(*) from pg_proc p join pg_namespace n
                      on n.oid = p.pronamespace
                     where n.nspname='public'
                       and p.proname in ('one_def','splice_once')`), 0)
    for (const t of ['wage_activation', 'match_finances', 'wage_credits',
      'wage_ledger', 'wage_grants', 'wage_protection', 'wage_system',
      'wage_anomaly']) {
      eq(`${t} is row-level secured`,
        await val(c, `select relrowsecurity from pg_class
                       where oid = ('public.' || $1)::regclass`, [t]), true)
      eq(`${t} is closed to anon and authenticated`,
        await num(c, `select count(*) from information_schema.role_table_grants
                       where table_schema='public' and table_name=$1
                         and grantee in ('anon','authenticated','PUBLIC')`, [t]), 0)
    }
  }

  await c.query('begin')
  try {
    /* ================================================================ B
       STAGING. All of it inside a transaction that rolls back. */
    rule('B. STAGING')

    await c.query(
      `create or replace function public.transfer_window_open() returns boolean
         language sql stable set search_path to 'public' as $f$ select true $f$`)

    const league = String(await val(c,
      `select id from leagues where name = 'Bronze League 1'`))
    await c.query(`update leagues set tier = 'Bronze' where id = $1`, [league])

    /* nobody else is mid-match, so finish_matches() claims only what the
       test stages */
    await c.query(`update matches set status = 'completed', stats_applied = true
                    where status in ('live','in_progress')`)
    await c.query('update clubs set claimed_by = null')
    await c.query('delete from match_finances')
    await c.query('delete from wage_ledger')
    await c.query('delete from wage_credits')
    await c.query('delete from wage_protection')
    await c.query('delete from wage_grants')
    await c.query('delete from wage_anomaly')
    await c.query('delete from wage_activation')

    const squads = await rows(c,
      `select c.id, c.name,
              (select count(*) from players p
                where p.club_id = c.id and p.academy_club_id is null) as n
         from clubs c order by n desc limit 6`)
    const mgrs = await rows(c, 'select id, username from managers order by id limit 6')
    if (squads.length < 4 || mgrs.length < 4) throw new Error('the bench has too little to stage')

    const A = String(squads[0].id), mA = String(mgrs[0].id)
    const B = String(squads[1].id), mB = String(mgrs[1].id)
    const D = String(squads[2].id), mD = String(mgrs[2].id)
    const E = String(squads[3].id), mE = String(mgrs[3].id)
    for (const [club, mgr] of [[A, mA], [B, mB], [D, mD], [E, mE]])
      await c.query(`update clubs set claimed_by = $2, squad_selected_at = now(),
                            league_tier = 'Bronze' where id = $1`, [club, mgr])
    await c.query('update managers set coins = 400000')

    const bill = await num(c, `select wage_bill_of($1, 'Bronze')`, [A])
    const count = await num(c, 'select wage_squad_count($1)', [A])
    say(`   ${String(squads[0].name)}: ${count} paid men, ${bill} coins a match`)
    ok('the staged club has a real bill', bill > 0, String(bill))

    let round = 900
    const fixture = async (home: string, away: string, when: Date) => {
      round += 1
      return String(await val(c,
        `insert into matches (season_id, league_id, home_club_id, away_club_id,
                              round, match_date, status)
         values ($1, $2, $3, $4, $5, $6, 'scheduled') returning id`,
        [ACTIVE, league, home, away, round, when.toISOString()]))
    }
    /**
     * IT SETS started_at, BECAUSE playMatch DOES (lib/playMatch.ts:526) and
     * because the activation boundary is now read from the kickoff that
     * actually happened rather than the one in the fixture list. `when` means
     * "it kicked off then", so it moves both; no argument means "now".
     */
    const kickOff = async (m: string, when?: Date) => {
      if (when)
        await c.query(`update matches set match_date = $2, started_at = $2
                        where id = $1`, [m, when.toISOString()])
      else
        await c.query('update matches set started_at = now() where id = $1', [m])
      await c.query(`update matches set status = 'live' where id = $1`, [m])
    }
    const whistle = async (m: string, hs: number, as_: number) => {
      await c.query(
        `update matches set home_score = $2, away_score = $3,
                fatigue_applied = true, full_time_at = now() - interval '1 minute'
          where id = $1`, [m, hs, as_])
      return await num(c, 'select finish_matches()')
    }
    const coins = (mgr: string) => num(c, 'select coalesce(coins,0) from managers where id = $1', [mgr])
    /**
     * IN ARREARS BUT NOT PROTECTED IS A STATE THAT HAS TO BE ARRANGED.
     *
     * Entry is automatic, so a club that falls short of a bill is protected
     * from that same settlement onward. The approved rule 4 -- block
     * payroll-increasing moves while in arrears and not protected -- therefore
     * describes a club that owes money AND can afford its next bill, which is
     * the CAN_PAY branch of wage_entry_block. The harness reaches it by
     * closing the episode, which is also what the write-off does.
     */
    const unprotect = (club: string) => c.query(
      `update wage_protection set left_at = now()
         where club_id = $1 and left_at is null`, [club])
    const stmt = (m: string, club: string) =>
      one(c, 'select * from match_finances where match_id = $1 and club_id = $2', [m, club])

    /* ================================================================ C
       THE DISPLAY-ONLY SEASON, END TO END. */
    rule('C. A FINISHED MATCH IN THE DISPLAY-ONLY SEASON')
    {
      eq('wages are not switched on', await num(c, 'select count(*) from wage_activation'), 0)

      const m = await fixture(A, B, new Date())
      await kickOff(m)

      const atKickoff = await stmt(m, A)
      ok('the bill was written down at kickoff', atKickoff.id !== undefined)
      eq('and it is a preview', atKickoff.mode, 'preview')
      eq('the recorded bill is the squad\'s real bill', atKickoff.wage_bill, bill)
      eq('the squad it was counted over is recorded', atKickoff.squad_count, count)
      ok('nothing is settled yet', atKickoff.settled_at === null)

      const before = await coins(mA)
      const beforeB = await coins(mB)
      const n = await whistle(m, 2, 0)
      eq('one match was settled', n, 1)

      const s = await stmt(m, A)
      const after = await coins(mA)
      const income = 3000      // a Bronze win

      say(`   bill ${s.wage_bill}   income ${s.income}   paid ${s.wages_paid}`
        + `   balance ${s.balance_before} -> ${s.balance_after}`)

      eq('the result is recorded', s.result, 'win')
      eq('the income is recorded', s.income, income)
      eq('the illustrative bill is still shown', s.wage_bill, bill)
      eq('NOT ONE COIN OF WAGES WAS TAKEN', s.wages_paid, 0)
      eq('no arrears were created', s.unpaid_added, 0)
      eq('the club owes nothing', s.debt_after, 0)
      eq('no relief was needed, because nothing was charged', s.relief_applied, 0)
      eq('the opening balance is the real one', s.balance_before, before)
      eq('the closing balance is the REAL closing balance', s.balance_after, after)
      eq('and the purse moved by exactly the income', after - before, income)
      eq('the loser earned nothing and was charged nothing',
        await coins(mB) - beforeB, 0)
      eq('the loser got a statement too', (await stmt(m, B)).mode, 'preview')
      eq('the loser\'s is settled and empty', (await stmt(m, B)).wages_paid, 0)

      eq('no ledger movement exists', await num(c, 'select count(*) from wage_ledger'), 0)
      eq('no credit was claimed', await num(c, 'select count(*) from wage_credits'), 0)
      eq('nobody entered protection', await num(c, 'select count(*) from wage_protection'), 0)
      eq('nothing was written down as an anomaly',
        await num(c, 'select count(*) from wage_anomaly'), 0)

      /* a preview is a preview: the pop-up can tell them apart without
         reading anything but the row */
      eq('a preview is distinguishable from a deduction in one column',
        await num(c, `select count(*) from match_finances
                       where mode = 'preview' and coalesce(wages_paid, 0) <> 0`), 0)
    }

    rule('C2. A SALE AND A LOAN FEE DURING THE DISPLAY-ONLY SEASON')
    {
      /* the credit paths were spliced, so the display-only season has to
         prove the splices still pay the seller */
      const seller = await num(c, 'select coalesce(coins,0) from managers where id = $1', [mA])
      const man = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
          order by overall_rating limit 1`, [A]))
      const value = await num(c, 'select sell_value(overall_rating, age) from players where id = $1', [man])
      await c.query('select sell_player($1, $2, $3)', [mA, man, value])
      eq('the seller was paid in full, exactly as before 113',
        await num(c, 'select coalesce(coins,0) from managers where id = $1', [mA]) - seller, value)
      eq('and no claim row was invented', await num(c, 'select count(*) from wage_credits'), 0)
      eq('the market log still records it',
        await num(c, `select count(*) from market_log where player_id = $1 and action='sell'`, [man]), 1)
    }

    /* ================================================================ D
       THE SWITCH. */
    rule('D. ACTIVATION, AND THE GRANT')
    let activatedAt = ''
    {
      const before = new Map<string, number>()
      for (const m of [mA, mB, mD, mE]) before.set(m, await coins(m))

      const r = await one(c, `select activate_wages('bench test') as j`)
      const j = r.j as Record<string, unknown>
      say(`   ${j.clubs} clubs, ${j.coins} coins, base ${j.base_rate}`)
      eq('four managed clubs were granted', j.clubs, 4)
      eq('the rate was recorded', j.base_rate, 22)

      activatedAt = String(await val(c, 'select activated_at from wage_activation'))
      eq('there is exactly one activation row',
        await num(c, 'select count(*) from wage_activation'), 1)
      await refused(c, 'a second activation row is impossible', 'duplicate key',
        `insert into wage_activation (one, activated_at, base_rate, formula_tag,
            clubs_granted, coins_granted) values (true, now(), 22, 'x', 0, 0)`)

      const g = await one(c, 'select * from wage_grants where club_id = $1', [A])
      const expect = Math.max(100000, Number(g.bill_per_match) * 6)
      eq('the grant is the greater of 100,000 and six matches', g.amount, expect)
      eq('and it says which bound it', g.bound_by, expect === 100000 ? 'floor' : 'six_matches')
      eq('it was ADDED to what the manager had',
        await coins(mA) - (before.get(mA) ?? 0), Number(g.amount))
      eq('every granted club got an inbox message',
        await num(c, `select count(*) from notifications where kind = 'wage_grant'`), 4)
      eq('the grant row points at the message',
        await val(c, 'select notice_id is not null from wage_grants where club_id = $1', [A]), true)

      const again = (await one(c, `select activate_wages('again') as j`)).j as Record<string, unknown>
      eq('calling it twice does nothing', again.already, true)
      eq('and pays no second grant',
        await num(c, 'select count(*) from wage_grants'), 4)
      eq('nor sends a second message',
        await num(c, `select count(*) from notifications where kind = 'wage_grant'`), 4)
    }

    /* ================================================================ E
       THE BOUNDARY. */
    rule('E. A MATCH THAT KICKED OFF BEFORE ACTIVATION, FINISHED AFTER IT')
    {
      const m = await fixture(A, B, new Date())
      /* kicked off a minute before the switch was thrown */
      await kickOff(m, new Date(new Date(activatedAt).getTime() - 60_000))
      const s0 = await stmt(m, A)
      eq('its statement is a preview', s0.mode, 'preview')

      const before = await coins(mA)
      await whistle(m, 3, 1)
      const s = await stmt(m, A)
      ok('it settled', s.settled_at !== null && s.settled_at !== undefined)
      eq('it kept its income in full', s.income, 3000)
      eq('AND IT WAS CHARGED NOTHING', s.wages_paid, 0)
      eq('no arrears', s.unpaid_added, 0)
      eq('the purse moved by the income alone', await coins(mA) - before, 3000)
    }

    rule('E2. A MATCH THAT KICKED OFF AFTER ACTIVATION')
    {
      const m = await fixture(A, B, new Date())
      await kickOff(m)
      const s0 = await stmt(m, A)
      eq('its statement is a charge', s0.mode, 'charge')
      eq('the amount is fixed at kickoff', s0.wage_bill !== undefined, true)
      const fixedBill = Number(s0.wage_bill)

      /* move the squad AFTER kickoff: the bill must not follow it */
      const man = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
          order by overall_rating limit 1`, [A]))
      await c.query('update players set club_id = null, market_tier = $2 where id = $1',
        [man, 'Bronze'])
      ok('the squad is smaller than it was at kickoff',
        await num(c, 'select wage_squad_count($1)', [A]) < Number(s0.squad_count))

      const before = await coins(mA)
      await whistle(m, 1, 0)
      const s = await stmt(m, A)
      say(`   bill ${s.wage_bill}  income ${s.income}  paid ${s.wages_paid}`
        + `  ${s.balance_before} -> ${s.balance_after}`)
      eq('the bill is the one fixed at kickoff, not the one calculated now',
        s.wage_bill, fixedBill)
      eq('the whole bill was paid', s.wages_paid, fixedBill)
      eq('nothing went unpaid', s.unpaid_added, 0)
      eq('the purse moved by income minus wages',
        await coins(mA) - before, 3000 - fixedBill)
      eq('the recorded closing balance is the real one',
        s.balance_after, await coins(mA))

      /* put him back for the sections below */
      await c.query('update players set club_id = $2, market_tier = null where id = $1', [man, A])
    }

    rule('E3. SETTLING THE SAME MATCH AGAIN, AND AGAIN')
    {
      const m = await fixture(A, B, new Date())
      await kickOff(m)
      const before = await coins(mA)
      await whistle(m, 0, 0)
      const s = await stmt(m, A)
      const mid = await coins(mA)
      eq('a draw pays 1,000 at Bronze', s.income, 1000)

      eq('finish_matches finds nothing left to claim', await num(c, 'select finish_matches()'), 0)
      eq('the purse did not move again', await coins(mA), mid)

      eq('settling it by hand charges nothing a second time',
        await num(c, 'select wage_settle_match($1)', [m]), 0)
      eq('the purse still did not move', await coins(mA), mid)
      eq('and there is still exactly one statement for that club',
        await num(c, 'select count(*) from match_finances where match_id = $1 and club_id = $2',
          [m, A]), 1)
      eq('the purse moved exactly once in total',
        await coins(mA) - before, 1000 - Number(s.wages_paid) - Number(s.debt_repaid))
    }

    rule('E4. A CATCH-UP PASS, DAYS LATE')
    {
      const m = await fixture(D, E, new Date())
      /* kicked off yesterday, after activation, and never settled */
      await kickOff(m, new Date(Date.now() + 1000))
      await c.query(`update matches set match_date = now() - interval '2 days',
                            full_time_at = now() - interval '2 days'
                      where id = $1`, [m])
      const s0 = await stmt(m, D)
      eq('it is a charge', s0.mode, 'charge')

      const before = await coins(mD)
      const n = await whistle(m, 2, 2)
      eq('the catch-up claimed it', n, 1)
      const s = await stmt(m, D)
      eq('and charged it once', s.wages_paid, s.wage_bill)
      eq('the purse moved by income minus wages',
        await coins(mD) - before, 1000 - Number(s.wages_paid))
    }

    rule('E5. A LEAGUE FORFEIT IS CHARGED, AND EARNS NOTHING')
    {
      const m = await fixture(D, E, new Date(Date.now() + 3600_000))
      /* resolve_forfeit completes it from 'scheduled': finish_matches never
         sees this fixture at all */
      const before = await coins(mD)
      await c.query(`select resolve_forfeit($1, 'both')`, [m])
      const s = await stmt(m, D)
      ok('the forfeited fixture got a statement', s.id !== undefined)
      eq('and it is a charge, decided when it was resolved', s.mode, 'charge')
      eq('the result says forfeit', s.result, 'forfeit')
      eq('it earned no income', s.income, 0)
      ok('and the wages were charged', Number(s.wages_paid) + Number(s.unpaid_added) > 0,
        `paid ${s.wages_paid} unpaid ${s.unpaid_added}`)
      eq('the purse fell by what was paid', before - await coins(mD), Number(s.wages_paid))
      eq('finish_matches never saw it', await num(c, 'select finish_matches()'), 0)

      eq('resolving it again charges nothing more',
        await num(c, 'select wage_settle_match($1)', [m]), 0)
    }

    rule('E6. A MISSING POST-ACTIVATION STATEMENT IS NOT PASSED OVER')
    {
      const m = await fixture(D, E, new Date())
      await kickOff(m)
      /* simulate the fault the requirement is about: the statement is gone
         when settlement arrives */
      await c.query('delete from match_finances where match_id = $1', [m])
      eq('there is no statement', await num(c,
        'select count(*) from match_finances where match_id = $1', [m]), 0)

      const before = await coins(mD)
      await whistle(m, 1, 0)

      eq('settlement wrote the fault down',
        await num(c, `select count(*) from wage_anomaly where match_id = $1`, [m]) > 0, true)
      eq('and recorded it as unresolved, not repaired',
        await val(c, `select kind from wage_anomaly where match_id = $1 limit 1`, [m]),
        'statement_missing')
      eq('nothing was invented: there is still no statement',
        await num(c, 'select count(*) from match_finances where match_id = $1', [m]), 0)
      eq('the income was paid in full', await coins(mD) - before, 3000)
      eq('and nothing was charged', await num(c,
        `select coalesce(sum(wages_paid),0) from match_finances
          where match_id = $1`, [m]), 0)
      ok('a warning was raised, not swallowed',
        warnings.some(w => w.includes('no wage statement')),
        `warnings: ${warnings.length}`)
      /* R1 and R1b take this further: after a transfer, after a loan return
         and after a takeover, where a reconstruction would have been a
         fabrication rather than merely a guess */
    }

    rule('E7. A FRIENDLY IS NEVER CHARGED')
    {
      /* friendlies are gated to the close season (a trigger of their own);
         replaced for the length of the test, undone by the rollback, because
         what is under test is 113's league_id condition and not that gate */
      await c.query(
        `create or replace function public.friendly_match_is_in_season()
           returns trigger language plpgsql as $f$ begin return new; end $f$`)
      const m = String(await val(c,
        `insert into matches (season_id, league_id, home_club_id, away_club_id,
                              round, match_date, status, is_friendly)
         values ($1, null, $2, $3, null, now(), 'scheduled', true) returning id`,
        [ACTIVE, A, B]))
      await c.query(`update matches set status = 'live' where id = $1`, [m])
      eq('a friendly gets no statement',
        await num(c, 'select count(*) from match_finances where match_id = $1', [m]), 0)
      const before = await coins(mA)
      await c.query(`update matches set fatigue_applied = true,
                            full_time_at = now() - interval '1 minute',
                            home_score = 4, away_score = 0 where id = $1`, [m])
      await c.query('select finish_matches()')
      eq('and moves no coins at all', await coins(mA), before)
      eq('still no statement',
        await num(c, 'select count(*) from match_finances where match_id = $1', [m]), 0)
    }

    /* ================================================================ F
       ARREARS, RELIEF AND HARDSHIP. */
    rule('F. A CLUB THAT CANNOT PAY')
    {
      /**
       * HALF A BILL, NOT "THE BILL LESS 500". A fixed shortfall assumed the
       * bill was bigger than 500, and when the bench's squads shifted it was
       * not: the setup put the manager on MINUS fourteen coins and the test
       * failed describing a state the game cannot reach. Half is short
       * whatever the bill is.
       */
      const billD = await num(c, `select wage_bill_of($1, 'Bronze')`, [D])
      const had = Math.floor(billD / 2)
      ok('the staged club has a bill worth being short of', billD > 1, String(billD))
      await c.query('update managers set coins = $2 where id = $1', [mD, had])

      const m = await fixture(E, D, new Date())     // D away, and loses
      await kickOff(m)
      await whistle(m, 2, 0)
      const s = await stmt(m, D)
      say(`   bill ${s.wage_bill}  income ${s.income}  paid ${s.wages_paid}`
        + `  unpaid ${s.unpaid_added}  debt ${s.debt_after}`)
      eq('he paid what he had', s.wages_paid, had)
      eq('and the rest is arrears', s.unpaid_added, Number(s.wage_bill) - had)
      eq('his purse is empty', await coins(mD), 0)
      eq('the club owes the shortfall',
        await num(c, 'select wage_debt_of($1)', [D]),
        Number(s.wage_bill) - had)
      eq('he entered protection', await num(c,
        'select count(*) from wage_protection where club_id = $1 and left_at is null', [D]), 1)
      eq('and wage_protected says so', await val(c, 'select wage_protected($1)', [D]), true)
      eq('hardship is private: the club_id is the only key',
        await num(c, `select count(*) from information_schema.role_table_grants
                       where table_name = 'wage_protection'
                         and grantee in ('anon','authenticated')`), 0)
    }

    rule('F2. RELIEF IS WHAT A DEFEAT COSTS A PROTECTED CLUB')
    {
      /**
       * THE CAP ONLY EVER BINDS ON A BAD RESULT, and that is worth stating
       * plainly because it was not obvious until the bench said so. A normal
       * squad's bill is about a sixth of a win, so a protected club that WINS
       * pays its bill in full and gets no relief at all. A club that LOSES
       * earns nothing, the cap is nothing, and its own players' wages are
       * relieved entirely. Protection is therefore worth exactly the matches
       * a struggling club loses -- which is the right shape for it.
       */
      const billD = await num(c, `select wage_bill_of($1, 'Bronze')`, [D])
      const owed0 = await num(c, 'select wage_debt_of($1)', [D])
      await c.query('update managers set coins = 0 where id = $1', [mD])

      const lost = await fixture(E, D, new Date())     // D away, and loses
      await kickOff(lost)
      await whistle(lost, 2, 0)
      const s = await stmt(lost, D)
      say(`   LOST:  bill ${s.wage_bill}  income ${s.income}`
        + `  paid ${s.wages_paid}  relieved ${s.relief_applied}`
        + `  unpaid ${s.unpaid_added}`)
      eq('a defeat earns nothing', s.income, 0)
      eq('so the charge was capped at nothing', s.wages_paid, 0)
      eq('and the whole bill was relieved', s.relief_applied, s.wage_bill)
      eq('NO NEW ARREARS ACCRUED', s.unpaid_added, 0)
      eq('no cash was created: the purse is still empty', await coins(mD), 0)
      eq('the old arrears are still payable',
        await num(c, 'select wage_debt_of($1)', [D]), owed0)
      eq('relief put nothing into the economy',
        await num(c, `select count(*) from wage_credits
                       where club_id = $1 and gross > 0`, [D]), 0)
      eq('the episode records the relief',
        await num(c, `select relief_total from wage_protection
                       where club_id = $1 and left_at is null`, [D]),
        Number(s.relief_applied))

      /* and a win, while still protected, pays in full */
      const won = await fixture(D, E, new Date())
      await kickOff(won)
      await whistle(won, 1, 0)
      const w = await stmt(won, D)
      say(`   WON:   bill ${w.wage_bill}  income ${w.income}`
        + `  paid ${w.wages_paid}  relieved ${w.relief_applied}`)
      ok('a protected club that wins pays its bill in full',
        Number(w.wages_paid) === Number(w.wage_bill),
        `paid ${w.wages_paid} of ${w.wage_bill}`)
      eq('and gets no relief', w.relief_applied, 0)
      ok('because the bill is smaller than a win',
        Number(w.wage_bill) < Number(w.income),
        `${w.wage_bill} vs ${w.income}`)
    }

    rule('F3. PROTECTION CLOSES THE PAYROLL, NOT THE EXIT')
    {
      /* F2's win may have cleared the arrears and the buffer, so put the
         club back where this section needs it: owing, broke, protected */
      await c.query('update managers set coins = 0 where id = $1', [mD])
      if (!(await val(c, 'select wage_protected($1)', [D]))) {
        const m = await fixture(E, D, new Date())
        await kickOff(m)
        await whistle(m, 4, 0)
      }
      eq('the club is protected', await val(c, 'select wage_protected($1)', [D]), true)
      await c.query('update managers set coins = 900000 where id = $1', [mD])

      const spare = String(await val(c,
        `select id from players where club_id is null and market_tier = 'Bronze'
            and not coalesce(is_star, false)
          order by overall_rating limit 1`) ?? '')
      if (spare && spare !== 'null' && spare !== 'undefined') {
        const price = await num(c, 'select player_price(overall_rating, age) from players where id = $1', [spare])
        await refused(c, 'a protected club may not buy', 'WAGE_PROTECTED_NO_PAYROLL',
          'select buy_player($1, $2, $3)', [mD, spare, price])
      } else ok('a protected club may not buy', false, 'no free player on the bench to try with')

      const prospect = String(await val(c,
        `select id from players where academy_club_id = $1 limit 1`, [D]) ?? '')
      if (prospect && prospect !== 'null' && prospect !== 'undefined')
        await refused(c, 'nor promote a prospect on its own', 'WAGE_PROTECTED_NO_PAYROLL',
          'select promote_prospect($1, $2)', [mD, prospect])
      else
        eq('nor promote a prospect on its own (gate read directly)',
          await val(c, 'select wage_spend_block($1, 100, false)', [D]),
          'WAGE_PROTECTED_NO_PAYROLL')

      eq('a swap that merely holds the bill is refused',
        await val(c, 'select wage_spend_block($1, 0, false)', [D]),
        'WAGE_PROTECTED_NO_PAYROLL')
      eq('but one that cuts it is permitted',
        await val(c, 'select wage_spend_block($1, -1, false) is null', [D]), true)
      eq('and capital spending is closed while protected',
        await val(c, 'select wage_spend_block($1, -1, true)', [D]),
        'WAGE_PROTECTED_NO_CAPITAL')
      await c.query('update managers set coins = 0 where id = $1', [mD])
    }

    rule('F4. LEAVING, AND COMING BACK')
    {
      const billD = await num(c, 'select wage_threshold_bill($1)', [D])
      const owed = await num(c, 'select wage_debt_of($1)', [D])
      /* enough to clear the arrears AND stand three bills clear of the next */
      await c.query('update managers set coins = $2 where id = $1',
        [mD, owed + 4 * billD])
      const m = await fixture(D, E, new Date())
      await kickOff(m)
      await whistle(m, 2, 0)
      eq('the arrears were cleared from the surplus',
        await num(c, 'select wage_debt_of($1)', [D]), 0)
      eq('and he left protection', await val(c, 'select wage_protected($1)', [D]), false)
      eq('the episode records when and on what',
        await val(c, `select left_at is not null and left_on is not null
                        from wage_protection where club_id = $1
                       order by entered_at desc limit 1`, [D]), true)

      /* and back in again, which is approved to be unrestricted */
      await c.query('update managers set coins = 0 where id = $1', [mD])
      const m2 = await fixture(E, D, new Date())
      await kickOff(m2)
      await whistle(m2, 3, 0)
      ok('arrears again', await num(c, 'select wage_debt_of($1)', [D]) > 0)
      eq('and re-entry was not refused', await val(c, 'select wage_protected($1)', [D]), true)
      ok('two episodes are recorded',
        await num(c, 'select count(*) from wage_protection where club_id = $1', [D]) >= 2)
      eq('the buffer is three bills', await num(c, 'select wage_buffer_bills()'), 3)
      eq('and it is measured against the LAST RECORDED bill, not today\'s squad',
        await num(c, 'select wage_threshold_bill($1)', [D]),
        await num(c, `select wage_bill from match_finances
                       where club_id = $1 and settled_at is not null
                      order by kicked_off_at desc, match_id desc limit 1`, [D]))
    }

    rule('F5. A BORROWED PLAYER BLOCKS ENTRY, AND THE MANAGER CAN FIX IT')
    {
      await c.query(`update wage_protection set left_at = now()
                      where club_id = $1 and left_at is null`, [D])
      const man = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null limit 1`, [E]))
      /* 110's own guard refuses a hand-written loan move unless the caller
         says it is one, which is how loan_accept does it */
      await c.query(`select set_config('tactix.loan_move', 'on', false)`)
      await c.query('update players set owner_club_id = $2, club_id = $3 where id = $1',
        [man, E, D])
      await c.query(`select set_config('tactix.loan_move', 'off', false)`)
      eq('the club has a borrowed man', await val(c, 'select wage_has_borrowed($1)', [D]), true)
      eq('and that is why it cannot enter',
        await val(c, 'select wage_entry_block($1, 0)', [D]), 'BORROWED_PLAYER')
      await c.query(`select set_config('tactix.loan_move', 'on', false)`)
      await c.query('update players set club_id = $2, owner_club_id = null where id = $1', [man, E])
      await c.query(`select set_config('tactix.loan_move', 'off', false)`)
      eq('sending him back removes the block',
        await val(c, 'select wage_entry_block($1, 0) is distinct from $2',
          [D, 'BORROWED_PLAYER']), true)
      eq('a borrowed man is still charged for, at the borrower\'s tier',
        await num(c, 'select wage_delta_of($1, $2)', [D, man]) > 0, true)
    }

    /* ================================================================ G
       THE CREDIT PATHS. */
    rule('G. EVERY CREDIT MEETS THE ARREARS FIRST, AND ONLY ONCE')
    {
      const debt = await num(c, 'select wage_debt_of($1)', [D])
      ok('there are arrears to meet', debt > 0, String(debt))
      await c.query('update managers set coins = 0 where id = $1', [mD])

      const man = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
          order by overall_rating desc limit 1`, [D]))
      const value = await num(c, 'select sell_value(overall_rating, age) from players where id = $1', [man])
      ok('and a man worth more than them', value > debt, `${value} vs ${debt}`)

      await c.query('select sell_player($1, $2, $3)', [mD, man, value])
      eq('the arrears are gone', await num(c, 'select wage_debt_of($1)', [D]), 0)
      eq('and the balance of the fee reached the purse', await coins(mD), value - debt)
      eq('the claim says where it went',
        await num(c, `select to_debt from wage_credits where source_kind='player_sale'`), debt)
      eq('one ledger row per statement it cleared',
        await num(c, `select count(*) from wage_ledger where source_kind='player_sale'`) > 0, true)

      const log = String(await val(c,
        `select id from market_log where player_id=$1 and action='sell'`, [man]))
      eq('replaying the same credit does nothing',
        await num(c, `select wage_settle_credit('player_sale'::text, $1::uuid, $2::uuid,
          $3::integer, 'replay'::text)`,
          [log, D, value]), 0)
      eq('and the purse did not move', await coins(mD), value - debt)
    }

    rule('G2. A TRANSFER FEE AND A LOAN FEE GO THROUGH THE SAME CLAIM')
    {
      /* give E some arrears to aim a fee at */
      await c.query('update managers set coins = 0 where id = $1', [mE])
      const billE = await num(c, `select wage_bill_of($1, 'Bronze')`, [E])
      const m = await fixture(A, E, new Date())
      await kickOff(m)
      await whistle(m, 5, 0)
      const owes = await num(c, 'select wage_debt_of($1)', [E])
      ok('E is in arrears', owes > 0, String(owes))

      const man = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
          order by overall_rating desc limit 1`, [E]))
      const value = await num(c, 'select sell_value(overall_rating, age) from players where id = $1', [man])
      await c.query('select sell_player($1, $2, $3)', [mE, man, value])
      eq('a sale cleared what it could', await num(c, 'select wage_debt_of($1)', [E]),
        Math.max(0, owes - value))
      eq('the ledger and the statements agree',
        await num(c, `select coalesce(sum(unpaid_added),0) - coalesce((select sum(amount)
                        from wage_ledger where club_id = $1), 0)
                        from match_finances where club_id = $1`, [E]),
        await num(c, 'select wage_debt_of($1)', [E]))
      eq('every ledger row has a claim behind it',
        await num(c, `select count(*) from wage_ledger l
                       where not exists (select 1 from wage_credits w
                         where w.source_kind = l.source_kind
                           and w.source_id = l.source_id)`), 0)
      eq('no credit allocated more than it was worth',
        await num(c, `select count(*) from wage_credits where to_debt > gross`), 0)
    }

    /* ================================================================ H
       THE GATES, AT THE SERVER-SIDE ENTRY POINTS. */
    rule('H. THE SPENDING GATE IS IN THE RPCs, NOT IN A BUTTON')
    {
      /* B: in arrears, and then taken out of protection on purpose */
      await c.query('update managers set coins = 0 where id = $1', [mB])
      const m = await fixture(A, B, new Date())
      await kickOff(m)
      await whistle(m, 4, 0)
      ok('B is in arrears', await num(c, 'select wage_debt_of($1)', [B]) > 0)
      await unprotect(B)
      await c.query('update managers set coins = 900000 where id = $1', [mB])
      eq('and no longer protected', await val(c, 'select wage_protected($1)', [B]), false)
      eq('which is the CAN_PAY state the approved rule 4 describes',
        await val(c, 'select wage_entry_block($1, 900000)', [B]), 'CAN_PAY')

      const spare = String(await val(c,
        `select id from players where club_id is null and market_tier = 'Bronze'
            and not coalesce(is_star, false)
          order by overall_rating desc limit 1`))
      if (spare !== 'null') {
        const price = await num(c, 'select player_price(overall_rating, age) from players where id=$1', [spare])
        await refused(c, 'buy_player refuses a payroll increase', 'WAGE_ARREARS_NO_PAYROLL',
          'select buy_player($1, $2, $3)', [mB, spare, price])
      }
      const star = String(await val(c,
        `select id from players where club_id is null and is_star
            and market_tier = 'Bronze' limit 1`))
      if (star !== 'null') {
        const guide = await num(c, 'select player_price(overall_rating, age) from players where id=$1', [star])
        await refused(c, 'offer_for_star refuses too', 'WAGE_ARREARS_NO_PAYROLL',
          'select offer_for_star($1, $2, $3)', [mB, star, guide * 2])
      }
      const prospect = String(await val(c,
        'select id from players where academy_club_id = $1 limit 1', [B]) ?? '')
      if (prospect && prospect !== 'null' && prospect !== 'undefined')
        await refused(c, 'promote_prospect refuses too', 'WAGE_ARREARS_NO_PAYROLL',
          'select promote_prospect($1, $2)', [mB, prospect])
      else
        eq('promote_prospect refuses too (gate read directly)',
          await val(c, 'select wage_spend_block($1, 100, false)', [B]),
          'WAGE_ARREARS_NO_PAYROLL')

      eq('but capital spending is open, as approved',
        await val(c, 'select wage_spend_block($1, 0, true) is null', [B]), true)
      eq('and a sale is never refused',
        await val(c, 'select wage_spend_block($1, -1, false) is null', [B]), true)

      eq('and neither is taking a loan on -- the borrower is gated too',
        await val(c, `select wage_spend_block($1, wage_delta_of($1,
                        (select id from players where club_id = $2
                          and owner_club_id is null limit 1)), false)`, [B, A]),
        'WAGE_ARREARS_NO_PAYROLL')

      /**
       * THE TWO-STEP REDUCING SWAP, which is the one reading of
       * "payroll-increasing" I had to choose. The man leaves the squad by
       * hand here rather than through sell_player, because a sale's proceeds
       * go at the arrears first and would clear the very debt under test --
       * which is itself the answer to most of this problem in practice.
       */
      const sellable = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
          order by overall_rating desc limit 1`, [B]))
      const gone = await num(c, 'select wage_of(overall_rating, age, $2) from players where id = $1',
        [sellable, 'Bronze'])
      const recorded = await num(c, 'select wage_threshold_bill($1)', [B])
      await c.query(`update players set club_id = null, market_tier = 'Bronze'
                      where id = $1`, [sellable])
      const now_ = await num(c, `select wage_bill_of($1, 'Bronze')`, [B])
      say(`   recorded bill ${recorded}  bill now ${now_}  the man who left ${gone}`)
      ok('the calculated bill is now below the recorded one', now_ < recorded,
        `${now_} vs ${recorded}`)
      /* THE APPROVED RULE, AND NOT THE ONE I INVENTED. An earlier version
         let the payroll climb back up to the last recorded bill after a
         reduction, so that the approved atomic academy replacement would be
         reachable in two steps. It is not more permissive any more: any
         increase is refused, and the replacement has a call of its own
         (R6). */
      eq('no increase is permitted, however far the bill has fallen',
        await val(c, 'select wage_spend_block($1, 1, false)', [B]),
        'WAGE_ARREARS_NO_PAYROLL')
      eq('not even up to the last recorded bill',
        await val(c, 'select wage_spend_block($1, $2, false)',
          [B, Math.max(1, recorded - now_)]),
        'WAGE_ARREARS_NO_PAYROLL')
      eq('a reduction is still permitted',
        await val(c, 'select wage_spend_block($1, -1, false) is null', [B]), true)
      await c.query('update players set club_id = $2, market_tier = null where id = $1',
        [sellable, B])
    }

    rule('H2. LOAN_ACCEPT GATES THE BORROWER, AT THE BORROWER\'S TIER')
    {
      /* the borrower's tier is what prices him: same man, two tiers */
      await c.query(`update clubs set league_tier = 'Elite' where id = $1`, [E])
      await c.query(`update leagues set tier = 'Elite' where id = $1`, [league])
      const man = String(await val(c,
        `select id from players where club_id = $1 and owner_club_id is null limit 1`, [A]))
      const atElite = await num(c, 'select wage_delta_of($1, $2)', [E, man])
      await c.query(`update leagues set tier = 'Bronze' where id = $1`, [league])
      await c.query(`update clubs set league_tier = 'Bronze' where id = $1`, [E])
      const atBronze = await num(c, 'select wage_delta_of($1, $2)', [E, man])
      ok('the same man costs more at a higher tier', atElite > atBronze,
        `${atElite} vs ${atBronze}`)
    }

    /* ================================================================ I
       THE MANAGER LEAVES. */
    rule('I. A MANAGER DEPARTS')
    {
      await c.query('update managers set coins = 0 where id = $1', [mB])
      await unprotect(B)
      const m = await fixture(A, B, new Date())
      await kickOff(m)
      await whistle(m, 6, 0)
      const owed = await num(c, 'select wage_debt_of($1)', [B])
      ok('B owes something', owed > 0, String(owed))

      const stmts = await num(c,
        'select count(*) from match_finances where club_id = $1', [B])
      await c.query('delete from managers where id = $1', [mB])

      eq('the club was freed, as 021 has always done',
        await val(c, 'select claimed_by is null from clubs where id = $1', [B]), true)
      eq('the statements are still there, every one of them',
        await num(c, 'select count(*) from match_finances where club_id = $1', [B]), stmts)
      eq('the arrears were written off explicitly',
        await num(c, `select coalesce(sum(amount),0) from wage_ledger
                       where club_id = $1 and kind = 'written_off'`, [B]), owed)
      eq('with an audit record naming the regime',
        await num(c, `select count(*) from wage_credits
                       where source_kind = 'regime_change' and club_id = $1`, [B]), 1)
      eq('the club owes nothing now', await num(c, 'select wage_debt_of($1)', [B]), 0)

      /* a replacement inherits nothing, whether or not the trigger fired */
      const fresh = String(mgrs[4] ? mgrs[4].id : mgrs[0].id)
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, fresh])
      eq('and the next manager inherits none of it',
        await num(c, 'select wage_debt_of($1)', [B]), 0)
      eq('nor is he measured against his predecessor\'s payroll',
        await num(c, `select count(*) from match_finances
                       where club_id = $1 and payer_manager_id = $2`, [B, fresh]), 0)
    }

    /* ================================================================ J
       THE ROLLOVER. */
    rule('J. ARREARS SURVIVE THE ROLLOVER, AND PRIZES MEET THEM FIRST')
    {
      await c.query('update managers set coins = 0 where id = $1', [mE])
      await unprotect(E)
      const m = await fixture(A, E, new Date())
      await kickOff(m)
      await whistle(m, 7, 0)
      const owed = await num(c, 'select wage_debt_of($1)', [E])
      ok('E owes something going into the rollover', owed > 0, String(owed))

      /* the matches go, exactly as apply_rollover does at 004:145 */
      await c.query('delete from matches where season_id = $1', [ACTIVE])
      eq('the statements outlived their fixtures',
        await num(c, 'select count(*) from match_finances where club_id = $1', [E]) > 0, true)
      eq('and so did the debt', await num(c, 'select wage_debt_of($1)', [E]), owed)
      eq('a statement still reads in full with its fixture gone',
        await val(c, `select club_name is not null and opponent_name is not null
                        and league_name is not null and payer_name is not null
                        from match_finances where club_id = $1 limit 1`, [E]), true)

      /* the prize path, with the plan apply_ageing is actually given */
      const prize = Math.floor(owed / 2)
      await c.query(`select wage_settle_credit('season_prize'::text,
                       md5($1 || ':' || $2)::uuid, $3::uuid, $4::integer,
                       'Season prize money'::text, $2::uuid)`,
        [ACTIVE, mE, E, prize])
      eq('the prize went at the arrears first',
        await num(c, 'select wage_debt_of($1)', [E]), owed - prize)
      eq('and raised no spendable coins', await coins(mE), 0)
      eq('replaying the prize does nothing',
        await num(c, `select wage_settle_credit('season_prize'::text,
                        md5($1 || ':' || $2)::uuid, $3::uuid, $4::integer,
                        'again'::text, $2::uuid)`,
          [ACTIVE, mE, E, prize]), 0)
      eq('the debt is unchanged', await num(c, 'select wage_debt_of($1)', [E]), owed - prize)
    }

    /* ================================================================ K
       WHAT THE POP-UP READS. */
    rule('K. THE POP-UP\'S OWN QUERY')
    {
      const pending = await rows(c,
        `select id, mode, wage_bill, income, wages_paid, balance_after
           from match_finances
          where club_id = $1 and settled_at is not null and dismissed_at is null
          order by kicked_off_at`, [A])
      ok('there is something to show', pending.length > 0, String(pending.length))
      const batch = pending.map(r => String(r.id))
      await c.query(`update match_finances set dismissed_at = now()
                      where id = any($1::uuid[]) and dismissed_at is null`, [batch])
      eq('the presented batch was dismissed',
        await num(c, `select count(*) from match_finances
                       where club_id = $1 and dismissed_at is null
                         and settled_at is not null`, [A]), 0)

      /* a statement that settles while the dialog is open must NOT be
         swallowed by that dismissal */
      const m = await fixture(A, D, new Date())
      await kickOff(m)
      await whistle(m, 1, 1)
      await c.query(`update match_finances set dismissed_at = now()
                      where id = any($1::uuid[]) and dismissed_at is null`, [batch])
      eq('the one that arrived late is still waiting',
        await num(c, `select count(*) from match_finances
                       where club_id = $1 and dismissed_at is null
                         and settled_at is not null`, [A]), 1)

      await refused(c, 'a settled statement cannot be rewritten', 'is settled',
        `update match_finances set wages_paid = 0 where match_id = $1 and club_id = $2`,
        [m, A])
      await allowed(c, 'but it can be dismissed',
        `update match_finances set dismissed_at = now()
          where match_id = $1 and club_id = $2`, [m, A])
    }

    /* ================================================================ R
       THE SECOND REVIEW'S FINDINGS, EACH ONE PROVED BOTH WAYS.

       Where the old behaviour can be shown, it is: the three functions as
       they stood at commit 27749a1 are installed inside a savepoint from
       sim/wages-old-27749a1.sql, the wrong answer is demonstrated, and the
       savepoint is rolled back. A regression case that only shows the fixed
       code passing is a case nobody can tell was ever needed. */
    const OLD = readFileSync('sim/wages-old-27749a1.sql', 'utf8')
    /* and the head of the SECOND review, which carried two faults of its
       own that the first head did not: see sim/wages-old-c5aaf08.sql */
    const OLD2 = readFileSync('sim/wages-old-c5aaf08.sql', 'utf8')
    /** run `body` with the pre-fix functions installed, then put them back */
    const asOldCode = async (body: () => Promise<void>, which = OLD) => {
      await c.query('savepoint old')
      try {
        await c.query(which)
        await body()
      } finally {
        await c.query('rollback to savepoint old')
      }
    }

    rule('R1. A MISSING STATEMENT IS NEVER RECONSTRUCTED')
    {
      /* the squad changes between kickoff and the whistle, which is exactly
         what makes a reconstruction a fabrication */
      await c.query('update managers set coins = 500000 where id = $1', [mA])
      const m = await fixture(A, B, new Date())
      await kickOff(m)
      const atKickoff = Number((await stmt(m, A)).wage_bill)
      await c.query('delete from match_finances where match_id = $1 and club_id = $2',
        [m, A])

      /* a transfer out: the current squad is now a different squad */
      const man = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating desc limit 1`, [A]))
      await c.query(`update players set club_id = null, market_tier = 'Bronze'
                      where id = $1`, [man])
      const nowBill = await num(c, `select wage_bill_of($1, 'Bronze')`, [A])
      ok('the squad is not the squad that played', nowBill !== atKickoff,
        `${nowBill} vs ${atKickoff}`)

      await asOldCode(async () => {
        const before = await coins(mA)
        await c.query('select wage_settle_match($1)', [m])
        const s = await stmt(m, A)
        ok('AT 27749a1: it invented a statement from today\'s squad',
          s.id !== undefined && Number(s.wage_bill) === nowBill,
          `bill ${String(s.wage_bill)}`)
        ok('AT 27749a1: and charged real coins for a squad that never played',
          Number(s.wages_paid) > 0 && before - await coins(mA) > 0,
          `paid ${String(s.wages_paid)}`)
      })

      const before = await coins(mA)
      await whistle(m, 2, 0)
      eq('now: no statement is invented',
        await num(c, 'select count(*) from match_finances where match_id = $1 and club_id = $2',
          [m, A]), 0)
      eq('the income was paid in full', await coins(mA) - before, 3000)
      eq('and nothing was charged to this club',
        await num(c, `select coalesce(sum(wages_paid),0) from match_finances
                       where match_id = $1 and club_id = $2`, [m, A]), 0)
      eq('the fault is recorded as unresolved',
        await val(c, `select kind from wage_anomaly where match_id = $1
                        and club_id = $2`, [m, A]), 'statement_missing')
      ok('and the record says so in words',
        String(await val(c, `select detail from wage_anomaly
                               where match_id = $1 and club_id = $2`, [m, A]))
          .includes('unresolved'))
      eq('the club owes nothing it was never billed for',
        await num(c, 'select wage_debt_of($1)', [A]), 0)
      await c.query('update players set club_id = $2, market_tier = null where id = $1',
        [man, A])
    }

    rule('R1b. THE SAME, AFTER A LOAN RETURN AND AFTER A TAKEOVER')
    {
      /* a loan return: the borrowed man was on the books at kickoff */
      const lent = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null limit 1`, [E]))
      await c.query(`select set_config('tactix.loan_move', 'on', false)`)
      await c.query('update players set owner_club_id = $2, club_id = $3 where id = $1',
        [lent, E, D])
      await c.query(`select set_config('tactix.loan_move', 'off', false)`)
      await c.query('update managers set coins = 500000 where id = $1', [mD])

      const m = await fixture(D, E, new Date())
      await kickOff(m)
      const withLoan = Number((await stmt(m, D)).wage_bill)
      await c.query('delete from match_finances where match_id = $1 and club_id = $2',
        [m, D])
      await c.query(`select set_config('tactix.loan_move', 'on', false)`)
      await c.query('update players set club_id = $2, owner_club_id = null where id = $1',
        [lent, E])
      await c.query(`select set_config('tactix.loan_move', 'off', false)`)
      ok('the borrowed man has gone home since kickoff',
        await num(c, `select wage_bill_of($1, 'Bronze')`, [D]) < withLoan)

      const before = await coins(mD)
      await whistle(m, 1, 0)
      eq('no statement, no charge', await num(c,
        'select count(*) from match_finances where match_id = $1 and club_id = $2',
        [m, D]), 0)
      eq('income paid in full', await coins(mD) - before, 3000)
      eq('recorded as unresolved', await val(c,
        `select kind from wage_anomaly where match_id = $1 and club_id = $2`,
        [m, D]), 'statement_missing')

      /* a takeover: the manager who played is not the manager who is here */
      const m2 = await fixture(D, E, new Date())
      await kickOff(m2)
      await c.query('delete from match_finances where match_id = $1 and club_id = $2',
        [m2, D])
      const newMgr = String(mgrs[5] ? mgrs[5].id : mgrs[4].id)
      await c.query('update clubs set claimed_by = $2 where id = $1', [D, newMgr])
      await c.query('update managers set coins = 7777 where id = $1', [newMgr])
      await whistle(m2, 2, 1)
      eq('the new manager was charged nothing', await coins(newMgr), 7777 + 3000)
      eq('and nothing was invented in his name', await num(c,
        'select count(*) from match_finances where match_id = $1 and club_id = $2',
        [m2, D]), 0)
      await c.query('update clubs set claimed_by = $2 where id = $1', [D, mD])
    }

    rule('R2. THE BOUNDARY IS THE KICKOFF THAT HAPPENED')
    {
      const at = new Date(String(await val(c, 'select activated_at from wage_activation')))
      /* scheduled before activation, actually kicked off after it */
      const late = await fixture(A, B, new Date(at.getTime() - 3600_000))
      await c.query(`update matches set started_at = $2, status = 'live'
                      where id = $1`, [late, new Date(at.getTime() + 60_000).toISOString()])
      eq('a delayed kickoff that crossed activation is a charge',
        (await stmt(late, A)).mode, 'charge')

      /* scheduled after activation, actually kicked off before it */
      const early = await fixture(A, B, new Date(at.getTime() + 3600_000))
      await c.query(`update matches set started_at = $2, status = 'live'
                      where id = $1`, [early, new Date(at.getTime() - 60_000).toISOString()])
      eq('and one that kicked off early, before it, is a preview',
        (await stmt(early, A)).mode, 'preview')
      eq('kicked_off_at records the kickoff, not the fixture list',
        await val(c, `select kicked_off_at = (select started_at from matches
                        where id = $1) from match_finances
                       where match_id = $1 and club_id = $2`, [late, A]), true)

      await asOldCode(async () => {
        await c.query('delete from match_finances where match_id in ($1,$2)',
          [late, early])
        await c.query('select wage_fix_match($1)', [late])
        await c.query('select wage_fix_match($1)', [early])
        eq('AT 27749a1: the delayed kickoff was read as a preview',
          (await stmt(late, A)).mode, 'preview')
        eq('AT 27749a1: and the early one as a charge',
          (await stmt(early, A)).mode, 'charge')
      })

      await c.query(`update matches set status='completed', stats_applied=true
                      where id in ($1,$2)`, [late, early])
    }

    rule('R3. SETTLEMENT CHARGES THE MANAGER THE STATEMENT NAMES')
    {
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
      await c.query('update managers set coins = 400000 where id = $1', [mB])
      const m = await fixture(B, A, new Date())
      await kickOff(m)
      const bill = Number((await stmt(m, B)).wage_bill)
      ok('the statement names the manager who was there', bill > 0)

      /* the takeover, between kickoff and the whistle */
      const heir = String(mgrs[5] ? mgrs[5].id : mgrs[4].id)
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, heir])
      await c.query('update managers set coins = 12345 where id = $1', [heir])

      await asOldCode(async () => {
        await c.query(`update match_finances set settled_at = null
                        where match_id = $1`, [m])
        await c.query('select wage_settle_match($1)', [m])
        ok('AT 27749a1: the replacement was charged his predecessor\'s bill',
          await coins(heir) < 12345 + 3000,
          `coins ${await coins(heir)}, expected ${12345 + 3000} if uncharged`)
      })

      const before = await coins(heir)
      await whistle(m, 3, 0)
      const s = await stmt(m, B)
      eq('now: the replacement keeps his income and pays nothing',
        await coins(heir) - before, 3000)
      eq('the obligation is recorded in full', s.unpaid_added, bill)
      eq('and written off, with a reason', await num(c,
        `select coalesce(sum(amount),0) from wage_ledger
          where statement_id = $1 and kind = 'written_off'`, [s.id]), bill)
      eq('the change of hands is written down', await val(c,
        `select kind from wage_anomaly where match_id = $1 and club_id = $2`,
        [m, B]), 'regime_changed')
      eq('the club owes the new manager nothing',
        await num(c, 'select wage_debt_of($1)', [B]), 0)
      eq('there is no balance recorded, because there was no purse',
        s.balance_before, null)
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
    }

    rule('R4. TWO MATCHES IN ONE PASS READ AS A CHAIN')
    {
      /* exactly the review's example: 10,000 coins, two wins worth 3,000 */
      await c.query('update clubs set claimed_by = null where id = $1', [B])
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
      await c.query('update managers set coins = 10000 where id = $1', [mA])
      const m1 = await fixture(A, B, new Date(Date.now() - 7200_000))
      const m2 = await fixture(A, D, new Date(Date.now() - 3600_000))
      await kickOff(m1); await kickOff(m2)
      /* previews, so the only movement is income */
      await c.query(`update match_finances set mode = 'preview'
                      where match_id in ($1,$2)`, [m1, m2])
      await c.query(`update matches set home_score = 2, away_score = 0,
                       fatigue_applied = true,
                       full_time_at = now() - interval '1 minute'
                      where id in ($1,$2)`, [m1, m2])

      await asOldCode(async () => {
        await c.query('savepoint two')
        await c.query('select finish_matches()')
        const a = await stmt(m1, A), b = await stmt(m2, A)
        say(`   AT 27749a1: ${a.balance_before} -> ${a.balance_after}`
          + ` then ${b.balance_before} -> ${b.balance_after}`)
        ok('AT 27749a1: both statements opened at the same balance',
          String(a.balance_before) === String(b.balance_before),
          `${String(a.balance_before)} and ${String(b.balance_before)}`)
        eq('AT 27749a1: and the first showed a balance he never had',
          a.balance_before, 13000)
        await c.query('rollback to savepoint two')
      })

      const n = await num(c, 'select finish_matches()')
      eq('both settled in one pass', n, 2)
      const a = await stmt(m1, A), b = await stmt(m2, A)
      say(`   now: ${a.balance_before} -> ${a.balance_after}`
        + ` then ${b.balance_before} -> ${b.balance_after}`)
      eq('the first opens where he started', a.balance_before, 10000)
      eq('and closes at 13,000', a.balance_after, 13000)
      eq('the second opens where the first closed', b.balance_before, 13000)
      eq('and closes at 16,000', b.balance_after, 16000)
      eq('which is where the purse actually is', await coins(mA), 16000)
      eq('the chain reconciles to the batch movement',
        Number(b.balance_after) - Number(a.balance_before), 6000)
    }

    rule('R4b. THE SAME CHAIN WHEN THE WAGES ARE REAL')
    {
      await c.query('update managers set coins = 10000 where id = $1', [mA])
      const m1 = await fixture(A, B, new Date(Date.now() - 7200_000))
      const m2 = await fixture(A, D, new Date(Date.now() - 3600_000))
      await kickOff(m1); await kickOff(m2)
      const bill = Number((await stmt(m1, A)).wage_bill)
      await c.query(`update matches set home_score = 1, away_score = 0,
                       fatigue_applied = true,
                       full_time_at = now() - interval '1 minute'
                      where id in ($1,$2)`, [m1, m2])
      await c.query('select finish_matches()')
      const a = await stmt(m1, A), b = await stmt(m2, A)
      say(`   charged: ${a.balance_before} -> ${a.balance_after}`
        + ` then ${b.balance_before} -> ${b.balance_after} (bill ${bill} each)`)
      eq('the first opens at 10,000', a.balance_before, 10000)
      eq('and closes at 13,000 less the bill', a.balance_after, 13000 - bill)
      eq('the second opens exactly there', b.balance_before, a.balance_after)
      eq('and the purse agrees at the end', await coins(mA), Number(b.balance_after))
      eq('every link holds', Number(a.balance_after) + 3000 - Number(b.wages_paid),
        Number(b.balance_after))
    }

    rule('R5. THE APPROVED SPENDING RULE, RESTORED')
    {
      await c.query('update managers set coins = 0 where id = $1', [mD])
      await unprotect(D)
      const m = await fixture(E, D, new Date())
      await kickOff(m)
      await whistle(m, 5, 0)
      await unprotect(D)
      await c.query('update managers set coins = 900000 where id = $1', [mD])
      ok('D is in arrears and not protected',
        await num(c, 'select wage_debt_of($1)', [D]) > 0
        && !(await val(c, 'select wage_protected($1)', [D])))

      const sellable = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating desc limit 1`, [D]))
      await c.query(`update players set club_id = null, market_tier = 'Bronze'
                      where id = $1`, [sellable])

      await asOldCode(async () => {
        eq('AT 27749a1: the payroll could climb back after a reduction',
          await val(c, 'select wage_spend_block($1, 1, false) is null', [D]), true)
      })
      eq('now: any increase at all is refused',
        await val(c, 'select wage_spend_block($1, 1, false)', [D]),
        'WAGE_ARREARS_NO_PAYROLL')
      eq('and a reduction is still permitted',
        await val(c, 'select wage_spend_block($1, -1, false) is null', [D]), true)
      await c.query('update players set club_id = $2, market_tier = null where id = $1',
        [sellable, D])
    }

    rule('R6. THE ATOMIC ACADEMY REPLACEMENT, AT THE FLOOR')
    {
      /* a club at exactly eighteen own players: the case the permission
         exists for, and the one the two-step route cannot do at all */
      await c.query('update managers set coins = 900000 where id = $1', [mA])
      await unprotect(A)
      const spare = await rows(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating limit 40`, [A])
      const keep = await num(c, 'select playable($1)', [A])
      const drop = Math.max(0, keep - 18)
      for (let i = 0; i < drop && i < spare.length; i++)
        await c.query(`update players set club_id = null, market_tier = 'Bronze'
                        where id = $1`, [spare[i].id])
      eq('the club is at the floor', await num(c, 'select playable($1)', [A]), 18)

      const out = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating desc limit 1`, [A]))
      let prospect = String(await val(c,
        `select id from players where academy_club_id = $1
          order by overall_rating limit 1`, [A]) ?? '')
      if (!prospect || prospect === 'null' || prospect === 'undefined') {
        /* the bench academy may be empty; make one, which is what the game
           does three times a season anyway */
        prospect = String(await val(c,
          `insert into players (name, age, position, overall_rating,
                                potential_rating, academy_club_id, squad_role)
           values ('Test Prospect', 17, 'MF', 48, 70, $1, 'Reserve')
           returning id`, [A]))
      }
      await c.query(`update players set overall_rating = 45, age = 18
                      where id = $1`, [prospect])

      await refused(c, 'the two-step route cannot even start at the floor',
        'SQUAD_TOO_SMALL', 'select sell_player($1, $2, $3)',
        [mA, out, await num(c,
          'select sell_value(overall_rating, age) from players where id = $1', [out])])

      const billBefore = await num(c, `select wage_bill_of($1, 'Bronze')`, [A])
      await allowed(c, 'the atomic replacement goes through',
        'select academy_replace($1, $2, $3)', [mA, out, prospect])
      eq('the floor is intact', await num(c, 'select playable($1)', [A]), 18)
      ok('the bill came down',
        await num(c, `select wage_bill_of($1, 'Bronze')`, [A]) < billBefore)
      eq('the man who left is on the market',
        await val(c, 'select club_id is null from players where id = $1', [out]), true)
      eq('the prospect is in the squad',
        await val(c, `select club_id = $2 and academy_club_id is null
                        from players where id = $1`, [prospect, A]), true)
      eq('and the sale is in the market log',
        await num(c, `select count(*) from market_log
                       where player_id = $1 and action = 'sell'`, [out]), 1)
    }

    rule('R6b. AND IT REFUSES WHAT THE APPROVED RULE REFUSES')
    {
      await c.query('update managers set coins = 0 where id = $1', [mA])
      const m = await fixture(B, A, new Date())
      await kickOff(m)
      await whistle(m, 4, 0)
      eq('A is protected now', await val(c, 'select wage_protected($1)', [A]), true)

      const out = String(await val(c,
        `select id from players where club_id = $1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK'
            and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating limit 1`, [A]))
      const dear = String(await val(c,
        `insert into players (name, age, position, overall_rating,
                              potential_rating, academy_club_id, squad_role)
         values ('Dear Prospect', 18, 'MF', 85, 90, $1, 'Reserve')
         returning id`, [A]))
      await refused(c, 'a replacement that raises the bill is refused',
        'WAGE_PROTECTED_NO_PAYROLL',
        'select academy_replace($1, $2, $3)', [mA, out, dear])
      await refused(c, 'and a man in the eleven cannot be the one who leaves',
        'IN_XI', 'select academy_replace($1, $2, $3)',
        [mA, String(await val(c,
          `select id from players where club_id = $1
              and squad_role = 'Starting XI' limit 1`, [A])), dear])
      await c.query('delete from players where id = $1', [dear])
    }

    rule('R7. THE CAPITAL GATE, AT THE TWO PLACES CAPITAL IS SPENT')
    {
      eq('A is still protected', await val(c, 'select wage_protected($1)', [A]), true)
      await c.query('update managers set coins = 5000000 where id = $1', [mA])
      await refused(c, 'a protected club cannot build a stand',
        'WAGE_PROTECTED_NO_CAPITAL', 'select upgrade_stadium($1)', [mA])
      await refused(c, 'nor improve its training',
        'WAGE_PROTECTED_NO_CAPITAL', 'select upgrade_training($1)', [mA])

      /* AT 27749a1 the gate was not called from these two at all: the
         function existed and nothing invoked it. Taking 113's line back out
         of upgrade_training is exactly what that state was, and it is the
         same removal 113_WITHDRAW performs. */
      await c.query('savepoint nogate')
      await c.query(`do $$
        declare v text;
        begin
          select replace(replace(pg_get_functiondef(p.oid), chr(13), ''),
                   '  /* 113-13 */ perform public.wage_gate(v_club.id, 0, true);'
                   || chr(10), '') into v
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'upgrade_training';
          execute v;
        end $$`)
      await allowed(c, 'AT 27749a1, with no gate called: it went through while protected',
        'select upgrade_training($1)', [mA])
      await c.query('rollback to savepoint nogate')

      await unprotect(A)
      ok('in arrears but not protected, capital is open again',
        await num(c, 'select wage_debt_of($1)', [A]) >= 0)
      await allowed(c, 'training can be improved',
        'select upgrade_training($1)', [mA])
    }

    rule('R8. AN AMBIGUOUS SEASON PRIZE IS REFUSED, NOT PAID')
    {
      const orphan = String(mgrs[5] ? mgrs[5].id : mgrs[4].id)
      await c.query('update clubs set claimed_by = null where claimed_by = $1',
        [orphan])
      eq('the manager holds no club', await num(c,
        'select count(*) from clubs where claimed_by = $1', [orphan]), 0)

      const plan = (mgr: string) => JSON.stringify({
        season_id: ACTIVE,
        prizes: [{ manager_id: mgr, amount: 50000 }],
      })
      await c.query('savepoint prize')
      await refused(c, 'the rollover refuses rather than guessing',
        'WAGE_PRIZE_AMBIGUOUS', 'select apply_ageing($1::jsonb)', [plan(orphan)])
      await c.query('rollback to savepoint prize')

      /* and the unambiguous case still goes at the arrears first */
      await c.query('update managers set coins = 0 where id = $1', [mD])
      const owed = await num(c, 'select wage_debt_of($1)', [D])
      ok('D owes something', owed > 0, String(owed))
      await c.query('savepoint prize2')
      await c.query('select apply_ageing($1::jsonb)', [plan(mD)])
      eq('the prize met the arrears first',
        await num(c, 'select wage_debt_of($1)', [D]), 0)
      eq('and only the balance reached the purse',
        await coins(mD), 50000 - owed)
      await c.query('rollback to savepoint prize2')
    }

    rule('R9. A TAKEOVER DURING A PREVIEW CREATES NOTHING AT ALL')
    {
      /**
       * THE COMBINED CASE. The payer-change branch used to run before the
       * preview branch and applied to both, so a club that changed hands
       * during the display-only season recorded a bill that was never owed
       * and then forgave it. Fictional debt and fictional forgiveness, in
       * the one season whose whole promise is that neither exists.
       */
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
      await c.query('update managers set coins = 50000 where id = $1', [mB])
      const ledgerBefore = await num(c,
        `select coalesce(sum(amount),0) from wage_ledger where club_id = $1`, [B])

      const m = await fixture(B, A, new Date())
      await kickOff(m)
      /* a preview, as the display-only season produces */
      await c.query(`update match_finances set mode = 'preview'
                      where match_id = $1 and club_id = $2`, [m, B])
      const bill = Number((await stmt(m, B)).wage_bill)
      ok('there is a bill to be fictional about', bill > 0, String(bill))

      const heir = String(mgrs[5] ? mgrs[5].id : mgrs[4].id)
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, heir])
      await c.query('update managers set coins = 20000 where id = $1', [heir])

      await asOldCode(async () => {
        await c.query('select wage_settle_match($1)', [m])
        const s = await stmt(m, B)
        eq('AT c5aaf08: a preview recorded an obligation that never existed',
          s.unpaid_added, bill)
        ok('AT c5aaf08: and forgave it with a ledger row',
          await num(c, `select coalesce(sum(amount),0) from wage_ledger
                         where statement_id = $1 and kind = 'written_off'`,
            [s.id]) === bill)
      }, OLD2)

      const before = await coins(heir)
      await whistle(m, 2, 0)
      const s = await stmt(m, B)
      say(`   bill ${s.wage_bill}  paid ${s.wages_paid}`
        + `  unpaid ${s.unpaid_added}  debt ${s.debt_after}`)

      eq('NO WAGE WAS DEDUCTED', s.wages_paid, 0)
      eq('NOTHING WAS RECORDED AS UNPAID', s.unpaid_added, 0)
      eq('NOTHING WAS WRITTEN OFF', await num(c,
        `select coalesce(sum(amount),0) from wage_ledger
          where statement_id = $1 and kind = 'written_off'`, [s.id]), 0)
      eq('no ledger row was added for this club at all', await num(c,
        `select coalesce(sum(amount),0) from wage_ledger where club_id = $1`,
        [B]), ledgerBefore)
      eq('and no regime claim was raised for it', await num(c,
        `select count(*) from wage_credits where source_kind = 'regime_change'
           and source_id = md5($1 || ':regime')::uuid`, [String(s.id)]), 0)
      eq('the club owes nothing', await num(c, 'select wage_debt_of($1)', [B]), 0)

      eq('the manager change is still written down', await val(c,
        `select kind from wage_anomaly where match_id = $1 and club_id = $2`,
        [m, B]), 'regime_changed')
      ok('and the record says the bill was never owed',
        String(await val(c, `select detail from wage_anomaly
                               where match_id = $1 and club_id = $2`, [m, B]))
          .includes('never owed'))
      eq('the legitimate income reached the manager who holds the club',
        await coins(heir) - before, 3000)
      eq('the statement is settled, not dangling',
        await val(c, 'select settled_at is not null from match_finances where id = $1',
          [s.id]), true)

      /* and the retry */
      const after = await coins(heir)
      eq('settling it again does nothing',
        await num(c, 'select wage_settle_match($1)', [m]), 0)
      eq('no second income', await coins(heir), after)
      eq('no second write-off', await num(c,
        `select coalesce(sum(amount),0) from wage_ledger where club_id = $1`,
        [B]), ledgerBefore)
      eq('still exactly one anomaly for it', await num(c,
        'select count(*) from wage_anomaly where match_id = $1 and club_id = $2',
        [m, B]), 1)
    }

    rule('R9b. AND A DEPARTURE WITH NO REPLACEMENT AT ALL')
    {
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
      await c.query('update managers set coins = 50000 where id = $1', [mB])
      const m = await fixture(B, A, new Date())
      await kickOff(m)
      await c.query(`update match_finances set mode = 'preview'
                      where match_id = $1 and club_id = $2`, [m, B])
      const bill = Number((await stmt(m, B)).wage_bill)

      /* the manager leaves and nobody takes over */
      await c.query('update clubs set claimed_by = null where id = $1', [B])
      const before = await coins(mB)
      await whistle(m, 3, 0)
      const s = await stmt(m, B)

      eq('nothing deducted', s.wages_paid, 0)
      eq('nothing unpaid', s.unpaid_added, 0)
      eq('nothing written off', await num(c,
        `select coalesce(sum(amount),0) from wage_ledger where statement_id = $1`,
        [s.id]), 0)
      eq('the departed manager was not paid the income either',
        await coins(mB), before)
      eq('because there is nobody holding the club', await val(c,
        'select claimed_by is null from clubs where id = $1', [B]), true)
      eq('it is settled with no balances, because there was no purse',
        s.balance_before, null)
      eq('and the departure is on the record', await val(c,
        `select kind from wage_anomaly where match_id = $1 and club_id = $2`,
        [m, B]), 'regime_changed')
      ok('the bill is still legible on the statement', Number(s.wage_bill) === bill)
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
    }

    rule('R9c. A CHARGE IN THE SAME SITUATION STILL RECORDS AND FORGIVES')
    {
      /* the contrast, so R9 is not passing because the branch never fires */
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
      await c.query('update managers set coins = 50000 where id = $1', [mB])
      const m = await fixture(B, A, new Date())
      await kickOff(m)
      eq('this one is a charge', (await stmt(m, B)).mode, 'charge')
      const bill = Number((await stmt(m, B)).wage_bill)
      const heir = String(mgrs[5] ? mgrs[5].id : mgrs[4].id)
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, heir])
      await whistle(m, 1, 0)
      const s = await stmt(m, B)
      eq('the obligation is recorded in full', s.unpaid_added, bill)
      eq('and written off against the manager who incurred it', await num(c,
        `select coalesce(sum(amount),0) from wage_ledger
          where statement_id = $1 and kind = 'written_off'`, [s.id]), bill)
      eq('nobody was charged', s.wages_paid, 0)
      await c.query('update clubs set claimed_by = $2 where id = $1', [B, mB])
    }

    rule('R9d. A SECOND PASS OVER A MISSING STATEMENT PAYS NO SECOND INCOME')
    {
      await c.query('update managers set coins = 10000 where id = $1', [mA])
      const m = await fixture(A, D, new Date())
      await kickOff(m)
      await c.query('delete from match_finances where match_id = $1 and club_id = $2',
        [m, A])
      const before = await coins(mA)
      await whistle(m, 2, 0)
      const once = await coins(mA)
      eq('the income was paid once', once - before, 3000)

      await asOldCode(async () => {
        /* at 27749a1 the missing-statement branch had no claim of its own,
           because settled_at cannot mark a row that does not exist */
        await c.query('delete from match_finances where match_id = $1 and club_id = $2',
          [m, A])
        const b2 = await coins(mA)
        await c.query('select wage_settle_match($1)', [m])
        ok('AT c5aaf08: a second pass moved the purse again',
          await coins(mA) !== b2,
          `coins ${await coins(mA)}, was ${b2}`)
      }, OLD2)

      eq('now: a second pass does nothing',
        await num(c, 'select wage_settle_match($1)', [m]), 0)
      eq('and the purse is where it was', await coins(mA), once)
      eq('with one anomaly, not two', await num(c,
        'select count(*) from wage_anomaly where match_id = $1 and club_id = $2',
        [m, A]), 1)
    }

    /* ================================================================ R10
       THE PRIZE PATH, AGAINST PRODUCTION'S OWN BODY */
    rule('R10. SEASON PRIZES, COMPARED WITH THE CAPTURED BODY ITSELF')
    {
      /**
       * THE FAULT. The attribution test ran BEFORE wage_settle_credit was
       * called, so the credit function's own display-only branch -- the one
       * that puts the plain purse credit back and changes nothing -- could
       * never be reached on the prize path. The refusal fired whether or not
       * wages were on, which means INSTALLING 113 would have changed how
       * prizes are paid, during the one season whose whole promise is that
       * nothing financial changes.
       *
       * Ola's case: 073 freezes a rollover plan with the prizes in it, the
       * recipient leaves before apply_ageing runs, and the plan is resumed.
       * Production's body does not care -- its UPDATE matches no row -- and
       * the rollover finishes. The spliced one aborted the whole rollover.
       *
       * SO THIS IS A DIFFERENTIAL TEST, not an argument. Production's own
       * apply_ageing, captured on 23 November and reinstalled here byte for
       * byte (md5 28888dfd... over LF-normalised text, which is the
       * fingerprint 113_RELEASE_DAY checks on the day), runs the same frozen
       * plan in the same world as the spliced one. What is compared is what
       * a rollover actually produces: whether the transaction completes, the
       * 'paid' count it reports, and WHOSE purse moves and by how much --
       * every manager's, not just the recipient's.
       *
       * It goes through apply_ageing itself, with a frozen plan, because the
       * fault was in the ORDER of two steps inside it. Calling
       * wage_settle_credit directly would have proved nothing: that is the
       * function the old code never got to.
       */
      const CAPTURED = readFileSync('sim/apply-ageing-captured-28888dfd.sql', 'utf8')

      /* THE PRE-FIX SPLICE, from the live body with one token changed. The
         fault was that the attribution test did not look at the activation
         row, so forcing v_charge true reproduces it exactly and nothing
         else. */
      const BROKEN = `do $$ declare v text; begin
        select replace(replace(pg_get_functiondef(p.oid), chr(13), ''),
                 'v_charge := exists (select 1 from public.wage_activation);',
                 'v_charge := true;') into v
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'apply_ageing';
        execute v;
      end $$`

      type Out = { ok: boolean; paid: number; moved: string; err: string }

      const purses = async () => {
        const m: Record<string, number> = {}
        for (const r of await rows(c,
          'select id, coalesce(coins, 0) as coins from managers'))
          m[String(r.id)] = Number(r.coins)
        return m
      }
      const moved = (a: Record<string, number>, b: Record<string, number>) =>
        Object.keys({ ...a, ...b })
          .filter(k => a[k] !== b[k])
          .sort()
          .map(k => `${k.slice(0, 8)} ${a[k] ?? 'none'}->${b[k] ?? 'none'}`)
          .join(' | ') || '(nobody)'

      const PLAN = (mgr: string, amount: number) => JSON.stringify({
        season_id: ACTIVE, prizes: [{ manager_id: mgr, amount }],
      })

      /** apply_ageing over a frozen plan, ALWAYS rolled back -- it ages every
          player on the bench, which later sections must not inherit */
      const run = async (mgr: string, amount: number,
                         prep?: () => Promise<void>): Promise<Out> => {
        await c.query('savepoint run')
        let out: Out
        try {
          if (prep) await prep()
          const before = await purses()
          const paid = Number((await one(c,
            `select (apply_ageing($1::jsonb)->>'paid')::int as paid`,
            [PLAN(mgr, amount)])).paid)
          out = { ok: true, paid, moved: moved(before, await purses()), err: '' }
        } catch (e) {
          out = { ok: false, paid: -1, moved: '(aborted)',
                  err: (e as Error).message.split('\n')[0] }
        }
        await c.query('rollback to savepoint run')
        return out
      }
      /** the same, with a named body installed over apply_ageing first */
      const runAs = async (body: string, mgr: string, amount: number,
                           prep?: () => Promise<void>): Promise<Out> => {
        await c.query('savepoint sp_body')
        await c.query(body)
        const out = await run(mgr, amount, prep)
        await c.query('rollback to savepoint sp_body')
        return out
      }

      await c.query('savepoint r10')
      /* a known world: the four staged clubs with their own managers, and
         every purse at the same figure so the comparison is readable */
      for (const [club, mgr] of [[A, mA], [B, mB], [D, mD], [E, mE]])
        await c.query('update clubs set claimed_by = $2 where id = $1',
          [club, mgr])
      await c.query('update managers set coins = 400000')

      const AMOUNT = 50000
      const states: [string, string, (() => Promise<void>) | undefined, boolean][] = [
        ['an ordinary recipient', mA, undefined, false],
        ['a recipient deleted before payment', mE,
          async () => { await c.query('delete from managers where id = $1', [mE]) },
          true],
        ['a recipient who holds no club', mE,
          async () => {
            await c.query('update clubs set claimed_by = null where claimed_by = $1',
              [mE])
          }, true],
        ['a recipient who holds two clubs', mA,
          async () => {
            await c.query('update clubs set claimed_by = $1 where id = $2', [mA, E])
          }, true],
      ]

      say('   --- display only: no activation row ---')
      await c.query('delete from wage_activation')
      eq('wages are off for this half', await num(c,
        'select count(*) from wage_activation'), 0)

      for (const [what, mgr, prep, ambiguous] of states) {
        const base = await runAs(CAPTURED, mgr, AMOUNT, prep)
        const live = await run(mgr, AMOUNT, prep)
        say(`   ${what}`)
        say(`      captured: ${base.ok ? 'completed' : 'ABORTED ' + base.err}`
          + `  paid ${base.paid}  purses ${base.moved}`)
        say(`      113:      ${live.ok ? 'completed' : 'ABORTED ' + live.err}`
          + `  paid ${live.paid}  purses ${live.moved}`)
        ok(`${what}: the transaction completes exactly as the capture does`,
          base.ok === live.ok, `capture ${base.ok}, 113 ${live.ok}`)
        eq(`${what}: the same 'paid' count`, live.paid, base.paid)
        eq(`${what}: and the same purses move, by the same amounts`,
          live.moved, base.moved)
        if (ambiguous) {
          const broke = await runAs(BROKEN, mgr, AMOUNT, prep)
          ok(`${what}: BEFORE THE FIX, the rollover aborted instead`,
            !broke.ok && broke.err.includes('WAGE_PRIZE_AMBIGUOUS'),
            broke.ok ? 'it completed' : broke.err)
        }
      }

      /* RETRY, which is the season's own guard and not the prize code's */
      {
        await c.query('savepoint again')
        const first = await one(c,
          `select (apply_ageing($1::jsonb)->>'paid')::int as paid`,
          [PLAN(mA, AMOUNT)])
        eq('the first run paid the one recipient', first.paid, 1)
        await refused(c, 'and a second run of the same season refuses outright',
          'ALREADY_AGED', 'select apply_ageing($1::jsonb)', [PLAN(mA, AMOUNT)])
        await c.query('rollback to savepoint again')

        /* with aged_at borrowed back, so the prize block really is re-entered */
        const twice = async (): Promise<[Out, Out]> => {
          const r: Out[] = []
          await c.query('savepoint twice')
          for (const i of [0, 1]) {
            if (i === 1) await c.query(
              'update seasons set aged_at = null where id = $1', [ACTIVE])
            const before = await purses()
            try {
              const paid = Number((await one(c,
                `select (apply_ageing($1::jsonb)->>'paid')::int as paid`,
                [PLAN(mA, AMOUNT)])).paid)
              r.push({ ok: true, paid, moved: moved(before, await purses()), err: '' })
            } catch (e) {
              r.push({ ok: false, paid: -1, moved: '(aborted)',
                       err: (e as Error).message.split('\n')[0] })
              break
            }
          }
          await c.query('rollback to savepoint twice')
          return [r[0], r[1]] as [Out, Out]
        }
        await c.query('savepoint sp_cap')
        await c.query(CAPTURED)
        const [, baseSecond] = await twice()
        await c.query('rollback to savepoint sp_cap')
        const [, liveSecond] = await twice()
        say(`      captured, replayed: ${baseSecond.moved}`)
        say(`      113, replayed:      ${liveSecond.moved}`)
        ok('a replayed prize double-pays exactly as the captured body does',
          baseSecond.moved === liveSecond.moved && baseSecond.moved !== '(nobody)',
          `capture ${baseSecond.moved}, 113 ${liveSecond.moved}`)
      }

      say('   --- and with the wages on ---')
      await c.query('rollback to savepoint r10')
      await c.query('savepoint r10b')
      for (const [club, mgr] of [[A, mA], [B, mB], [D, mD], [E, mE]])
        await c.query('update clubs set claimed_by = $2 where id = $1',
          [club, mgr])
      await c.query('update managers set coins = 400000')
      ok('wages are on for this half',
        await num(c, 'select count(*) from wage_activation') === 1)

      for (const [what, mgr, prep, ambiguous] of states) {
        const live = await run(mgr, AMOUNT, prep)
        if (!ambiguous) {
          ok(`${what}: with wages on it completes`, live.ok, live.err)
          eq(`${what}: and the prize is paid once`, live.paid, 1)
          ok(`${what}: and only the recipient's purse moves`,
            live.moved === '(nobody)' || live.moved.startsWith(mgr.slice(0, 8)),
            live.moved)
        } else {
          ok(`${what}: with wages on the rollover refuses, as rule 8 says`,
            !live.ok && live.err.includes('WAGE_PRIZE_AMBIGUOUS'),
            live.ok ? 'it completed: ' + live.moved : live.err)
          eq(`${what}: and not one coin moved`, live.moved, '(aborted)')
        }
      }

      /* and with wages on, a replay pays nothing a second time: the claim in
         wage_credits is the guard the captured body never had */
      {
        await c.query('savepoint twice2')
        await c.query(`select (apply_ageing($1::jsonb)->>'paid')::int`,
          [PLAN(mA, AMOUNT)])
        await c.query('update seasons set aged_at = null where id = $1', [ACTIVE])
        const before = await purses()
        await c.query(`select (apply_ageing($1::jsonb)->>'paid')::int`,
          [PLAN(mA, AMOUNT)])
        eq('with wages on, a replayed prize pays nothing a second time',
          moved(before, await purses()), '(nobody)')
        eq('and this prize has exactly one claim against it', await num(c,
          `select count(*) from wage_credits where source_kind = 'season_prize'
             and source_id = md5($1 || ':' || $2)::uuid`, [ACTIVE, mA]), 1)
        await c.query('rollback to savepoint twice2')
      }
      await c.query('rollback to savepoint r10b')
      ok('and apply_ageing is the spliced body again, not the capture',
        await num(c, `select count(*) from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'apply_ageing'
           and p.prosrc like '%/* 113-11 */%'`) === 1)
      ok('and the season was never left aged', await num(c,
        'select count(*) from seasons where id = $1 and aged_at is null',
        [ACTIVE]) === 1)
    }

    rule('M. EVERY STATEMENT BALANCES')
    {
      eq('paid + relieved + unpaid = the bill, on every charge',
        await num(c, `select count(*) from match_finances
                       where mode = 'charge' and settled_at is not null
                         and wages_paid + relief_applied + unpaid_added <> wage_bill`), 0)
      eq('a preview never charges, relieves or owes',
        await num(c, `select count(*) from match_finances
                       where mode = 'preview'
                         and (coalesce(wages_paid,0) <> 0
                              or coalesce(relief_applied,0) <> 0
                              or coalesce(unpaid_added,0) <> 0)`), 0)
      eq('no statement is settled twice',
        await num(c, `select count(*) from (select match_id, club_id
                        from match_finances group by match_id, club_id
                        having count(*) > 1) x`), 0)
      eq('no ledger row exceeds its statement',
        await num(c, `select count(*) from (select f.id, f.unpaid_added,
                        coalesce(sum(l.amount),0) moved
                        from match_finances f left join wage_ledger l
                          on l.statement_id = f.id group by f.id, f.unpaid_added) x
                       where moved > unpaid_added`), 0)
      eq('every claim balances', await num(c,
        `select count(*) from wage_credits where to_debt + to_purse <> gross`), 0)
    }
  } finally {
    await c.query('rollback')
    say()
    say('   (every staged row rolled back)')
  }


  /* ================================================================== N
     TWO SESSIONS AT ONCE.

     This cannot live inside the rolled-back transaction: two sessions
     contending for a lock have to be able to see each other's COMMITTED
     rows. So it commits its own staging and removes it in a `finally`, by
     id, so a failure in the middle still restores.

     WHAT IT IS PROVING. The claim's primary key stops a credit being
     processed twice. It does NOT stop two DIFFERENT credits both deciding
     to repay the same arrears, because their keys differ and both inserts
     are permitted -- that is what the club row lock is for, and a lock is
     the one thing a single-session test cannot exercise. */
  rule('N. TWO SESSIONS, ONE CLUB')
  {
    const c2 = new Client({ connectionString: conn })
    await c2.connect()
    const made: { club: string; mgr: string; coins: number; claimed: string | null;
                  stmt: string; activated: boolean } = {
      club: '', mgr: '', coins: 0, claimed: null, stmt: '', activated: false }
    try {
      const club = String(await val(c, `select id from clubs order by id limit 1`))
      const mgr = String(await val(c, 'select id from managers order by id limit 1'))
      made.club = club; made.mgr = mgr
      made.claimed = (await val(c, 'select claimed_by from clubs where id = $1', [club])) as string | null
      made.coins = await num(c, 'select coalesce(coins,0) from managers where id = $1', [mgr])
      made.activated = await num(c, 'select count(*) from wage_activation') > 0

      if (!made.activated)
        await c.query(`insert into wage_activation (one, activated_at, base_rate,
                         formula_tag, clubs_granted, coins_granted, note)
                       values (true, now(), wage_base(), 'concurrency test', 0, 0,
                               'sim/wages.ts section N')`)
      await c.query('update clubs set claimed_by = $2 where id = $1', [club, mgr])
      await c.query('update managers set coins = 0 where id = $1', [mgr])

      /* a settled charge statement with 10,000 still owing, by hand, so the
         debt under test is a known number */
      made.stmt = String(await val(c,
        `insert into match_finances (match_id, club_id, club_name,
            opponent_club_id, opponent_name, league_id, league_name, home,
            kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
            wage_bill, own_bill, settled_at, result, balance_before, income,
            wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
            balance_after)
         select gen_random_uuid(), $1, c.name, null, '(test)',
                gen_random_uuid(), '(test league)', true, now(), 'charge',
                $2, '(test)', 20, 10000, 10000, now(), 'loss', 0, 0,
                0, 0, 0, 10000, 10000, 0
           from clubs c where c.id = $1
         returning id`, [club, mgr]))
      eq('the club owes 10,000', await num(c, 'select wage_debt_of($1)', [club]), 10000)

      /* ---- N1: two DIFFERENT credits, at the same instant */
      const k1 = String(await val(c, 'select gen_random_uuid()'))
      const k2 = String(await val(c, 'select gen_random_uuid()'))
      await c.query('begin')
      await c2.query('begin')
      await c.query(`select wage_settle_credit('admin'::text, $1::uuid, $2::uuid,
                       8000::integer, 'first'::text, $3::uuid)`, [k1, club, mgr])
      /* c holds the club row; c2 must wait for it */
      const second = c2.query(`select wage_settle_credit('admin'::text, $1::uuid,
                       $2::uuid, 8000::integer, 'second'::text, $3::uuid)`,
        [k2, club, mgr])
      let settled = false
      second.then(() => { settled = true }, () => { settled = true })
      await new Promise(r => setTimeout(r, 700))
      ok('the second session is waiting on the club row', !settled)
      await c.query('commit')
      await second
      await c2.query('commit')

      const toDebt = await num(c, `select coalesce(sum(to_debt),0) from wage_credits
                                    where source_id = any($1::uuid[])`, [[k1, k2]])
      const toPurse = await num(c, `select coalesce(sum(to_purse),0) from wage_credits
                                     where source_id = any($1::uuid[])`, [[k1, k2]])
      say(`   16,000 arrived in two credits: ${toDebt} met the debt, ${toPurse} reached the purse`)
      eq('the debt was met once, not twice', toDebt, 10000)
      eq('and the rest reached the purse', toPurse, 6000)
      eq('the purse agrees',
        await num(c, 'select coalesce(coins,0) from managers where id = $1', [mgr]), 6000)
      eq('the club owes nothing now', await num(c, 'select wage_debt_of($1)', [club]), 0)
      eq('the ledger moved exactly the debt',
        await num(c, `select coalesce(sum(amount),0) from wage_ledger
                       where statement_id = $1`, [made.stmt]), 10000)
      eq('no ledger row exceeded the statement',
        await num(c, `select count(*) from wage_ledger
                       where statement_id = $1 and amount > 10000`, [made.stmt]), 0)

      /* ---- N2: the SAME credit from both sessions */
      /* a settled statement cannot be re-opened -- the trigger refuses it --
         so the next case gets a statement of its own */
      const st2 = String(await val(c,
        `insert into match_finances (match_id, club_id, club_name,
            opponent_club_id, opponent_name, league_id, league_name, home,
            kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
            wage_bill, own_bill, settled_at, result, balance_before, income,
            wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
            balance_after)
         select gen_random_uuid(), $1, c.name, null, '(test)',
                gen_random_uuid(), '(test league)', true, now(), 'charge',
                $2, '(test)', 20, 5000, 5000, now(), 'loss', 0, 0,
                0, 0, 0, 5000, 5000, 0
           from clubs c where c.id = $1
         returning id`, [club, mgr]))
      await c.query('update managers set coins = 0 where id = $1', [mgr])
      const k3 = String(await val(c, 'select gen_random_uuid()'))
      const a = c.query(`select wage_settle_credit('admin'::text, $1::uuid, $2::uuid,
                           7000::integer, 'same key A'::text, $3::uuid) as n`,
        [k3, club, mgr])
      const b = c2.query(`select wage_settle_credit('admin'::text, $1::uuid, $2::uuid,
                           7000::integer, 'same key B'::text, $3::uuid) as n`,
        [k3, club, mgr])
      const [ra, rb] = await Promise.all([a, b])
      const got = [Number((ra.rows[0] as Row).n), Number((rb.rows[0] as Row).n)]
      say(`   the same key twice returned ${got.join(' and ')}`)
      eq('exactly one claim row exists',
        await num(c, 'select count(*) from wage_credits where source_id = $1', [k3]), 1)
      eq('the credit was applied once', await num(c,
        'select coalesce(sum(amount),0) from wage_ledger where source_id = $1', [k3]), 5000)
      eq('and the purse was credited once',
        await num(c, 'select coalesce(coins,0) from managers where id = $1', [mgr]), 2000)
      eq('the second call reported that it did nothing', Math.min(...got), 0)

      /* ---- N3: two sessions settling the same match */
      const other = String(await val(c,
        'select id from clubs where id <> $1 and claimed_by is null order by id limit 1',
        [club]))
      const m = String(await val(c,
        `insert into matches (season_id, league_id, home_club_id, away_club_id,
                              round, match_date, status, home_score, away_score,
                              stats_applied, fatigue_applied, full_time_at)
         values ($1, (select league_id from matches where league_id is not null
                       limit 1), $2, $3, 999, now(), 'completed', 0, 1,
                 true, true, now()) returning id`, [ACTIVE, club, other]))
      await c.query('select wage_fix_match($1, now())', [m])
      const nStmt = await num(c,
        'select count(*) from match_finances where match_id = $1', [m])
      ok('the fixture has a charge statement', nStmt > 0, String(nStmt))
      await c.query('update managers set coins = 500000 where id = $1', [mgr])
      const before = await num(c, 'select coalesce(coins,0) from managers where id = $1', [mgr])
      const s1 = c.query('select wage_settle_match($1) as n', [m])
      const s2 = c2.query('select wage_settle_match($1) as n', [m])
      await Promise.all([s1, s2])
      const charged = await num(c,
        `select coalesce(sum(wages_paid),0) from match_finances where match_id = $1`, [m])
      const after = await num(c, 'select coalesce(coins,0) from managers where id = $1', [mgr])
      say(`   charged ${charged}; the purse fell by ${before - after}`)
      eq('the wage was taken exactly once', before - after, charged)
      eq('and the statement settled once',
        await num(c, `select count(*) from match_finances
                       where match_id = $1 and settled_at is not null`, [m]), nStmt)

      await c.query('delete from matches where id = $1', [m])
      await c.query(`delete from wage_ledger where statement_id in
                       (select id from match_finances where match_id = $1)`, [m])
      await c.query('delete from match_finances where match_id = $1', [m])
    } finally {
      /* by id, every one of them */
      try { await c.query('rollback') } catch { /* nothing open */ }
      try { await c2.query('rollback') } catch { /* nothing open */ }
      await c.query(`delete from wage_ledger where club_id = $1`, [made.club])
      await c.query(`delete from wage_credits where club_id = $1`, [made.club])
      await c.query(`delete from match_finances where club_id = $1`, [made.club])
      await c.query(`delete from wage_protection where club_id = $1`, [made.club])
      await c.query('update managers set coins = $2 where id = $1', [made.mgr, made.coins])
      await c.query('update clubs set claimed_by = $2 where id = $1',
        [made.club, made.claimed])
      if (!made.activated) await c.query('delete from wage_activation')
      await c2.end()
      say('   (section N\'s staging removed by id)')
      const left = await num(c, `select count(*) from match_finances
                                  where club_id = $1`, [made.club])
      eq('nothing of it is left behind', left, 0)
    }
  }
  say()
  say(`${pass} passed, ${fail} failed`)
  await c.end()
  if (fail) process.exit(1)
}

main().catch(e => { console.error(e); process.exit(1) })
