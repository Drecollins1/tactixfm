/**
 * Tactix FM — the youth academy (103), on the bench
 *
 *   npx --yes tsx sim/academy.ts
 *   npx --yes tsx sim/academy.ts restore
 *
 * WHAT THIS PROVES, and the shape it proves it in.
 *
 * Most of these cases run inside a transaction that is ALWAYS rolled back, so
 * the bench is left exactly as it was found and nothing has to be restored by
 * hand. That is not a substitute for knowing where the connection goes --
 * sim/benchOnly.ts answers that first, on the open connection, before a byte
 * is written -- it is a way of testing the rollover without ageing the whole
 * bench, which one GET to /api/rollover would otherwise do.
 *
 * TWO THINGS CANNOT BE DONE IN A ROLLED-BACK TRANSACTION and are done for
 * real, with their originals recorded and put back in a `finally`:
 *
 *   - installing 103 itself, since every case needs the functions;
 *   - the concurrency case, which needs two connections that can see each
 *     other's committed work.
 *
 * THE CASES
 *
 *   1  isolation      a prospect is in no squad count, on no market, in no
 *                     sell list, and cannot be bid for or offered for
 *   2  AI shopping    ai_offers_round's own select, run as written, cannot
 *                     return a prospect or a held graduate
 *   3  focus          a prospect may take a focus place, and FOCUS_FULL is
 *                     counted across the senior squad and the academy together
 *   4  promotion      he arrives as a Reserve, worth nothing, out of the
 *                     academy, with his origin kept
 *   5  the cap        promotion at 28 is refused
 *   6  concurrency    two promotions arriving together at 27 give 28, not 29
 *   7  ownership      another manager cannot promote or release him
 *   8  release        the manager's own hand, and nothing else, removes him
 *   9  intake         the plan's intake arrives; a second apply_ageing raises
 *                     ALREADY_AGED, so a retry cannot double it
 *  10  age-out        a boy aged 21 leaves; a boy aged 20 stays and is warned
 *  11  resale         no_fee is NOT lifted by the rollover that closes the
 *                     season he was promoted in, IS lifted by the next one if
 *                     he has played, is NOT lifted if he has not, and a free
 *                     veteran is never touched
 *  12  appearances    senior_apps_total survives the reset that zeroes apps
 *  13  unchanged      a senior's focus, a sale and an offer behave as before
 *  14  cleanup        deleting a club takes its prospects and leaves its
 *                     graduates alone
 *  15  onboarding    a new manager PICKS a squad rather than inheriting one,
 *                    and replace_squad's delete cannot see a prospect, so the
 *                    academy and its focus survive the whole of it
 *  16  resale edge   an appearance made in the PROMOTION season still counts
 *                    a full season later
 */

import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try {
      t = readFileSync(f, 'utf8')
    } catch {
      continue
    }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => {
  say()
  say(s)
  say('-'.repeat(s.length))
}
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  say(`   ${cond ? 'ok  ' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  if (!cond) fail.push(what)
}

const MIGRATION = 'supabase/migrations/103_the_academy.sql'

/**
 * One named function out of a migration file, from its `create or replace`
 * to the end of its body. Used to install the prerequisites this bench does
 * not have -- never to install anything 103 itself is meant to provide.
 */
function extractFn(file: string, name: string): string {
  const text = readFileSync(file, 'utf8')
  const at = text.indexOf(`create or replace function public.${name}(`)
  if (at < 0) throw new Error(`${name} is not in ${file}`)
  const tag = ['$','function','$'].join('')
  const open = text.indexOf(tag, at)
  if (open < 0) throw new Error(`${name} in ${file} is not dollar-quoted as expected`)
  const close = text.indexOf(tag, open + tag.length)
  if (close < 0) throw new Error(`${name} in ${file} has no closing tag`)
  return text.slice(at, close + tag.length) + ';'
}

/** every attribute column a players row needs, so an insert is legal */
const ATTRS = [
  'pace', 'shooting', 'passing', 'defending', 'dribbling', 'physical',
  'finishing', 'crossing', 'tackling', 'composure', 'decisions', 'leadership',
  'work_rate', 'positioning', 'agility', 'stamina', 'strength', 'jumping',
  'handling', 'reflexes', 'kicking',
]

const attrCols = ATTRS.join(', ')
const attrVals = ATTRS.map(() => '50').join(', ')

async function one<T = Record<string, unknown>>(
  db: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> },
  sql: string,
  params: unknown[] = [],
): Promise<T> {
  const r = await db.query(sql, params)
  return r.rows[0] as T
}

/**
 * IN POSTGRES A FAILED STATEMENT ABORTS THE WHOLE TRANSACTION, and half of
 * these cases are failures on purpose. Without a savepoint around each one,
 * the first expected refusal would make every later case fail with "current
 * transaction is aborted" -- which is how the first run of this harness
 * ended.
 */
let inTx = false

/** run it and give back the error message, or null when it succeeded */
async function raises(
  db: { query: (s: string, p?: unknown[]) => Promise<{ rows: unknown[] }> },
  sql: string,
  params: unknown[] = [],
): Promise<string | null> {
  if (inTx) await db.query('savepoint s_try')
  try {
    await db.query(sql, params)
    if (inTx) await db.query('release savepoint s_try')
    return null
  } catch (e) {
    if (inTx) await db.query('rollback to savepoint s_try')
    return e instanceof Error ? e.message : String(e)
  }
}

async function main() {
  env()
  const PG = process.env.TEST_PG
  if (!PG) throw new Error('TEST_PG is not set: put the bench connection string in .env.test.local')

  const db = new Client({ connectionString: PG })
  await db.connect()

  // ------------------------------------------------ WHERE AM I, before a write
  const ref = requireBenchConnection(PG)
  await requireBenchServer(db, ref)
  say('bench confirmed, by address and by the marker table on the open connection')

  // ------------------------------------------------ the originals, for the finally
  /**
   * THE BENCH IS NOT PRODUCTION, and this is where that stops being a slogan.
   * Probed on 13 November 2026 the bench has NO set_training_focus, no
   * upgrade_training, no make_offer, no complete_offer and no
   * ai_offers_round, and exactly ONE human club. So this harness installs
   * what it needs from this repository's own migrations, records that they
   * were absent, and DROPS them again at the end rather than pretending to
   * restore something that was never there. A case that cannot be run here
   * is reported as not run, never as passed.
   */
  const before = await one<{ ageing: string; had_focus: boolean; had_offer: boolean; had_cols: boolean }>(
    db,
    `select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) as ageing,
            exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public' and p.proname = 'set_training_focus') as had_focus,
            exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname = 'public' and p.proname = 'make_offer') as had_offer,
            exists (select 1 from information_schema.columns
                     where table_name = 'players' and column_name = 'academy_club_id') as had_cols`,
  )
  say(`recorded: apply_ageing ${before.ageing.length} chars; set_training_focus present: ${before.had_focus}; make_offer present: ${before.had_offer}; academy columns present: ${before.had_cols}`)
  if (before.had_focus || before.had_offer) {
    throw new Error('the bench now holds set_training_focus or make_offer; record and restore them properly before running this')
  }

  /**
   * NOTHING OF A PREVIOUS RUN MAY BE LYING ABOUT. A run that died between its
   * commits once left two prospects and a club behind, and the next run read
   * them as its own: a case failed for a reason that had nothing to do with
   * the code under test. A leftover is now a refusal, not a puzzle.
   */
  if (before.had_cols) {
    const stray = await one<{ n: string }>(
      db,
      'select count(*)::text as n from players where academy_club_id is not null or from_academy',
    )
    if (stray.n !== '0') {
      throw new Error(
        `the bench already holds ${stray.n} academy row(s) from an earlier run -- clear them before running this`,
      )
    }
  }

  if (process.argv.includes('restore')) {
    await db.query(before.ageing)
    await db.query('drop function if exists public.set_training_focus(uuid, uuid, boolean)')
    await db.query('drop function if exists public.make_offer(uuid, uuid, integer, uuid)')
    await db.query('drop function if exists public.promote_prospect(uuid, uuid), public.release_prospect(uuid, uuid)')
    say('put back; nothing else was done')
    await db.end()
    return
  }

  let installed = false
  try {
    // -------------------------------------------------------------- install 103
    rule('installing the prerequisites the bench is missing')
    const focus033 = extractFn('supabase/migrations/033_training.sql', 'set_training_focus')
    await db.query(focus033)
    ok('033 set_training_focus installed', true, `${focus033.length} chars`)

    let haveOffer = false
    const offer042 = extractFn('supabase/migrations/042_swap_deals.sql', 'make_offer')
    const offerErr = await raises(db, offer042)
    haveOffer = offerErr === null
    ok(
      haveOffer ? '042 make_offer installed' : '042 make_offer could NOT be installed (cases 1d and 4b not run)',
      true,
      offerErr ?? `${offer042.length} chars`,
    )

    rule('installing 103')
    await db.query(readFileSync(MIGRATION, 'utf8'))
    installed = true
    const after = await one<{ n: string }>(
      db,
      `select count(*)::text as n from information_schema.columns
        where table_name = 'players'
          and column_name in ('academy_club_id','from_academy','academy_promoted_season_id','senior_apps_total')`,
    )
    ok('the four columns exist', after.n === '4', `${after.n} of 4`)

    const fns = await one<{ n: string }>(
      db,
      `select count(*)::text as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('promote_prospect','release_prospect')`,
    )
    ok('promote_prospect and release_prospect exist', fns.n === '2', `${fns.n} of 2`)

    const patched = await one<{ has: boolean }>(
      db,
      `select position('senior_apps_total' in
         pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure)) > 0 as has`,
    )
    ok('apply_ageing carries the academy work', patched.has)

    // the patch must be idempotent: running 103 twice must not double it
    await db.query(readFileSync(MIGRATION, 'utf8'))
    const twice = await one<{ n: string }>(
      db,
      `select ((length(d) - length(replace(d, 'senior_apps_total', ''))) / length('senior_apps_total'))::text as n
         from (select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) as d) q`,
    )
    // three mentions: the carry, and the two inside the resale condition
    ok('running 103 twice does not double the patch', twice.n === '3', `${twice.n} mentions`)

    // ------------------------------------------------ everything else, rolled back
    rule('the cases, inside a transaction that is always rolled back')
    await db.query('begin')
    inTx = true

    /**
     * ANOTHER BENCH DIVERGENCE, found by this harness and recorded rather
     * than worked around quietly: players.training_focus is TEXT on the
     * bench and BOOLEAN on production (033 created it boolean). Every
     * expression that reads it as a boolean -- in 033's own function and in
     * 103's -- is a type error here and correct there. The column is coerced
     * for the length of this transaction, which rolls back with the rest.
     */
    const focusType = await one<{ t: string }>(
      db,
      "select data_type as t from information_schema.columns where table_name = 'players' and column_name = 'training_focus'",
    )
    if (focusType.t !== 'boolean') {
      say(`   bench divergence: players.training_focus is ${focusType.t}, not boolean -- coerced for this transaction only`)
      await db.query('alter table players alter column training_focus type boolean using (training_focus::boolean)')
    }

    // a human club on the bench to hang the test on, and a second manager
    const club = await one<{ id: string; claimed_by: string; lvl: number }>(
      db,
      `select c.id, c.claimed_by, coalesce(c.training_facilities_level, 1) as lvl
         from clubs c where c.claimed_by is not null
        order by c.id limit 1`,
    )
    // the bench has ONE human club, so the second manager is made here --
    // clubs carries no foreign key on claimed_by, which the probe established
    const other = await one<{ claimed_by: string }>(
      db,
      `insert into clubs (id, name, league_tier, claimed_by)
       values (gen_random_uuid(), 'Test Rival FC', 'Bronze', gen_random_uuid())
       returning claimed_by`,
    )
    say(`   club ${club.id.slice(0, 8)}, manager ${club.claimed_by.slice(0, 8)}, ${club.lvl} focus place(s)`)

    /**
     * THE TRANSFER WINDOW IS SHUT ON THE BENCH, and make_offer tests that
     * FIRST: without this every offer case would come back WINDOW_SHUT and
     * prove nothing about prospects. Opening it is a DDL change inside the
     * transaction, so it rolls back with everything else -- and it is only
     * ever the window, never the two checks being tested.
     */
    if (haveOffer) {
      await db.query(
        'create or replace function public.transfer_window_open() returns boolean language sql as ' +
          String.fromCharCode(36, 36) +
          ' select true ' +
          String.fromCharCode(36, 36),
      )
    }

    const squadBefore = await one<{ n: string }>(
      db,
      'select count(*)::text as n from players where club_id = $1',
      [club.id],
    )

    // one prospect
    const p = await one<{ id: string }>(
      db,
      `insert into players (id, academy_club_id, name, age, position, overall_rating,
                            potential_rating, squad_role, freshness, injured_for, apps,
                            push, retiring, ${attrCols})
       values (gen_random_uuid(), $1, 'Test Prospect', 17, 'CM', 50, 68, 'Academy',
               100, 0, 0, 0, false, ${attrVals})
       returning id`,
      [club.id],
    )

    // ---- 1 isolation
    rule('1  a prospect is in nothing')
    const squadAfter = await one<{ n: string }>(
      db,
      'select count(*)::text as n from players where club_id = $1',
      [club.id],
    )
    ok('the senior squad count is unchanged', squadAfter.n === squadBefore.n, `${squadBefore.n} -> ${squadAfter.n}`)

    const pooled = await one<{ n: string }>(
      db,
      `select count(*)::text as n from players
        where id = $1 and club_id is null and market_tier is not null`,
      [p.id],
    )
    ok('he is on no market (market_tier is null)', pooled.n === '0')

    const sellable = await one<{ n: string }>(
      db,
      `select count(*)::text as n from squad_values($1) where id = $2`,
      [club.id, p.id],
    )
    ok('he is not in the club’s sell list', sellable.n === '0')

    if (haveOffer) {
      const bid = await raises(db, 'select make_offer($1, $2, $3, null)', [
        other.claimed_by,
        p.id,
        1000,
      ])
      ok(
        'make_offer refuses a prospect with NOT_AT_A_CLUB',
        Boolean(bid && bid.includes('NOT_AT_A_CLUB')),
        bid ?? 'no error',
      )
    } else {
      say('   --    make_offer is not on the bench: this case was NOT RUN')
    }

    // ---- 2 the AI's own select
    rule('2  ai_offers_round cannot see him')
    const aiSees = await one<{ n: string }>(
      db,
      `select count(*)::text as n
         from players pl
         join clubs seller on seller.id = pl.club_id and seller.claimed_by is not null
        where pl.id = $1`,
      [p.id],
    )
    ok('the AI’s join drops a prospect', aiSees.n === '0')

    // ---- 3 focus, shared
    rule('3  the focus places are the club’s, shared')
    const f1 = await raises(db, 'select set_training_focus($1, $2, true)', [club.claimed_by, p.id])
    ok('a prospect may take a place', f1 === null, f1 ?? '')

    // fill the rest of the places with seniors, then try one more
    const seniors = await db.query(
      'select id from players where club_id = $1 and coalesce(training_focus, false) = false order by id limit $2',
      [club.id, club.lvl],
    )
    let blocked: string | null = null
    for (const row of seniors.rows as { id: string }[]) {
      blocked = await raises(db, 'select set_training_focus($1, $2, true)', [club.claimed_by, row.id])
      if (blocked) break
    }
    ok('FOCUS_FULL counts the academy too', Boolean(blocked && blocked.includes('FOCUS_FULL')), blocked ?? 'never filled')

    // ---- 7 ownership
    rule('7  another manager cannot touch him')
    {
      const theirs = await raises(db, 'select promote_prospect($1, $2)', [other.claimed_by, p.id])
      ok('promote_prospect raises NOT_YOURS', Boolean(theirs && theirs.includes('NOT_YOURS')), theirs ?? 'no error')
      const theirRelease = await raises(db, 'select release_prospect($1, $2)', [other.claimed_by, p.id])
      ok('release_prospect raises NOT_YOURS', Boolean(theirRelease && theirRelease.includes('NOT_YOURS')), theirRelease ?? 'no error')
    }

    // ---- 4 promotion
    rule('4  promotion')
    const promoted = await raises(db, 'select promote_prospect($1, $2)', [club.claimed_by, p.id])
    ok('promote_prospect succeeds', promoted === null, promoted ?? '')
    const now = await one<{
      club_id: string | null
      academy_club_id: string | null
      from_academy: boolean
      no_fee: boolean
      squad_role: string
      season: string | null
    }>(
      db,
      `select club_id, academy_club_id, from_academy, no_fee, squad_role,
              academy_promoted_season_id as season
         from players where id = $1`,
      [p.id],
    )
    ok('he is in the senior squad', now.club_id === club.id)
    ok('he is out of the academy', now.academy_club_id === null)
    ok('his origin is kept', now.from_academy === true)
    ok('he is a Reserve', now.squad_role === 'Reserve')
    ok('he is worth nothing yet', now.no_fee === true)
    ok('the season he was promoted in is recorded', now.season !== null)

    if (haveOffer) {
      const swap = await raises(db, 'select make_offer($1, $2, $3, null)', [
        other.claimed_by,
        p.id,
        1000,
      ])
      ok(
        'a held graduate cannot be bid for or swapped (FREE_AGENT)',
        Boolean(swap && swap.includes('FREE_AGENT')),
        swap ?? 'no error',
      )
    } else {
      say('   --    make_offer is not on the bench: this case was NOT RUN')
    }

    const worth = await one<{ v: string | null }>(
      db,
      'select max(value)::text as v from squad_values($1) where id = $2',
      [club.id, p.id],
    )
    ok('a held graduate is worth 0 to sell', worth.v === '0', `value ${worth.v}`)

    // ---- 8 release
    rule('8  release is the manager’s hand')
    const q = await one<{ id: string }>(
      db,
      `insert into players (id, academy_club_id, name, age, position, overall_rating,
                            potential_rating, squad_role, freshness, injured_for, apps,
                            push, retiring, ${attrCols})
       values (gen_random_uuid(), $1, 'Test Released', 16, 'CB', 48, 66, 'Academy',
               100, 0, 0, 0, false, ${attrVals})
       returning id`,
      [club.id],
    )
    const rel = await raises(db, 'select release_prospect($1, $2)', [club.claimed_by, q.id])
    ok('release_prospect succeeds', rel === null, rel ?? '')
    const gone = await one<{ n: string }>(db, 'select count(*)::text as n from players where id = $1', [q.id])
    ok('the row is gone', gone.n === '0')

    // ---- 5 the cap
    rule('5  the 28-man cap')
    await db.query(
      `insert into players (id, club_id, name, age, position, overall_rating, potential_rating,
                            squad_role, freshness, injured_for, apps, push, retiring, ${attrCols})
       select gen_random_uuid(), $1, 'Filler ' || g, 25, 'CM', 55, 55, 'Reserve', 100, 0, 0, 0, false, ${attrVals}
         from generate_series(1, greatest(0, 28 - (select count(*) from players where club_id = $1))) g`,
      [club.id],
    )
    const r = await one<{ id: string }>(
      db,
      `insert into players (id, academy_club_id, name, age, position, overall_rating,
                            potential_rating, squad_role, freshness, injured_for, apps,
                            push, retiring, ${attrCols})
       values (gen_random_uuid(), $1, 'Test Capped', 18, 'ST', 52, 70, 'Academy',
               100, 0, 0, 0, false, ${attrVals})
       returning id`,
      [club.id],
    )
    const capped = await raises(db, 'select promote_prospect($1, $2)', [club.claimed_by, r.id])
    ok('promotion at 28 raises SQUAD_FULL', Boolean(capped && capped.includes('SQUAD_FULL')), capped ?? 'no error')

    // ---- 9/10/11/12 the rollover, on seasons invented inside this transaction
    rule('9  the intake, and a retry')
    const s1 = await one<{ id: string }>(
      db,
      `insert into seasons (id, season_number, start_date, end_date, is_active)
       values (gen_random_uuid(), 9001, now() - interval '7 days', now(), false)
       returning id`,
    )

    const intakePlan = {
      season_id: s1.id,
      updates: [],
      retire: [],
      youth: [],
      roles: [],
      prizes: [],
      academy_out: [],
      notices: [],
      academy: [1, 2, 3].map((i) => ({
        // filled in below, as lib/ageing.ts fills it with crypto.randomUUID()
        id: '',
        academy_club_id: club.id,
        name: `Intake ${i}`,
        age: 16,
        position: 'CM',
        overall_rating: 48,
        potential_rating: 64,
        profile: null,
        is_youth_player: true,
        squad_role: 'Academy',
        freshness: 100,
        injured_for: 0,
        apps: 0,
        push: 0,
        retiring: false,
        ...Object.fromEntries(ATTRS.map((a) => [a, 50])),
      })),
    }
    // ids are made here, as lib/ageing.ts makes them
    for (const a of intakePlan.academy) {
      a.id = (await one<{ id: string }>(db, 'select gen_random_uuid() as id')).id
    }

    const firstRun = await raises(db, 'select apply_ageing($1::jsonb)', [JSON.stringify(intakePlan)])
    ok('apply_ageing accepts the plan', firstRun === null, firstRun ?? '')
    const arrived = await one<{ n: string }>(
      db,
      "select count(*)::text as n from players where academy_club_id = $1 and name like 'Intake %'",
      [club.id],
    )
    ok('three prospects arrived', arrived.n === '3', `${arrived.n}`)

    const retry = await raises(db, 'select apply_ageing($1::jsonb)', [JSON.stringify(intakePlan)])
    ok('a retry raises ALREADY_AGED', Boolean(retry && retry.includes('ALREADY_AGED')), retry ?? 'no error')
    const stillThree = await one<{ n: string }>(
      db,
      "select count(*)::text as n from players where academy_club_id = $1 and name like 'Intake %'",
      [club.id],
    )
    ok('still three, not six', stillThree.n === '3', `${stillThree.n}`)

    rule('10  the age-out')
    const outId = intakePlan.academy[0].id
    const stayId = intakePlan.academy[1].id
    const s2 = await one<{ id: string }>(
      db,
      `insert into seasons (id, season_number, start_date, end_date, is_active)
       values (gen_random_uuid(), 9002, now() - interval '7 days', now(), false)
       returning id`,
    )
    const outPlan = {
      season_id: s2.id,
      updates: [
        { id: outId, age: 21, overall_rating: 55, retiring: false },
        { id: stayId, age: 20, overall_rating: 54, retiring: false },
      ],
      retire: [],
      youth: [],
      roles: [],
      prizes: [],
      academy: [],
      academy_out: [outId],
      notices: [],
    }
    const outRun = await raises(db, 'select apply_ageing($1::jsonb)', [JSON.stringify(outPlan)])
    ok('apply_ageing accepts the age-out plan', outRun === null, outRun ?? '')
    const left = await one<{ n: string }>(db, 'select count(*)::text as n from players where id = $1', [outId])
    ok('the boy of 21 has left', left.n === '0')
    const stayed = await one<{ age: number }>(db, 'select age from players where id = $1', [stayId])
    ok('the boy of 20 is still there, and is 20', Number(stayed?.age) === 20, `age ${stayed?.age}`)

    rule('11  when a graduate becomes worth something')
    const sP = await one<{ id: string }>(
      db,
      `insert into seasons (id, season_number, start_date, end_date, is_active)
       values (gen_random_uuid(), 9003, now() - interval '7 days', now(), false)
       returning id`,
    )
    const mk = async (name: string, promotedIn: string | null, apps: number, fromAcademy: boolean) =>
      (
        await one<{ id: string }>(
          db,
          `insert into players (id, club_id, name, age, position, overall_rating, potential_rating,
                                squad_role, freshness, injured_for, apps, push, retiring,
                                no_fee, from_academy, academy_promoted_season_id, ${attrCols})
           values (gen_random_uuid(), $1, $2, 19, 'CM', 55, 70, 'Reserve', 100, 0, $3, 0, false,
                   true, $4, $5, ${attrVals})
           returning id`,
          [club.id, name, apps, fromAcademy, promotedIn],
        )
      ).id

    // promoted during the very season now closing: too soon, whatever he played
    const tooSoon = await mk('Grad TooSoon', sP.id, 5, true)
    // promoted a season earlier, and has played: this is the one that lifts
    const earns = await mk('Grad Earns', s1.id, 3, true)
    // promoted a season earlier, never played: stays held
    const neverPlayed = await mk('Grad Idle', s1.id, 0, true)
    // an ordinary free veteran: not from an academy, must never be touched
    const veteran = await mk('Free Veteran', null, 9, false)
    // promoted a season earlier and played ONLY in the promotion season: the
    // approved rule says that appearance counts, so this one must unlock
    const playedThen = await mk('Grad Played Then', s1.id, 0, true)
    await db.query('update players set senior_apps_total = 2 where id = $1', [playedThen])

    const resalePlan = {
      season_id: sP.id,
      updates: [tooSoon, earns, neverPlayed, veteran, playedThen].map((id) => ({
        id,
        age: 20,
        overall_rating: 56,
        retiring: false,
      })),
      retire: [],
      youth: [],
      roles: [],
      prizes: [],
      academy: [],
      academy_out: [],
      notices: [],
    }
    const resaleRun = await raises(db, 'select apply_ageing($1::jsonb)', [JSON.stringify(resalePlan)])
    ok('apply_ageing accepts the resale plan', resaleRun === null, resaleRun ?? '')

    const read = async (id: string) =>
      await one<{ no_fee: boolean; apps: number; total: number }>(
        db,
        'select no_fee, apps, senior_apps_total as total from players where id = $1',
        [id],
      )

    const a = await read(tooSoon)
    ok('promoted this very season: still worth nothing', a.no_fee === true)
    const b = await read(earns)
    ok('a full season later, having played: now worth something', b.no_fee === false)
    const c = await read(neverPlayed)
    ok('a full season later, never played: still worth nothing', c.no_fee === true)
    const d = await read(veteran)
    ok('a free veteran is untouched', d.no_fee === true)
    const e = await read(playedThen)
    ok(
      'an appearance in the PROMOTION season counts a season later',
      e.no_fee === false,
      `apps this season ${e.apps}, carried ${e.total}`,
    )

    rule('12  appearances survive the reset')
    ok('apps is zeroed', Number(a.apps) === 0 && Number(b.apps) === 0)
    ok('the 5 appearances were carried', Number(a.total) === 5, `total ${a.total}`)
    ok('the 3 appearances were carried', Number(b.total) === 3, `total ${b.total}`)
    ok('the veteran’s 9 were carried too', Number(d.total) === 9, `total ${d.total}`)

    rule('13  nothing else moved')
    const senior = await one<{ id: string }>(
      db,
      // NOT a free veteran: he is worth 0 by design, so without this the case
      // passes or fails on which row happens to sort first
      `select id from players
        where club_id = $1
          and coalesce(training_focus, false) = false
          and coalesce(no_fee, false) = false
        order by id limit 1`,
      [club.id],
    )
    await db.query(
      'update players set training_focus = false where club_id = $1 or academy_club_id = $1',
      [club.id],
    )
    const sf = await raises(db, 'select set_training_focus($1, $2, true)', [club.claimed_by, senior.id])
    ok('a senior can still be put on focus', sf === null, sf ?? '')
    const sellOrdinary = await one<{ v: string | null }>(
      db,
      `select max(value)::text as v from squad_values($1) where id = $2`,
      [club.id, senior.id],
    )
    ok('an ordinary player still has a value', Number(sellOrdinary.v) > 0, `value ${sellOrdinary.v}`)

    rule('14  cleanup when a club is deleted')
    const ai = await one<{ id: string } | undefined>(
      db,
      `select c.id from clubs c
        where c.claimed_by is null
          and not exists (select 1 from league_clubs lc where lc.club_id = c.id)
        order by c.id limit 1`,
    )
    const victim =
      ai?.id ??
      (
        await one<{ id: string }>(
          db,
          `insert into clubs (id, name, league_tier) values (gen_random_uuid(), 'Test Doomed FC', 'Bronze')
           returning id`,
        )
      ).id
    const doomed = await one<{ id: string }>(
      db,
      `insert into players (id, academy_club_id, name, age, position, overall_rating, potential_rating,
                            squad_role, freshness, injured_for, apps, push, retiring, ${attrCols})
       values (gen_random_uuid(), $1, 'Doomed Prospect', 16, 'CM', 48, 64, 'Academy', 100, 0, 0, 0, false, ${attrVals})
       returning id`,
      [victim],
    )
    const graduateElsewhere = await mk('Grad Elsewhere', s1.id, 1, true)
    await db.query('delete from players where club_id = $1', [victim])
    await db.query('delete from clubs where id = $1', [victim])
    const prospectGone = await one<{ n: string }>(db, 'select count(*)::text as n from players where id = $1', [doomed.id])
    ok('the deleted club’s prospect went with it', prospectGone.n === '0')
    const gradAlive = await one<{ n: string }>(
      db,
      'select count(*)::text as n from players where id = $1',
      [graduateElsewhere],
    )
    ok('a graduate at a living club survived', gradAlive.n === '1')
    /**
     * 15  A NEW MANAGER DOES NOT INHERIT A SQUAD -- HE PICKS ONE.
     *
     * This had to be read rather than assumed. 084's replace_squad runs
     * `delete from players where club_id = p_club_id` and inserts the
     * eighteen he chose, so the club he takes over keeps none of its old men.
     * A prospect's club_id is null, so that delete cannot see him.
     *
     * The academy therefore survives onboarding -- but it survives on the
     * same null everything else rests on, which is exactly why it is asserted
     * here instead of reasoned about.
     */
    rule('15  the academy survives a new manager picking his squad')
    const fresh = await one<{ id: string; mgr: string }>(
      db,
      `insert into clubs (id, name, league_tier, claimed_by)
       values (gen_random_uuid(), 'Test Takeover FC', 'Bronze', gen_random_uuid())
       returning id, claimed_by as mgr`,
    )
    // the club as the previous manager left it: a senior squad and an academy
    await db.query(
      `insert into players (id, club_id, name, age, position, overall_rating, potential_rating,
                            squad_role, freshness, injured_for, apps, push, retiring, ${attrCols})
       select gen_random_uuid(), $1, 'Old Hand ' || g, 27, 'CM', 57, 57, 'Reserve', 100, 0, 0, 0, false, ${attrVals}
         from generate_series(1, 20) g`,
      [fresh.id],
    )
    const kept: string[] = []
    for (const name of ['Inherited A', 'Inherited B']) {
      const row = await one<{ id: string }>(
        db,
        `insert into players (id, academy_club_id, name, age, position, overall_rating,
                              potential_rating, squad_role, freshness, injured_for, apps,
                              push, retiring, training_focus, ${attrCols})
         values (gen_random_uuid(), $1, $2, 17, 'CB', 50, 72, 'Academy', 100, 0, 0, 0, false, true, ${attrVals})
         returning id`,
        [fresh.id, name],
      )
      kept.push(row.id)
    }

    // replace_squad insists on a full 25 (BAD_SQUAD otherwise); 18 is the
    // floor a squad may be SOLD down to, which is a different rule
    const eighteen = Array.from({ length: 25 }, (_, i) => ({
      name: `Picked ${i + 1}`,
      age: 24,
      position: i === 0 || i === 1 ? 'GK' : 'CM',
      overall_rating: 55,
      potential_rating: 60,
      squad_role: 'Reserve',
    }))
    const picked = await raises(db, 'select replace_squad($1, $2::jsonb)', [
      fresh.id,
      JSON.stringify(eighteen),
    ])
    ok('replace_squad succeeds for the new manager', picked === null, picked ?? '')

    const newSquad = await one<{ n: string }>(
      db,
      'select count(*)::text as n from players where club_id = $1',
      [fresh.id],
    )
    ok('the old senior squad is gone and the picked twenty-five are there', newSquad.n === '25', newSquad.n)

    const survived = await one<{ n: string; focused: string }>(
      db,
      `select count(*)::text as n,
              count(*) filter (where coalesce(training_focus, false))::text as focused
         from players where academy_club_id = $1`,
      [fresh.id],
    )
    ok('both prospects survived onboarding', survived.n === '2', survived.n)
    ok('and their training focus survived with them', survived.focused === '2', survived.focused)

    const stillAcademy = await one<{ n: string }>(
      db,
      'select count(*)::text as n from players where id = any($1) and club_id is null',
      [kept],
    )
    ok('they are still in the academy, not in the squad', stillAcademy.n === '2')

    // and the new manager can act on them at once
    const promotedNew = await raises(db, 'select promote_prospect($1, $2)', [fresh.mgr, kept[0]])
    ok('the new manager can promote one immediately', promotedNew === null, promotedNew ?? '')

    // ---------------------------------------------- end of the rolled-back work
    await db.query('rollback')
    inTx = false

    /**
     * 6  TWO PROMOTIONS ARRIVING TOGETHER.
     *
     * This is the one case that cannot be done inside the transaction above:
     * two connections have to be able to SEE each other's committed work, and
     * a rolled-back transaction is invisible by construction. So it is done
     * for real -- on rows that did not exist a moment ago. A club of its own,
     * twenty-seven men of its own and two prospects of its own, every one of
     * them created here and deleted in the finally below, so no row that was
     * on the bench before this run is read or written.
     *
     * WHAT IT HAS TO SHOW. promote_prospect counts the senior squad and
     * refuses at 28. A count taken without a lock is a count that can be
     * stale by the time it is acted on, so two taps at 27 would both see 27
     * and both go through. The club row is locked FIRST, before the count, so
     * the second call waits for the first to commit and then counts 28.
     */
    rule('6  two promotions arriving together')
    const second = new Client({ connectionString: PG })
    await second.connect()
    let raceClub: string | null = null
    try {
      const rc = await one<{ id: string; mgr: string }>(
        db,
        `insert into clubs (id, name, league_tier, claimed_by)
         values (gen_random_uuid(), 'Test Race FC', 'Bronze', gen_random_uuid())
         returning id, claimed_by as mgr`,
      )
      raceClub = rc.id
      await db.query(
        `insert into players (id, club_id, name, age, position, overall_rating, potential_rating,
                              squad_role, freshness, injured_for, apps, push, retiring, ${attrCols})
         select gen_random_uuid(), $1, 'Race ' || g, 25, 'CM', 55, 55, 'Reserve', 100, 0, 0, 0, false, ${attrVals}
           from generate_series(1, 27) g`,
        [raceClub],
      )
      const twoProspects: string[] = []
      for (const name of ['Race Prospect A', 'Race Prospect B']) {
        const row = await one<{ id: string }>(
          db,
          `insert into players (id, academy_club_id, name, age, position, overall_rating,
                                potential_rating, squad_role, freshness, injured_for, apps,
                                push, retiring, ${attrCols})
           values (gen_random_uuid(), $1, $2, 17, 'ST', 50, 68, 'Academy', 100, 0, 0, 0, false, ${attrVals})
           returning id`,
          [raceClub, name],
        )
        twoProspects.push(row.id)
      }
      const at27 = await one<{ n: string }>(
        db,
        'select count(*)::text as n from players where club_id = $1',
        [raceClub],
      )
      ok('the club starts at 27', at27.n === '27', at27.n)

      const [r1, r2] = await Promise.all([
        raises(db, 'select promote_prospect($1, $2)', [rc.mgr, twoProspects[0]]),
        raises(second, 'select promote_prospect($1, $2)', [rc.mgr, twoProspects[1]]),
      ])
      const succeeded = [r1, r2].filter((x) => x === null).length
      const refused = [r1, r2].filter((x) => x !== null && x.includes('SQUAD_FULL')).length
      ok('exactly one promotion succeeded', succeeded === 1, `${succeeded} succeeded`)
      ok('the other was refused with SQUAD_FULL', refused === 1, `${r1 ?? 'ok'} | ${r2 ?? 'ok'}`)

      const after = await one<{ n: string }>(
        db,
        'select count(*)::text as n from players where club_id = $1',
        [raceClub],
      )
      ok('the squad is 28, not 29', after.n === '28', after.n)

      const stillInside = await one<{ n: string }>(
        db,
        'select count(*)::text as n from players where academy_club_id = $1',
        [raceClub],
      )
      ok('the refused boy is still in the academy', stillInside.n === '1', stillInside.n)
    } finally {
      await second.end()
      if (raceClub) {
        await db.query('delete from players where club_id = $1 or academy_club_id = $1', [raceClub])
        await db.query('delete from clubs where id = $1', [raceClub])
        const leftRows = await one<{ n: string }>(
          db,
          'select count(*)::text as n from players where club_id = $1 or academy_club_id = $1',
          [raceClub],
        )
        const leftClub = await one<{ n: string }>(
          db,
          'select count(*)::text as n from clubs where id = $1',
          [raceClub],
        )
        ok('the race club and its men are gone', leftRows.n === '0' && leftClub.n === '0')
      }
    }

  } finally {
    inTx = false
    await raises(db, 'rollback')
    if (installed) {
      // the functions were installed OUTSIDE the transaction, so they are put
      // back by hand. The columns are left: they are additive, defaulted, and
      // dropping them would take any row written since with them.
      await db.query(before.ageing)
      const back = await one<{ same: boolean }>(
        db,
        `select pg_get_functiondef('public.apply_ageing(jsonb)'::regprocedure) = $1 as same`,
        [before.ageing],
      )
      ok('apply_ageing is back as it was, character for character', back.same === true)

      // these four were NOT on the bench before this run, so putting them
      // back means taking them away again
      const dropped = await raises(
        db,
        `drop function if exists public.promote_prospect(uuid, uuid),
                                 public.release_prospect(uuid, uuid),
                                 public.set_training_focus(uuid, uuid, boolean),
                                 public.make_offer(uuid, uuid, integer, uuid)`,
      )
      ok('everything this run installed was dropped', dropped === null, dropped ?? '')
      const leftovers = await one<{ n: string }>(
        db,
        `select count(*)::text as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname in ('promote_prospect','release_prospect','set_training_focus','make_offer')`,
      )
      ok('nothing of this run is left behind', leftovers.n === '0', `${leftovers.n} left`)
      const rows = await one<{ n: string }>(
        db,
        `select count(*)::text as n from players where academy_club_id is not null or from_academy`,
      )
      ok('no academy rows survived the rollback', rows.n === '0', `${rows.n} rows`)
    }
    say()
    if (fail.length === 0) {
      say('ALL CASES PASSED')
    } else {
      say(`${fail.length} FAILED:`)
      for (const f of fail) say(`   ${f}`)
    }
    await db.end()
    process.exitCode = fail.length === 0 ? 0 : 1
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
