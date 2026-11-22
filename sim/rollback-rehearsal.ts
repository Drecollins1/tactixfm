/**
 * Tactix FM — the COMPLETE rollback rehearsal: production's baseline, then
 * 110, then the whole rollback, with assertions.
 *
 *   npx --yes tsx sim/rollback-rehearsal.ts
 *
 * THE BENCH ONLY, AND IT CHANGES NOTHING. Everything happens inside one
 * transaction that always rolls back. DDL is transactional in Postgres --
 * `create or replace function`, `alter table add/drop column`, `create
 * table`, `drop table`, `create/drop trigger` all included -- so the bench
 * is untouched whether this passes or fails, and there is no clean-up to get
 * wrong. (The committing half of sim/loans.ts cannot work this way because
 * it needs two connections to prove a lock; nothing here does.)
 *
 * WHY IT EXISTS. The earlier rehearsal ran the rollback's DROPS and called
 * it tested. Step C1 -- the ten captured definitions -- was a comment, so
 * not one body was ever restored, and the thing most likely to go wrong went
 * unexercised. Ola, 20 November: "Do not describe that as a complete
 * rollback test."
 *
 * WHAT IT PROVES, in order:
 *
 *   1. production's captured bodies install, and are what the capture says
 *   2. 110 applies on top of them, all 24 splices landing
 *   3. a real loan can be agreed, with a fee, so there is ownership, money
 *      and history to put at risk
 *   4. the complete rollback runs -- step 0, step A, C1 from the capture,
 *      C2's assertion, and every drop
 *   5. and afterwards: every body, owner and ACL back to the captured
 *      baseline; no loan ownership anywhere; the history kept; and the
 *      PURCHASE, COUNTER-PAYMENT, SWAP and TAKEOVER paths working again --
 *      including the one behaviour only a pre-110 body has.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements, statementsNoTx } from './sqlStatements'

const CSV = 'supabase/migrations/110_CAPTURE_PRODUCTION.csv'
const MIGRATION = 'supabase/migrations/110_a_player_can_be_borrowed.sql'
const ROLLBACK = 'supabase/migrations/110_ROLLBACK.sql'
const PRODUCTION_BODIES = 'supabase/migrations/110_ROLLBACK_PRODUCTION.sql'

const SPLICED = ['buy_player', 'complete_offer', 'make_offer', 'offer_for_star',
  'player_state', 'promote_prospect', 'replace_squad', 'respond_offer',
  'sell_player', 'set_not_for_sale']

const LOAN_FNS = ['squad_load', 'playable', 'loan_fee_cap', 'rollover_gate_at',
  'loan_returns_at', 'loan_lock', 'loan_match_in_play', 'loan_close',
  'propose_loan', 'answer_loan', 'return_loan_early',
  'return_loans_at_rollover', 'expire_loans', 'name_the_loan',
  'players_on_loan_guard', 'one_def', 'splice_once']

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(file, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

let pass = 0
let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, String(got) === String(want), `got ${String(got)}, wanted ${String(want)}`)
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex')

type Row = Record<string, unknown>

/* --------------------------------------------------------------- the CSV */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  while (i < text.length) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 2; continue }
      if (ch === '"') { quoted = false; i++; continue }
      field += ch; i++; continue
    }
    if (ch === '"') { quoted = true; i++; continue }
    if (ch === ',') { row.push(field); field = ''; i++; continue }
    if (ch === '\r') { i++; continue }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue }
    field += ch; i++
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}

interface Captured {
  name: string; signature: string; owner: string; acl: string
  chars_lf: number; md5_lf: string; definition: string
}

function captured(): Map<string, Captured> {
  const rows = parseCsv(readFileSync(CSV, 'utf8'))
  const h = rows[0]
  const at = (n: string) => h.indexOf(n)
  const out = new Map<string, Captured>()
  for (const r of rows.slice(1)) {
    if (r.length !== h.length) continue
    if (!String(r[at('section')]).startsWith('8.')) continue
    out.set(r[at('item')], {
      name: r[at('item')],
      signature: r[at('signature')],
      owner: r[at('owner')],
      acl: r[at('acl')],
      chars_lf: Number(r[at('chars_lf')]),
      md5_lf: r[at('md5_lf')],
      definition: r[at('definition')],
    })
  }
  return out
}

async function main() {
  env()
  const cap = captured()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  const one = async (sql: string, p: unknown[] = []) =>
    ((await c.query(sql, p)).rows[0] ?? {}) as Row
  const val = async (sql: string, p: unknown[] = []) =>
    Object.values(await one(sql, p))[0]
  const rows = async (sql: string, p: unknown[] = []) =>
    (await c.query(sql, p)).rows as Row[]
  /** a statement that MUST raise, proved without poisoning the transaction */
  const refuses = async (name: string, code: string, sql: string, p: unknown[] = []) => {
    await c.query('savepoint s')
    try {
      await c.query(sql, p)
      await c.query('rollback to savepoint s')
      ok(name, false, `it was allowed; expected ${code}`)
    } catch (e) {
      await c.query('rollback to savepoint s')
      const m = String((e as Error).message ?? e).split('\n')[0]
      ok(name, m.includes(code), `raised "${m}", expected ${code}`)
    }
  }
  const allows = async (name: string, sql: string, p: unknown[] = []) => {
    await c.query('savepoint s')
    try {
      await c.query(sql, p)
      await c.query('release savepoint s')
      ok(name, true)
      return true
    } catch (e) {
      await c.query('rollback to savepoint s')
      ok(name, false, String((e as Error).message ?? e).split('\n')[0])
      return false
    }
  }

  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '300s'`)
    eq('the capture holds all ten', cap.size, 10)

    say('\nCOMPLETE ROLLBACK REHEARSAL -- one transaction, always rolled back')
    await c.query('begin')

    /* ============================================================== 1 */
    rule('1. INSTALL PRODUCTION\'S CAPTURED BASELINE')
    await c.query(readFileSync(PRODUCTION_BODIES, 'utf8'))
    for (const name of SPLICED) {
      const want = cap.get(name)!
      const got = await one(
        `select length(replace(prosrc, chr(13), '')) as chars_lf,
                md5(replace(prosrc, chr(13), '')) as md5_lf,
                pg_get_userbyid(proowner) as owner,
                coalesce(array_to_string(proacl, ' '), 'DEFAULT') as acl,
                oid::regprocedure::text as signature
           from pg_proc
          where proname=$1 and pronamespace='public'::regnamespace`, [name])
      ok(`${name.padEnd(18)} installed and matches the capture`,
        got.md5_lf === want.md5_lf && Number(got.chars_lf) === want.chars_lf,
        `${got.chars_lf}/${String(got.md5_lf).slice(0, 12)} vs`
        + ` ${want.chars_lf}/${want.md5_lf.slice(0, 12)}`)
    }
    /* the baseline is the thing to come back to */
    const baseline = new Map<string, Row>()
    for (const name of SPLICED) {
      baseline.set(name, await one(
        `select md5(replace(prosrc, chr(13), '')) as md5_lf,
                pg_get_userbyid(proowner) as owner,
                coalesce(array_to_string(proacl, ' '), 'DEFAULT') as acl,
                oid::regprocedure::text as signature,
                prosecdef as secdef
           from pg_proc
          where proname=$1 and pronamespace='public'::regnamespace`, [name]))
    }
    say('   baseline recorded: md5, owner, ACL, signature and security for ten')

    /* ============================================================== 2 */
    rule('2. APPLY 110 ON TOP OF IT')
    await c.query(readFileSync(MIGRATION, 'utf8'))
    const markers = statements(readFileSync(MIGRATION, 'utf8'))
    void markers
    const MARKS = ['110-1', '110-2', '110-3', '110-4', '110-5', '110-6', '110-7',
      '110-8', '110-8b', '110-9', '110-10', '110-11', '110-12', '110-13',
      '110-14', '110-15', '110-16', '110-17', '110-17a', '110-18', '110-19',
      '110-20', '110-21', '110-21a']
    const found = Number(await val(
      `select count(*)::int from unnest($1::text[]) as m(mark)
         join pg_proc p on p.pronamespace='public'::regnamespace
          and position('/* ' || m.mark || ' */' in p.prosrc) > 0`, [MARKS]))
    eq('all 24 splices landed on production\'s bodies', found, MARKS.length)
    eq('the two columns exist', await val(
      `select count(*)::int from information_schema.columns
        where table_schema='public' and table_name='players'
          and column_name in ('owner_club_id','loan_until')`), 2)
    eq('the loans table exists', await val(
      `select (to_regclass('public.loans') is not null)`), true)
    eq('the guard is attached', await val(
      `select count(*)::int from pg_trigger where tgname='players_on_loan_guard'`), 1)

    /* ============================================================== 3 */
    rule('3. AGREE A REAL LOAN, WITH A FEE, SO THERE IS SOMETHING TO LOSE')
    await c.query(
      `create or replace function public.transfer_window_open() returns boolean
         language sql stable set search_path to 'public' as $f$ select true $f$`)
    const cl = await rows(
      `select c.id from clubs c
        order by (select count(*) from players p where p.club_id=c.id) desc, c.id
        limit 4`)
    const mg = await rows('select id from managers order by id limit 4')
    const [A, B, Cc, Dd] = cl.map((r) => String(r.id))
    const [mA, mB, mC, mD] = mg.map((r) => String(r.id))
    for (const [k, m] of [[A, mA], [B, mB], [Cc, mC], [Dd, mD]] as [string, string][]) {
      await c.query(
        `update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [k, m])
    }
    await c.query('update managers set coins=500000 where id = any($1::uuid[])',
      [[mA, mB, mC, mD]])
    await c.query(
      `update matches set status='completed' where status in ('live','in_progress')`)

    const spoken: string[] = []
    /**
     * `loanAware` is not a nicety. After the rollback there IS no
     * owner_club_id, so a picker that filters on it raises "column does not
     * exist" -- which is how the first run of section 6 died. The whole
     * point of section 6 is that the database is pre-110 again, so the
     * queries in it have to be too.
     */
    const pick = async (club: string, loanAware = true) => {
      const id = String(await val(
        `select id from players
          where club_id=$1 and academy_club_id is null and position <> 'GK'
            ${loanAware ? 'and owner_club_id is null' : ''}
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
            and id <> all($2::uuid[])
          order by overall_rating desc limit 1`, [club, spoken]))
      spoken.push(id)
      return id
    }
    const lent = await pick(A)
    const feeCap = Number(await val(
      'select loan_fee_cap(overall_rating, age) from players where id=$1', [lent]))
    const loanId = String(((await one(
      'select propose_loan($1,$2,$3) as r', [mB, lent, feeCap])).r as Row).id)
    const accepted = (await one(
      'select answer_loan($1,$2,$3) as r', [mA, loanId, 'accept'])).r as Row
    ok('a loan was agreed', accepted.ok === true, JSON.stringify(accepted))
    eq('with the fee paid', accepted.fee, feeCap)

    /* give him a history worth checking, as the match paths would */
    await c.query(
      `update players set apps=7, senior_apps_total=19, goals=3,
              yellows_season=2, ban_matches=1, ban_since=now(),
              ban_reason='rehearsal',
              bans = jsonb_build_array(jsonb_build_object('matches',1,'why','rehearsal'))
        where id=$1`, [lent])
    const beforeRollback = await one(
      `select club_id, owner_club_id, apps, senior_apps_total, goals,
              yellows_season, ban_matches, bans::text as bans
         from players where id=$1`, [lent])
    eq('he is at the borrowing club', beforeRollback.club_id, B)
    eq('and owned by his parent', beforeRollback.owner_club_id, A)
    const loansBefore = Number(await val('select count(*)::int from loans'))
    /**
     * BY ID, NOT BY COUNT. The first version counted these here and then
     * asserted the same count afterwards -- and failed, correctly: step A of
     * the rollback runs return_loans_at_rollover, which WRITES a loan_return
     * transfer and notifies both clubs. The count legitimately goes up.
     *
     * What "history preserved" means is that nothing already written is
     * LOST, so the ids are what to check.
     */
    const xferIds = (await rows(
      `select id from transfers where transfer_type in ('loan','loan_return')`))
      .map((r) => String(r.id))
    const noteIds = (await rows(
      `select id from notifications where kind like 'loan%'`))
      .map((r) => String(r.id))
    say(`   ${loansBefore} loans row(s), ${xferIds.length} loan transfer(s),`
      + ` ${noteIds.length} loan notice(s) -- recorded by id`)

    /* ============================================================== 4 */
    rule('4. THE COMPLETE ROLLBACK')
    const rbStmts = statementsNoTx(readFileSync(ROLLBACK, 'utf8'))
    const prodStmts = statements(readFileSync(PRODUCTION_BODIES, 'utf8'))
    /* C1 is a comment in the file; this is where its content goes. The
       paste-check in C2 is the next DO block after it, so inserting the
       definitions immediately before that block is exactly the real order. */
    const c2At = rbStmts.findIndex((s) => /still carry 110/.test(s))
    ok('the C2 paste-check is in the file', c2At > 0, `index ${c2At}`)
    const withPaste = [
      ...rbStmts.slice(0, c2At),
      ...prodStmts,
      ...rbStmts.slice(c2At),
    ]
    say(`   ${rbStmts.length} rollback statements + ${prodStmts.length}`
      + ' captured definitions pasted at C1')

    let ran = 0
    let stopped: string | null = null
    for (const s of withPaste) {
      try {
        await c.query(s)
        ran++
      } catch (e) {
        stopped = `${String((e as Error).message).split('\n')[0]}`
        break
      }
    }
    ok(`every statement ran (${ran} of ${withPaste.length})`,
      stopped === null, stopped ?? '')
    if (stopped !== null) {
      say('   stopping here: the rest of the assertions would be meaningless')
      await c.query('rollback')
      say()
      say(`${pass} passed, ${fail} failed`)
      process.exit(1)
    }

    /* ============================================================== 5 */
    rule('5a. THE TEN: DEFINITIONS, OWNERSHIP AND PERMISSIONS')
    for (const name of SPLICED) {
      const want = baseline.get(name)!
      const got = await one(
        `select md5(replace(prosrc, chr(13), '')) as md5_lf,
                pg_get_userbyid(proowner) as owner,
                coalesce(array_to_string(proacl, ' '), 'DEFAULT') as acl,
                oid::regprocedure::text as signature,
                prosecdef as secdef
           from pg_proc
          where proname=$1 and pronamespace='public'::regnamespace`, [name])
      ok(`${name.padEnd(18)} body identical to the captured baseline`,
        got.md5_lf === want.md5_lf,
        `${String(got.md5_lf).slice(0, 12)} vs ${String(want.md5_lf).slice(0, 12)}`)
      ok(`${name.padEnd(18)} owner, ACL, signature and security unchanged`,
        got.owner === want.owner && got.acl === want.acl
        && got.signature === want.signature && got.secdef === want.secdef,
        `${got.owner}/${got.acl} vs ${want.owner}/${want.acl}`)
      ok(`${name.padEnd(18)} mentions no loan object`,
        !/110-|loan_lock|squad_load|owner_club_id|playable\(/.test(
          String(await val('select prosrc from pg_proc where proname=$1'
            + ` and pronamespace='public'::regnamespace`, [name]))))
    }

    rule('5b. NOTHING OF 110 IS LEFT')
    eq('no loan columns on players', await val(
      `select count(*)::int from information_schema.columns
        where table_schema='public' and table_name='players'
          and column_name in ('owner_club_id','loan_until')`), 0)
    eq('no loans table', await val(`select (to_regclass('public.loans') is null)`), true)
    eq('no guard trigger', await val(
      `select count(*)::int from pg_trigger where tgname='players_on_loan_guard'`), 0)
    const left = await rows(
      `select proname from pg_proc
        where pronamespace='public'::regnamespace and proname = any($1::text[])
        order by proname`, [LOAN_FNS])
    eq('none of the loan functions remains', left.length, 0)
    if (left.length > 0) say(`      ${left.map((r) => r.proname).join(', ')}`)
    eq('no loan index', await val(
      `select count(*)::int from pg_indexes
        where schemaname='public' and indexname='players_owner_club_id_idx'`), 0)

    rule('5c. THE HISTORY IS KEPT')
    eq('the loans table was renamed, not dropped', await val(
      `select (to_regclass('public.loans_before_rollback_110') is not null)`), true)
    eq('and holds every row', await val(
      'select count(*)::int from public.loans_before_rollback_110'), loansBefore)
    const kept = await one(
      `select player_name, owner_club_name, borrow_club_name, fee, status
         from public.loans_before_rollback_110 where id=$1`, [loanId])
    ok('with the player and both club names on the row',
      String(kept.player_name ?? '').length > 0
      && String(kept.owner_club_name ?? '').length > 0
      && String(kept.borrow_club_name ?? '').length > 0,
      JSON.stringify(kept))
    eq('and the fee that was paid', kept.fee, feeCap)
    eq('every loan transfer written before the rollback survives', await val(
      `select count(*)::int from transfers where id = any($1::uuid[])`,
      [xferIds]), xferIds.length)
    eq('every loan notice written before the rollback survives', await val(
      `select count(*)::int from notifications where id = any($1::uuid[])`,
      [noteIds]), noteIds.length)
    /* and the return the rollback itself wrote is there too, which is the
       record of him going home */
    const nowXfers = Number(await val(
      `select count(*)::int from transfers
        where transfer_type in ('loan','loan_return')`))
    ok('plus the loan_return step A wrote, so the trail is complete',
      nowXfers > xferIds.length, `${nowXfers} vs ${xferIds.length} before`)
    eq('and a loan_return names the right pair', await val(
      `select count(*)::int from transfers
        where transfer_type='loan_return' and player_id=$1
          and from_club_id=$2 and to_club_id=$3`, [lent, B, A]), 1)

    rule('5d. HIS APPEARANCES AND DISCIPLINE, UNTOUCHED')
    const after = await one(
      `select club_id, apps, senior_apps_total, goals, yellows_season,
              ban_matches, bans::text as bans
         from players where id=$1`, [lent])
    eq('he is back at his own club', after.club_id, A)
    eq('appearances', after.apps, beforeRollback.apps)
    eq('senior appearances', after.senior_apps_total, beforeRollback.senior_apps_total)
    eq('goals', after.goals, beforeRollback.goals)
    eq('yellows this season', after.yellows_season, beforeRollback.yellows_season)
    eq('ban matches', after.ban_matches, beforeRollback.ban_matches)
    eq('and the bans themselves', after.bans, beforeRollback.bans)

    /* ============================================================== 6 */
    rule('6. THE EXISTING PATHS, WORKING AGAIN ON THE RESTORED BODIES')
    /* room and money, and no loan machinery left to help */
    const topUp = async (club: string, target: number) => {
      let n = Number(await val(
        'select count(*)::int from players where club_id=$1', [club]))
      const donors = await rows(
        `select id from players where club_id=$1 and academy_club_id is null
            and position <> 'GK' and coalesce(squad_role,'') <> 'Starting XI'
          order by overall_rating asc limit 30`, [Dd])
      for (const d of donors) {
        if (n >= target) break
        await c.query('update players set club_id=$2 where id=$1', [d.id, club])
        n++
      }
      while (n > target) {
        const out = await val(
          `select id from players where club_id=$1 and academy_club_id is null
              and position <> 'GK' and coalesce(squad_role,'') <> 'Starting XI'
            order by overall_rating asc limit 1`, [club])
        if (!out) break
        await c.query('update players set club_id=$2 where id=$1', [String(out), Dd])
        n--
      }
      return n
    }
    await c.query('update managers set coins=500000 where id = any($1::uuid[])',
      [[mA, mB, mC, mD]])
    await topUp(B, 25)
    await topUp(Cc, 24)

    /* 6a. a straight purchase, through the door the app uses */
    const target1 = await pick(Cc, false)
    const o1 = String(((await one(
      'select make_offer($1,$2,$3) as r', [mB, target1, 1500])).r as Row).id)
    const coinsB0 = Number(await val('select coins from managers where id=$1', [mB]))
    const coinsC0 = Number(await val('select coins from managers where id=$1', [mC]))
    await allows('A PURCHASE completes through respond_offer',
      'select respond_offer($1,$2,$3,$4)', [mC, o1, 'accept', null])
    eq('the man changed clubs', await val(
      'select club_id from players where id=$1', [target1]), B)
    eq('the buyer paid once', await val(
      'select coins from managers where id=$1', [mB]), coinsB0 - 1500)
    eq('the seller was paid once', await val(
      'select coins from managers where id=$1', [mC]), coinsC0 + 1500)

    /* 6b. a counter, then the payment */
    const target2 = await pick(Cc, false)
    const o2 = String(((await one(
      'select make_offer($1,$2,$3) as r', [mB, target2, 1000])).r as Row).id)
    const countered = (await one('select respond_offer($1,$2,$3,$4) as r',
      [mC, o2, 'counter', 2500])).r as Row
    eq('the seller countered', countered.status, 'countered')
    await allows('A COUNTER-PAYMENT completes',
      'select respond_offer($1,$2,$3,$4)', [mB, o2, 'pay', null])
    eq('and that man moved too', await val(
      'select club_id from players where id=$1', [target2]), B)

    /* 6c. a one-for-one swap */
    const theirs = await pick(Cc, false)
    const ours = await pick(B, false)
    const o3 = String(await val(
      `insert into offers (player_id, from_club_id, to_club_id, fee, swap_player_id)
       values ($1,$2,$3,0,$4) returning id`, [theirs, B, Cc, ours]))
    await allows('A SWAP completes', 'select complete_offer($1)', [o3])
    eq('their man came', await val(
      'select club_id from players where id=$1', [theirs]), B)
    eq('and ours went', await val(
      'select club_id from players where id=$1', [ours]), Cc)

    /* 6d. a takeover */
    const sq = JSON.stringify(Array.from({ length: 25 }, (_, i) => ({
      name: `Rehearsal ${i}`, age: 24, position: i < 3 ? 'GK' : 'CM',
      overall_rating: 60, potential_rating: 70, squad_role: 'Reserve',
    })))
    await c.query('update clubs set squad_selected_at = null where id=$1', [Dd])
    await allows('A TAKEOVER completes', 'select replace_squad($1,$2::jsonb)', [Dd, sq])
    eq('and the club has exactly the new 25', await val(
      'select count(*)::int from players where club_id=$1', [Dd]), 25)

    rule('6e. AND THE ONE BEHAVIOUR ONLY A PRE-110 BODY HAS')
    /**
     * 110 gave complete_offer a 28-player ceiling it had never had. If the
     * right body went back, a purchase that takes a squad PAST 28 completes
     * again -- and if the wrong body went back, it is refused with
     * SQUAD_FULL. Nothing else in this rehearsal distinguishes the two as
     * sharply: it is a behaviour the restored code must have and the
     * migrated code cannot.
     */
    const at28 = await topUp(B, 28)
    eq('the buyer is at 28', at28, 28)
    const target4 = await pick(Cc, false)
    const o4 = String(((await one(
      'select make_offer($1,$2,$3) as r', [mB, target4, 500])).r as Row).id)
    const went = await allows(
      'a purchase taking the squad PAST 28 completes, as it did before 110',
      'select respond_offer($1,$2,$3,$4)', [mC, o4, 'accept', null])
    if (went) {
      eq('and the squad really is 29', await val(
        'select count(*)::int from players where club_id=$1', [B]), 29)
    }
    say('   (under 110 this is SQUAD_FULL. Completing is the proof that the')
    say('   body which went back is production\'s, not the migrated one.)')

    say()
    say('   rolling the whole rehearsal back now')
    await c.query('rollback')

    /* ============================================================== 7 */
    rule('7. AND THE BENCH IS AS IT WAS')
    for (const [label, sql] of [
      ['loans table', `select (to_regclass('public.loans') is not null) as x`],
      ['renamed table gone',
        `select (to_regclass('public.loans_before_rollback_110') is null) as x`],
      ['owner_club_id', `select count(*)::int as x from information_schema.columns
         where table_schema='public' and table_name='players'
           and column_name='owner_club_id'`],
      ['the guard', `select count(*)::int as x from pg_trigger
         where tgname='players_on_loan_guard'`],
      ['answer_loan', `select count(*)::int as x from pg_proc
         where proname='answer_loan' and pronamespace='public'::regnamespace`],
      ['110 markers', `select count(*)::int as x from pg_proc
         where pronamespace='public'::regnamespace and prosrc like '%/* 110-%'`],
    ] as [string, string][]) {
      say(`   ${label.padEnd(22)} ${JSON.stringify(await val(sql))}`)
    }
    const win = String(await val(
      `select pg_get_functiondef(oid) from pg_proc
        where proname='transfer_window_open' and pronamespace='public'::regnamespace`))
    ok('the transfer window rule is the real one again',
      /transfer_window_open_at/.test(win) && !/select\s+true/i.test(win))

    say()
    say(`${pass} passed, ${fail} failed`)
    process.exit(fail === 0 ? 0 : 1)
  } finally {
    try { await c.query('rollback') } catch { /* nothing open */ }
    await c.end()
  }
}
main().catch((e) => {
  console.error('FAILED:', e.message ?? e, '\n', (e as Error).stack)
  process.exit(1)
})
