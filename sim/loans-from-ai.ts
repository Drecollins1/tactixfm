/**
 * Tactix FM — a computer club answers a loan request (migration 111).
 *
 *   npx --yes tsx sim/loans-from-ai.ts
 *
 * Bench only. EVERYTHING HERE RUNS INSIDE ONE TRANSACTION THAT ROLLS BACK,
 * including the `create or replace` of transfer_window_open -- DDL is
 * transactional in Postgres, which is what the whole 110 rehearsal rested on.
 * So this harness needs no journal and no capture: nothing it does is ever
 * committed, and the last assertion reads the bench back to prove it.
 *
 * The concurrency cases are NOT here. A race needs two connections and
 * therefore committed state, so they live in sim/loans.ts's committing phase
 * beside the respond_offer deadlock, where the capture and the restore
 * already exist -- and they are staged through propose_loan, the entry point
 * the application actually calls. A lock test that starts its transaction
 * past the entry point starts it past the cycle.
 *
 * WHAT IS ASSERTED HERE: the decision itself. Which players a computer club
 * will lend, what it wants for them, what it refuses and why, that a refusal
 * moves nothing, that an acceptance moves exactly what it should, and that a
 * club taken over mid-request is left for its new manager.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

type Row = Record<string, unknown>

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
const say = (s: string) => console.log(s)
const rule = (s: string) => console.log(`\n-- ${s} ${'-'.repeat(Math.max(0, 58 - s.length))}`)
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, String(got) === String(want), `got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)

async function val(c: Client, sql: string, p: unknown[] = []): Promise<unknown> {
  const r = await c.query(sql, p)
  const row = r.rows[0] as Row | undefined
  return row ? Object.values(row)[0] : null
}
async function one(c: Client, sql: string, p: unknown[] = []): Promise<Row> {
  return ((await c.query(sql, p)).rows[0] ?? {}) as Row
}
/** run it, keep whatever it did, and hand back the error message if it threw */
async function tryIt(c: Client, sql: string, p: unknown[] = []): Promise<string> {
  await c.query('savepoint t')
  try {
    await c.query(sql, p)
    await c.query('release savepoint t')
    return ''
  } catch (e) {
    await c.query('rollback to savepoint t')
    return String((e as Error).message ?? e).split('\n')[0]
  }
}
/** ask for a loan and hand back what the computer club said, without keeping it */
async function ask(c: Client, mgr: string, player: string, fee: number): Promise<Row> {
  await c.query('savepoint a')
  try {
    const r = await one(c, 'select propose_loan($1,$2,$3) as r', [mgr, player, fee])
    await c.query('rollback to savepoint a')
    return (r.r ?? {}) as Row
  } catch (e) {
    await c.query('rollback to savepoint a')
    return { error: String((e as Error).message ?? e).split('\n')[0] }
  }
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '120s'`)

    const before = {
      loans: await val(c, 'select count(*)::int from loans'),
      onLoan: await val(c, 'select count(*)::int from players where owner_club_id is not null'),
      coins: await val(c, 'select coalesce(sum(coins),0)::int from managers'),
      transfers: await val(c, `select count(*)::int from transfers where transfer_type='loan'`),
      window: await val(c, `select md5(prosrc) from pg_proc
                             where proname='transfer_window_open'
                               and pronamespace='public'::regnamespace`),
    }

    await c.query('begin')
    try {
      /* ------------------------------------------------------------ set up */
      await c.query(
        `create or replace function public.transfer_window_open() returns boolean
           language sql stable set search_path to 'public' as $f$ select true $f$`)
      await c.query(`update matches set status='completed' where status in ('live','in_progress')`)

      const clubs = (await c.query(
        `select c.id, c.name,
                (select count(*) from players p
                  where p.club_id = c.id and p.academy_club_id is null)::int as n
           from clubs c order by n desc limit 4`)).rows as Row[]
      const mgrs = (await c.query('select id from managers order by id limit 3')).rows as Row[]
      if (clubs.length < 3 || mgrs.length < 2) throw new Error('the bench has too little to stage')

      const AI = String(clubs[0].id)      // the computer club that owns him
      const B = String(clubs[1].id)       // the manager asking
      const C = String(clubs[2].id)       // a third, for the pair rule
      const mB = String(mgrs[0].id)
      const mC = String(mgrs[1].id)

      await c.query('update clubs set claimed_by = null')
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [B, mB])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`, [C, mC])
      await c.query(`update clubs set selected_formation='4-4-2' where id=$1`, [AI])
      await c.query('update managers set coins = 500000')
      /* the computer club's squad, in a known state */
      await c.query(
        `update players set injured_for=0, ban_matches=0, not_for_sale=false,
                            no_fee=false, owner_club_id=null, loan_until=null
          where club_id=$1`, [AI])

      say(`   lender  ${String(clubs[0].name)} (computer, ${clubs[0].n} men)`)
      say(`   asking  ${String(clubs[1].name)} (managed)`)

      /* a reserve outfielder of a well-stocked line, to be the subject */
      const him = await one(c,
        `select p.id, p.name, p.position, p.overall_rating, p.age,
                public.position_line(p.position) as line,
                public.loan_fee_cap(p.overall_rating, p.age)::int as cap,
                public.loan_min_fee(p.overall_rating, p.age)::int as min
           from players p
          where p.club_id=$1 and p.academy_club_id is null
            and p.position <> 'GK'
            and (select count(*) from players q
                  where q.club_id=$1 and public.position_line(q.position)
                        = public.position_line(p.position)) >= 7
          order by p.overall_rating asc limit 1`, [AI])
      const man = String(him.id)
      const cap = Number(him.cap)
      const min = Number(him.min)
      await c.query(`update players set squad_role='Reserve' where id=$1`, [man])
      say(`   him     ${String(him.name)} ${String(him.position)} `
        + `rated ${String(him.overall_rating)} -- cap ${cap}, minimum ${min}`)

      /* ======================================================= THE FEE */
      rule('WHAT IT WANTS FOR HIM')
      ok('the minimum is half the cap, rounded up to 500, never above it',
        min === Math.min(Math.ceil(cap / 2 / 500) * 500, cap), `${min} from cap ${cap}`)

      let r = await ask(c, mB, man, min)
      eq('at the minimum, it lends him', r.status, 'accepted')
      r = await ask(c, mB, man, min - 500 < 0 ? 0 : min - 500)
      eq('500 under the minimum, it does not', r.status, 'refused')
      ok('and it says what it wants', /would want/.test(String(r.why ?? '')) || min === 0,
        String(r.why))
      r = await ask(c, mB, man, cap)
      eq('at the cap, it lends him', r.status, 'accepted')
      r = await ask(c, mB, man, cap + 500)
      ok('above the cap, the rules refuse before it is ever asked',
        /FEE_TOO_HIGH/.test(String(r.error)), JSON.stringify(r))

      rule('FREE')
      r = await ask(c, mB, man, 0)
      eq('for nothing, it refuses', r.status, 'refused')
      await c.query('update players set no_fee=true where id=$1', [man])
      r = await ask(c, mB, man, 0)
      eq('unless the game already values him at nothing', r.status, 'accepted')
      await c.query('update players set no_fee=false where id=$1', [man])

      /* ================================================ WHO IT WILL LEND */
      rule('WHO IT WILL NOT LEND')
      await c.query(`update players set squad_role='Starting XI' where id=$1`, [man])
      r = await ask(c, mB, man, cap)
      eq('not a man in its eleven', r.status, 'refused')
      ok('and it says so', /first eleven/.test(String(r.why)), String(r.why))
      await c.query(`update players set squad_role='Reserve' where id=$1`, [man])

      await c.query(`update players set injured_for=3 where id=$1`, [man])
      r = await ask(c, mB, man, cap)
      eq('not a man who is hurt', r.status, 'refused')
      await c.query(`update players set injured_for=0 where id=$1`, [man])

      await c.query(`update players set not_for_sale=true where id=$1`, [man])
      r = await ask(c, mB, man, cap)
      ok('not a man it has marked unavailable',
        r.status === 'refused' || /NOT_FOR_SALE/.test(String(r.error)), JSON.stringify(r))
      await c.query(`update players set not_for_sale=false where id=$1`, [man])

      /* ===================================================== THE COVER */
      rule('THE COVER IT KEEPS -- its own shape, its own eligible men')
      const line = String(him.line)
      const need = Number(await val(c, `select public.line_need('4-4-2',$1)`, [line]))
      const fitNow = Number(await val(c,
        `select count(*)::int from players
          where club_id=$1 and id<>$2 and owner_club_id is null
            and academy_club_id is null and coalesce(injured_for,0)=0
            and coalesce(ban_matches,0)=0 and public.position_line(position)=$3`,
        [AI, man, line]))
      say(`   his line is ${line}: 4-4-2 wants ${need}, ${fitNow} others are fit`)
      ok('with cover to spare, it lends him',
        String((await ask(c, mB, man, cap)).status) === 'accepted')

      /* hurt everyone on his line but `need - 1` of them */
      const others = (await c.query(
        `select id from players
          where club_id=$1 and id<>$2 and owner_club_id is null
            and academy_club_id is null and public.position_line(position)=$3
          order by id`, [AI, man, line])).rows.map((x) => String((x as Row).id))
      const keep = others.slice(0, Math.max(0, need - 1))
      await c.query(`update players set injured_for=2 where club_id=$1
                      and public.position_line(position)=$3 and id<>$2 and id <> all($4::uuid[])`,
        [AI, man, line, keep])
      r = await ask(c, mB, man, cap)
      eq('one short of its shape, it keeps him', r.status, 'refused')
      ok('and says why', /cover his position/.test(String(r.why)), String(r.why))

      /* the same squad, but the shortfall is a SUSPENSION rather than an injury */
      await c.query(`update players set injured_for=0, ban_matches=1
                      where club_id=$1 and public.position_line(position)=$3
                        and id<>$2 and id <> all($4::uuid[])`, [AI, man, line, keep])
      r = await ask(c, mB, man, cap)
      eq('a ban counts the same as an injury', r.status, 'refused')

      /**
       * AND HE IS NOT SUBTRACTED TWICE. Ola, 22 Nov: "do not blindly subtract
       * one if he was already unavailable." Make HIM the suspended one and
       * give the line exactly what the shape needs: the others cover the
       * shape without him, so there is nothing to lose by lending him -- and
       * a rule written as `count - 1` would refuse.
       */
      await c.query(`update players set injured_for=0, ban_matches=0
                      where club_id=$1 and public.position_line(position)=$2`, [AI, line])
      const spare = others.slice(need)      // beyond what the shape needs
      await c.query(`update players set injured_for=4 where id = any($1::uuid[])`, [spare])
      await c.query(`update players set ban_matches=2 where id=$1`, [man])
      const fitLeft = Number(await val(c,
        `select count(*)::int from players
          where club_id=$1 and id<>$2 and owner_club_id is null
            and academy_club_id is null and coalesce(injured_for,0)=0
            and coalesce(ban_matches,0)=0 and public.position_line(position)=$3`,
        [AI, man, line]))
      eq('the line has exactly what the shape wants, without him', fitLeft, need)
      r = await ask(c, mB, man, cap)
      eq('a suspended man costs the club nothing, so it lends him', r.status, 'accepted')
      await c.query(`update players set injured_for=0, ban_matches=0 where club_id=$1`, [AI])

      /* the shape is the club's own, not a constant */
      rule('THE SHAPE IS THE CLUB\'S OWN')
      for (const [f, want] of [['4-3-3', 3], ['3-5-2', 5], ['5-3-2', 3], ['4-2-3-1', 5]] as const) {
        eq(`${f} wants ${want} in midfield`,
          await val(c, `select public.line_need($1,'MID')`, [f]), want)
      }
      eq('and every shape wants one keeper',
        await val(c, `select public.line_need('3-5-2','GK')`), 1)

      /* ================================================== THE TAKEOVER */
      rule('A CLUB TAKEN OVER MID-REQUEST')
      const held = await one(c,
        `insert into loans (player_id, owner_club_id, borrow_club_id, season_id, fee, expires_at)
         values ($1,$2,$3,(select id from seasons where is_active limit 1),$4,
                 now() + interval '1 hour') returning id`, [man, AI, B, cap])
      await c.query(`update clubs set claimed_by=$2 where id=$1`,
        [AI, String(mgrs[2]?.id ?? mC)])
      const taken = await one(c, 'select decide_loan_ai($1) as r', [String(held.id)])
      eq('it is not decided on the new manager\'s behalf',
        (taken.r as Row).status, 'pending')
      eq('and the row is still pending',
        await val(c, 'select status from loans where id=$1', [String(held.id)]), 'pending')
      eq('and he has been told',
        await val(c, `select count(*)::int from notifications
                       where subject_id=$1 and kind='loan_proposed'`, [String(held.id)]), 1)
      await c.query(`update clubs set claimed_by=null where id=$1`, [AI])
      await c.query('delete from loans where id=$1', [String(held.id)])
      await c.query('delete from notifications where subject_id=$1', [String(held.id)])

      /* =================================================== WHAT MOVES */
      rule('A REFUSAL MOVES NOTHING, AN ACCEPTANCE MOVES EXACTLY ENOUGH')
      const purseBefore = Number(await val(c, 'select coins from managers where id=$1', [mB]))
      /* the total INSIDE the transaction, where every manager was given
         500,000 -- not the bench's real total, which this test never sees */
      const allCoins = Number(await val(c, 'select coalesce(sum(coins),0)::int from managers'))
      await c.query('savepoint refuse')
      const refused = await one(c, 'select propose_loan($1,$2,0) as r', [mB, man])
      const rf = refused.r as Row
      eq('refused', rf.status, 'refused')
      eq('no coins moved',
        await val(c, 'select coins from managers where id=$1', [mB]), purseBefore)
      eq('he did not move',
        await val(c, 'select club_id from players where id=$1', [man]), AI)
      eq('nobody is on loan',
        await val(c, 'select count(*)::int from players where owner_club_id is not null'), 0)
      eq('and no loan transfer was written',
        await val(c, `select count(*)::int from transfers
                       where player_id=$1 and transfer_type='loan'`, [man]), 0)
      eq('the reason is kept on the row, for when the screen is reopened',
        await val(c, `select decision_note is not null from loans where id=$1`,
          [String(rf.id)]), true)
      await c.query('rollback to savepoint refuse')

      await c.query('savepoint accept')
      const taking = await one(c, 'select propose_loan($1,$2,$3) as r', [mB, man, min])
      const ac = taking.r as Row
      eq('accepted', ac.status, 'accepted')
      eq('the borrower paid', await val(c, 'select coins from managers where id=$1', [mB]),
        purseBefore - min)
      eq('he is at the borrowing club now',
        await val(c, 'select club_id from players where id=$1', [man]), B)
      eq('owned by the computer club',
        await val(c, 'select owner_club_id from players where id=$1', [man]), AI)
      eq('a loan transfer is in the history',
        await val(c, `select count(*)::int from transfers
                       where player_id=$1 and transfer_type='loan'`, [man]), 1)
      eq('and the fee on it is the fee paid',
        await val(c, `select price from transfers
                       where player_id=$1 and transfer_type='loan'`, [man]), min)
      eq('he comes home at 22:00 WAT on a Sunday',
        await val(c, `select to_char(loan_until at time zone 'Africa/Lagos','Dy HH24:MI')
                        from players where id=$1`, [man]), 'Sun 22:00')
      eq('the borrower was told',
        await val(c, `select count(*)::int from notifications
                       where club_id=$1 and kind='loan_accepted'`, [B]), 1)

      /**
       * THE COINS LEFT THE GAME. There is no manager at a computer club to
       * credit, exactly as complete_offer has always had it when a manager
       * buys from one. Asserted rather than assumed, because the alternative
       * -- minting them into nobody's purse -- would be invisible until the
       * economy drifted.
       */
      eq('and the coins left the game rather than landing anywhere',
        await val(c, 'select coalesce(sum(coins),0)::int from managers'),
        allCoins - min)
      await c.query('rollback to savepoint accept')

      /* ===================================================== CAPACITY */
      rule('CAPACITY, UNCHANGED BY 111')
      await c.query('savepoint cap')
      const fill = Number(await val(c,
        `select 28 - public.squad_load($1)::int`, [B]))
      if (fill > 0) {
        await c.query(
          `insert into players (name, age, position, overall_rating, potential_rating,
                                club_id, squad_role)
           select 'Filler ' || g, 24, 'CM', 50, 50, $1, 'Reserve'
             from generate_series(1,$2) g`, [B, fill])
      }
      eq(`the borrower is at 28`, await val(c, `select public.squad_load($1)::int`, [B]), 28)
      eq('a full squad cannot borrow',
        (await ask(c, mB, man, cap)).error?.toString().includes('SQUAD_FULL'), true)
      await c.query('rollback to savepoint cap')

      await c.query('savepoint pair')
      await c.query('select propose_loan($1,$2,$3)', [mB, man, min])
      const second = await one(c,
        `select id from players where club_id=$1 and id<>$2 and squad_role='Reserve'
           and academy_club_id is null limit 1`, [AI, man])
      if (second.id) {
        const again = await ask(c, mB, String(second.id), cap)
        ok('one agreement with that club a season, computer or not',
          /PAIR_USED/.test(String(again.error)), JSON.stringify(again))
      } else { say('   (skipped: no second reserve to ask for)') }
      await c.query('rollback to savepoint pair')

    } finally {
      await c.query('rollback')
    }

    /* ======================================================== THE BENCH */
    rule('AND THE BENCH IS AS IT WAS')
    eq('loans', await val(c, 'select count(*)::int from loans'), before.loans)
    eq('players on loan',
      await val(c, 'select count(*)::int from players where owner_club_id is not null'),
      before.onLoan)
    eq('coins', await val(c, 'select coalesce(sum(coins),0)::int from managers'), before.coins)
    eq('loan transfers',
      await val(c, `select count(*)::int from transfers where transfer_type='loan'`),
      before.transfers)
    eq('and transfer_window_open is the real one again',
      await val(c, `select md5(prosrc) from pg_proc where proname='transfer_window_open'
                     and pronamespace='public'::regnamespace`), before.window)
  } finally {
    await c.end()
  }
  say(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
