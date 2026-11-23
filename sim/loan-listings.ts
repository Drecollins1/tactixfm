/**
 * Tactix FM — the loan list, put to the bench  (112)
 *
 *   npx --yes tsx sim/loan-listings.ts
 *
 * THE BENCH ONLY. The address is checked before a client is built and the
 * cluster is asked which it is before the first statement.
 *
 * HOW THE STAGING IS RESTORED: there is nothing to restore. MIGRATION 112
 * ITSELF is applied inside the one transaction, together with the claimed
 * clubs, the coins, the open window, the listings, the loans and the
 * notifications -- and the whole of it is rolled back whether the run passes
 * or fails. DDL is transactional in Postgres, which is what makes that
 * possible and is the same reason sim/loans.ts can replace
 * transfer_window_open() for the length of a test.
 *
 * SO A PASS HERE DOES NOT MEAN THE BENCH NOW HAS 112. It means 112 applies
 * cleanly to the bench as it stands and does what it says once applied.
 *
 * EVERY EXPECTED REFUSAL IS WRAPPED IN A SAVEPOINT. A failed statement
 * poisons a Postgres transaction, so a test that proves a refusal has to be
 * able to carry on afterwards.
 *
 * WHAT IS BEING PROVED, in one sentence each:
 *
 *   A listing is a willingness and nothing else. Only its owner can place
 *   it. It gates nothing -- an unlisted man is exactly as requestable. It
 *   never clears not_for_sale and never gets round it. It disappears the
 *   moment the man stops being that club's to lend. Taking it down cancels
 *   no request. And acceptance still re-checks every rule for itself, so no
 *   loan has ever depended on a listing being there.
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
const val = async (c: Client, sql: string, p: unknown[] = []): Promise<unknown> =>
  Object.values(await one(c, sql, p))[0]

/** a statement that MUST raise, proved without poisoning the transaction */
async function refuses(
  c: Client, name: string, code: string, sql: string, p: unknown[] = [],
) {
  await c.query('savepoint s')
  try {
    await c.query(sql, p)
    await c.query('rollback to savepoint s')
    ok(name, false, 'it was allowed')
  } catch (e) {
    await c.query('rollback to savepoint s')
    const m = String((e as Error).message ?? e)
    ok(name, m.includes(code), `raised ${m.split('\n')[0]}, wanted ${code}`)
  }
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await c.query(`set statement_timeout = '60s'`)
  await c.query(`set idle_in_transaction_session_timeout = '120s'`)
  try {
    await requireBenchServer(c, ref)
    say('\nTHE LOAN LIST, ON THE BENCH  (112)')

    await c.query('begin')
    try {
      /* ================================================================ A */
      rule('A. 112 APPLIES, AND ADDS WHAT IT SAYS')

      /**
       * APPLIED AS ONE STATEMENT, exactly as Ola would run it in the SQL
       * editor. node-postgres sends a multi-statement string in simple query
       * mode, which is what the editor does too -- so a file that passes here
       * is a file that pastes.
       */
      const sql = readFileSync(
        'supabase/migrations/112_a_player_can_be_put_on_the_loan_list.sql', 'utf8')
      await c.query(sql)
      ok('the whole file ran without raising', true)

      eq('players.loan_listed is a NOT NULL boolean', await val(c,
        `select data_type || ' ' || is_nullable from information_schema.columns
          where table_schema='public' and table_name='players'
            and column_name='loan_listed'`), 'boolean NO')
      eq('players.loan_listed_at exists', await val(c,
        `select count(*)::int from information_schema.columns
          where table_schema='public' and table_name='players'
            and column_name='loan_listed_at'`), 1)
      /**
       * NOT "nobody is listed": sim/loan-listings-e2e.ts leaves an advert
       * standing on the bench on purpose, so the browser walk has something
       * to walk. The starting point is recorded rather than demanded --
       * every count below is measured against what this run stages.
       */
      say(`   adverts already on the bench: ${await val(c,
        'select count(*)::int from players where loan_listed')}`)

      for (const fn of ['loan_listing_state', 'set_loan_listed']) {
        eq(`${fn} is there`, await val(c,
          `select count(*)::int from pg_proc
            where proname=$1 and pronamespace='public'::regnamespace`, [fn]), 1)
      }
      for (const tg of ['players_loan_listing_clears', 'clubs_manager_clears_listings']) {
        eq(`trigger ${tg} is there`, await val(c,
          `select count(*)::int from pg_trigger where tgname=$1 and not tgisinternal`,
          [tg]), 1)
      }

      /**
       * AND NEITHER IS REACHABLE FROM A BROWSER. set_loan_listed takes the
       * manager's id as an argument, so a copy `authenticated` could execute
       * would let any signed-in manager pass somebody else's and advertise
       * another club's player.
       */
      for (const fn of ['loan_listing_state', 'set_loan_listed']) {
        const acl = String(await val(c,
          `select coalesce(array_to_string(proacl,' '),'(default)') from pg_proc
            where proname=$1 and pronamespace='public'::regnamespace`, [fn]))
        ok(`${fn} is service_role only`,
          acl !== '(default)' && !acl.includes('anon=') && !acl.includes('authenticated='),
          acl)
      }

      /**
       * THE WHOLE POINT, ASSERTED AGAINST THE INSTALLED BODIES: no loan
       * function reads the new column. If propose_loan or loan_accept ever
       * consulted it, a listing would have become a GATE and every unlisted
       * player in the game would have quietly stopped being requestable.
       */
      for (const fn of ['propose_loan', 'answer_loan', 'loan_accept',
        'decide_loan_ai', 'loan_close', 'set_not_for_sale']) {
        eq(`${fn} does not read loan_listed`, await val(c,
          `select count(*)::int from pg_proc
            where proname=$1 and pronamespace='public'::regnamespace
              and position('loan_listed' in prosrc) > 0`, [fn]), 0)
      }
      /**
       * AND THE LOCK IS TAKEN BEFORE THE OWNERSHIP IS CHECKED, read off the
       * installed body. That order is the whole of the race: if a sale or a
       * loan commits first, the `for update` waits for it and the comparison
       * that follows sees the man at his new club and says NOT_YOURS --
       * rather than leaving an advert on a player who has gone. 108 made the
       * same decision in set_not_for_sale and says so in the same words.
       */
      {
        const body = String(await val(c,
          `select prosrc from pg_proc
            where proname='set_loan_listed' and pronamespace='public'::regnamespace`))
        const lock = body.indexOf('for update')
        const check = body.indexOf('club_id is distinct from')
        ok('set_loan_listed locks the player before comparing his club',
          lock > 0 && check > lock, `lock at ${lock}, check at ${check}`)
      }

      /* and 110 is intact, which is 112's own proof block said again here */
      eq('110 still carries its ten markers', await val(c,
        `select count(*)::int from pg_proc
          where pronamespace='public'::regnamespace and prosrc like '%/* 110-%'`), 10)

      /* ================================================================ B */
      rule('B. STAGING (inside the same transaction, rolled back with it)')

      await c.query(
        `create or replace function public.transfer_window_open() returns boolean
           language sql stable set search_path to 'public' as $f$ select true $f$`)
      eq('the window is open for the test', await val(c, 'select transfer_window_open()'), true)

      const clubs = (await c.query(
        `select c.id, c.name,
                (select count(*) from players p
                  where p.club_id = c.id and p.academy_club_id is null) as n,
                (select count(*) from players p
                  where p.club_id = c.id and p.position='GK') as gk
           from clubs c
          order by n desc limit 4`)).rows as Row[]
      const mgrs = (await c.query('select id from managers order by id limit 4')).rows as Row[]
      if (clubs.length < 3 || mgrs.length < 3) throw new Error('the bench has too little to stage')

      const A = String(clubs[0].id)   // the owner, who advertises
      const B = String(clubs[1].id)   // the borrower, who goes looking
      const D = String(clubs[2].id)   // a third, for the "not your player" test
      const mA = String(mgrs[0].id)
      const mB = String(mgrs[1].id)
      const mD = String(mgrs[2].id)

      await c.query('update clubs set claimed_by = null')
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now(),
                            league_tier='Bronze' where id=$1`, [A, mA])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now(),
                            league_tier='Elite'  where id=$1`, [B, mB])
      await c.query(`update clubs set claimed_by=$2, squad_selected_at=now(),
                            league_tier='Silver' where id=$1`, [D, mD])
      await c.query('update managers set coins = 500000')
      await c.query(`update matches set status='completed' where status in ('live','in_progress')`)

      say(`   owner    ${String(clubs[0].name)} (Bronze)  ${clubs[0].n} men`)
      say(`   borrower ${String(clubs[1].name)} (Elite)`)

      const pick = async (club: string, where = '') => String(await val(c,
        `select id from players
          where club_id=$1 and academy_club_id is null and position <> 'GK'
            and owner_club_id is null
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false ${where}
          order by overall_rating desc limit 1`, [club]))
      const man = await pick(A)
      const other = await pick(A, `and id <> '${man}'`)
      const theirs = await pick(D)

      /**
       * ONE AGREEMENT PER PAIR PER SEASON IS REAL, AND THIS IS NOT A WAY
       * ROUND IT.
       *
       * propose_loan refuses PAIR_USED when the two clubs already have an
       * agreement `where season_id = <the active season>`. The bench has
       * FOUR managers, so there are four clubs that can hold a loan at all
       * and six pairs between them -- and the scenarios below need more
       * accepted loans than that, because each one needs its own.
       *
       * So the harness's FINISHED agreements are moved off the active
       * season, which is exactly what the next rollover would do to them. A
       * pending request is never touched, the rule is never edited, and
       * sim/loans.ts is where PAIR_USED itself is proved to fire. The whole
       * transaction rolls back regardless.
       */
      const freePairs = () => c.query(
        `update loans set season_id = null where status <> 'pending'`)

      /* ================================================================ C */
      rule('C. ONLY THE OWNING MANAGER MAY ADVERTISE HIM')

      const put = (mgr: string, player: string, on: boolean) =>
        one(c, 'select set_loan_listed($1,$2,$3) as r', [mgr, player, on])

      {
        const r = (await put(mA, man, true)).r as Row
        ok('his own manager can put him up', r.ok === true, JSON.stringify(r))
        eq('and is told the advert is live', r.state, 'listed')
        eq('the flag is set', await val(c,
          'select loan_listed from players where id=$1', [man]), true)
        eq('and stamped', await val(c,
          'select loan_listed_at is not null from players where id=$1', [man]), true)
      }

      await refuses(c, 'another manager cannot advertise him', 'NOT_YOURS',
        'select set_loan_listed($1,$2,$3)', [mB, man, true])
      await refuses(c, 'nor can a manager advertise a third club\'s player', 'NOT_YOURS',
        'select set_loan_listed($1,$2,$3)', [mA, theirs, true])
      await refuses(c, 'a manager with no club is refused', 'NO_CLUB',
        'select set_loan_listed($1,$2,$3)',
        ['00000000-0000-0000-0000-000000000000', man, true])
      await refuses(c, 'and so is a player who does not exist', 'NO_PLAYER',
        'select set_loan_listed($1,$2,$3)',
        [mA, '00000000-0000-0000-0000-000000000000', true])

      /**
       * AN ACADEMY BOY HAS NO LOAN TO ADVERTISE. propose_loan raises
       * NOT_A_SENIOR for him and 104 hides him from every club but his own.
       *
       * STAGED, because the bench has no prospects today -- and staged by
       * copying a real player's row rather than by inventing one, so every
       * column the game relies on is a value the game itself produced.
       */
      {
        await c.query('savepoint boy')
        let boy: string | null = null
        try {
          boy = String(await val(c,
            `insert into players (academy_club_id, name, age, position,
                                  overall_rating, potential_rating, squad_role)
             select $1, 'Test Prospect', 16, p.position, p.overall_rating,
                    p.potential_rating, 'Reserve'
               from players p where p.id = $2
             returning id`, [A, man]))
          await c.query('release savepoint boy')
        } catch (e) {
          await c.query('rollback to savepoint boy')
          boy = null
          say(`   (could not stage a prospect: ${String((e as Error).message).split('\n')[0]})`)
        }
        if (boy) {
          eq('the prospect is in the academy and at no club', await val(c,
            'select club_id is null from players where id=$1', [boy]), true)
          await refuses(c, 'an academy boy cannot be advertised', 'NOT_A_SENIOR',
            'select set_loan_listed($1,$2,$3)', [mA, boy, true])
          eq('and loan_listing_state calls him a prospect', await val(c,
            'select loan_listing_state($1)', [boy]), 'prospect')
        }
      }

      /* ================================================================ D */
      rule('D. A BORROWER CANNOT ADVERTISE SOMEBODY ELSE\'S PLAYER')

      /**
       * Staged through the real path -- propose_loan then answer_loan -- and
       * not by writing owner_club_id by hand, because players_on_loan_guard
       * would refuse the hand-written version and a test that worked round
       * the guard would not be testing the game.
       */
      {
        const lent = await pick(A, `and id <> '${man}' and id <> '${other}'`)
        const p = (await one(c, 'select propose_loan($1,$2,$3) as r',
          [mB, lent, 0])).r as Row
        ok('a loan is staged', p.ok === true, JSON.stringify(p))
        const a = (await one(c, 'select answer_loan($1,$2,$3) as r',
          [mA, String(p.id), 'accept'])).r as Row
        eq('and accepted', a.status, 'accepted')
        eq('he is at the borrower now', await val(c,
          'select club_id from players where id=$1', [lent]), B)

        await refuses(c, 'the BORROWER cannot advertise him', 'ON_LOAN',
          'select set_loan_listed($1,$2,$3)', [mB, lent, true])
        /* and neither can the owner, who no longer has him to lend on */
        await refuses(c, 'nor can the owner, while he is away', 'NOT_YOURS',
          'select set_loan_listed($1,$2,$3)', [mA, lent, true])
        eq('loan_listing_state calls him away', await val(c,
          'select loan_listing_state($1)', [lent]), 'away')

        /* put him back for the sections below */
        const back = await val(c,
          `select id from loans where player_id=$1 and status='accepted'`, [lent])
        await c.query('select return_loan_early($1,$2)', [mB, String(back)])
        eq('and he goes home again', await val(c,
          'select club_id from players where id=$1', [lent]), A)
      }
      await freePairs()

      /* ================================================================ E */
      rule('E. A LISTING GATES NOTHING: AN UNLISTED MAN IS AS REQUESTABLE')

      eq('the other man is not advertised', await val(c,
        'select loan_listed from players where id=$1', [other]), false)
      eq('and the state says so', await val(c,
        'select loan_listing_state($1)', [other]), 'unlisted')
      {
        const p = (await one(c, 'select propose_loan($1,$2,$3) as r',
          [mB, other, 0])).r as Row
        ok('he can still be asked for, exactly as before 112',
          p.ok === true, JSON.stringify(p))
        await c.query('select answer_loan($1,$2,$3)', [mB, String(p.id), 'withdraw'])
      }

      /* ================================================================ F */
      rule('F. NOT FOR SALE IS NEITHER CLEARED NOR GOT ROUND')

      {
        await c.query('select set_not_for_sale($1,$2,$3)', [mA, man, true])
        eq('he is marked', await val(c,
          'select not_for_sale from players where id=$1', [man]), true)
        eq('his advert is still placed', await val(c,
          'select loan_listed from players where id=$1', [man]), true)
        eq('but it is DORMANT, and the state says why', await val(c,
          'select loan_listing_state($1)', [man]), 'not_for_sale')

        /* the listing did not become a way round the mark */
        await refuses(c, 'and he still cannot be asked for', 'NOT_FOR_SALE',
          'select propose_loan($1,$2,$3)', [mB, man, 0])

        /* nor does advertising him clear the mark */
        const r = (await put(mA, man, true)).r as Row
        eq('re-advertising him reports the dormant state', r.state, 'not_for_sale')
        eq('and leaves the mark exactly where it was', await val(c,
          'select not_for_sale from players where id=$1', [man]), true)

        /* and it comes back by itself */
        await c.query('select set_not_for_sale($1,$2,$3)', [mA, man, false])
        eq('take the mark off and the advert is live again', await val(c,
          'select loan_listing_state($1)', [man]), 'listed')
      }

      /* ================================================================ G */
      rule('G. THE OTHER DORMANT STATES, EACH ONE TEMPORARY')

      {
        const was = String(await val(c,
          'select squad_role from players where id=$1', [man]))
        await c.query(`update players set squad_role='Starting XI' where id=$1`, [man])
        eq('in the eleven: dormant', await val(c,
          'select loan_listing_state($1)', [man]), 'in_xi')

        /**
         * AND THE REFUSAL IS AT THE ANSWER, NOT AT THE ASKING. Read off the
         * deployed bodies and confirmed here: propose_loan has no IN_XI
         * check at all, loan_accept does -- *"He is in their starting
         * eleven. They must take him out first."*
         *
         * WHICH IS WHY THE WINDOW LEAVES HIM OUT. A request for him is
         * allowed and cannot be accepted until his manager rearranges his
         * side, so an advert showing him would collect requests his own
         * manager has to refuse. The club-squad view has disabled him with
         * "in their eleven" since 110; the window agrees with it.
         */
        const asking = (await one(c, 'select propose_loan($1,$2,$3) as r',
          [mB, man, 0])).r as Row
        ok('asking for him is still allowed, as it has been since 110',
          asking.ok === true, JSON.stringify(asking))
        await refuses(c, 'but the ANSWER is refused: he is in their eleven', 'IN_XI',
          'select answer_loan($1,$2,$3)', [mA, String(asking.id), 'accept'])
        await c.query('select answer_loan($1,$2,$3)', [mB, String(asking.id), 'withdraw'])

        await c.query('update players set squad_role=$2 where id=$1', [man, was])
        eq('take him out and the advert is live again', await val(c,
          'select loan_listing_state($1)', [man]), 'listed')
      }

      {
        /**
         * THE CLUB'S TWO LOAN PLACES, filled through the real path -- and to
         * TWO DIFFERENT borrowers, because two agreements with the same club
         * in one season is the thing propose_loan refuses.
         */
        const one1 = await pick(A, `and id <> '${man}' and id <> '${other}'`)
        const two2 = await pick(A,
          `and id <> '${man}' and id <> '${other}' and id <> '${one1}'`)
        for (const [who, mgr] of [[one1, mB], [two2, mD]] as [string, string][]) {
          const p = (await one(c, 'select propose_loan($1,$2,$3) as r',
            [mgr, who, 0])).r as Row
          ok(`a place is filled (${String(p.ok)})`, p.ok === true, JSON.stringify(p))
          await c.query('select answer_loan($1,$2,$3)', [mA, String(p.id), 'accept'])
        }
        eq('two of his are out on loan', await val(c,
          'select count(*)::int from players where owner_club_id=$1', [A]), 2)
        eq('so his advert is dormant too', await val(c,
          'select loan_listing_state($1)', [man]), 'lend_full')
        /* and the game agrees, through the entry point */
        await refuses(c, 'and the game refuses a third', 'LEND_FULL',
          'select propose_loan($1,$2,$3)', [mB, man, 0])
        for (const [who, mgr] of [[one1, mB], [two2, mD]] as [string, string][]) {
          const l = await val(c,
            `select id from loans where player_id=$1 and status='accepted'`, [who])
          await c.query('select return_loan_early($1,$2)', [mgr, String(l)])
        }
        eq('bring them home and it is live again', await val(c,
          'select loan_listing_state($1)', [man]), 'listed')
      }
      await freePairs()

      /* ================================================================ H */
      rule('H. AN ADVERT DOES NOT OUTLIVE THE MAN LEAVING')

      {
        /* an accepted loan: he is the borrower's to pick, not to offer */
        const p = (await one(c, 'select propose_loan($1,$2,$3) as r',
          [mB, man, 0])).r as Row
        ok('the advertised man is asked for', p.ok === true, JSON.stringify(p))
        eq('the advert is still up while the request is open', await val(c,
          'select loan_listed from players where id=$1', [man]), true)
        const a = (await one(c, 'select answer_loan($1,$2,$3) as r',
          [mA, String(p.id), 'accept'])).r as Row
        eq('and accepted', a.status, 'accepted')
        eq('THE ADVERT IS GONE', await val(c,
          'select loan_listed from players where id=$1', [man]), false)
        eq('and so is its stamp', await val(c,
          'select loan_listed_at from players where id=$1', [man]), null)

        /* home again, and it stays gone: his manager puts him up afresh */
        const l = await val(c,
          `select id from loans where player_id=$1 and status='accepted'`, [man])
        await c.query('select return_loan_early($1,$2)', [mB, String(l)])
        eq('coming home does not re-advertise him', await val(c,
          'select loan_listed from players where id=$1', [man]), false)
      }
      await freePairs()

      {
        /* a sale into the pool, which is a club change like any other */
        await put(mA, man, true)
        eq('he is advertised again', await val(c,
          'select loan_listed from players where id=$1', [man]), true)
        /* the price is asked of the game, because sell_player refuses
           PRICE_CHANGED against anything else */
        const price = Number(await val(c,
          `select case when no_fee then 0 else sell_value(overall_rating, age) end
             from players where id=$1`, [man]))
        await c.query('select sell_player($1,$2,$3)', [mA, man, price])
        eq('selling him clears the advert', await val(c,
          'select loan_listed from players where id=$1', [man]), false)
        eq('and he is at no club', await val(c,
          'select club_id from players where id=$1', [man]), null)
        eq('loan_listing_state calls him gone', await val(c,
          'select loan_listing_state($1)', [man]), 'gone')
      }

      {
        /* and a manager change, which is 108's rule applied to adverts */
        await put(mA, other, true)
        eq('another of his is advertised', await val(c,
          'select loan_listed from players where id=$1', [other]), true)
        await c.query('update clubs set claimed_by = null where id=$1', [A])
        eq('THE CLUB LOSING ITS MANAGER CLEARS IT', await val(c,
          'select loan_listed from players where id=$1', [other]), false)
        await c.query('update clubs set claimed_by=$2 where id=$1', [A, mA])
      }

      /* ================================================================ I */
      rule('I. TAKING AN ADVERT DOWN CANCELS NOTHING')

      {
        await put(mA, other, true)
        const p = (await one(c, 'select propose_loan($1,$2,$3) as r',
          [mB, other, 0])).r as Row
        ok('he is asked for while advertised', p.ok === true, JSON.stringify(p))
        const loanId = String(p.id)

        const down = (await put(mA, other, false)).r as Row
        eq('his manager takes the advert down', down.listed, false)
        eq('the request is still there', await val(c,
          'select status from loans where id=$1', [loanId]), 'pending')

        const a = (await one(c, 'select answer_loan($1,$2,$3) as r',
          [mA, loanId, 'accept'])).r as Row
        eq('and it can still be accepted', a.status, 'accepted')
        eq('he moved', await val(c,
          'select club_id from players where id=$1', [other]), B)

        const l2 = await val(c,
          `select id from loans where player_id=$1 and status='accepted'`, [other])
        await c.query('select return_loan_early($1,$2)', [mB, String(l2)])
      }
      await freePairs()

      /* ================================================================ J */
      rule('J. ACCEPTANCE RE-CHECKS EVERYTHING, LISTING OR NO LISTING')

      {
        await put(mA, other, true)
        const p = (await one(c, 'select propose_loan($1,$2,$3) as r',
          [mB, other, 0])).r as Row
        const loanId = String(p.id)
        const coinsA = Number(await val(c, 'select coins from managers where id=$1', [mA]))
        const coinsB = Number(await val(c, 'select coins from managers where id=$1', [mB]))
        const moves = Number(await val(c,
          `select count(*)::int from transfers where transfer_type='loan'`))

        /* the world changes between the request and the answer */
        await c.query(`update players set squad_role='Starting XI' where id=$1`, [other])

        await refuses(c, 'the answer is refused on TODAY\'s facts', 'IN_XI',
          'select answer_loan($1,$2,$3)', [mA, loanId, 'accept'])

        eq('nobody moved', await val(c,
          'select club_id from players where id=$1', [other]), A)
        eq('no coins left the borrower', await val(c,
          'select coins from managers where id=$1', [mB]), coinsB)
        eq('and none reached the owner', await val(c,
          'select coins from managers where id=$1', [mA]), coinsA)
        eq('and no loan was recorded', await val(c,
          `select count(*)::int from transfers where transfer_type='loan'`), moves)
        eq('the request is still pending, to be answered or dropped', await val(c,
          'select status from loans where id=$1', [loanId]), 'pending')
        eq('and the advert is still up, because nothing moved', await val(c,
          'select loan_listed from players where id=$1', [other]), true)

        /* the borrower takes it back, which is what the screen offers him --
           and leaves section L a clean slate */
        const w = (await one(c, 'select answer_loan($1,$2,$3) as r',
          [mB, loanId, 'withdraw'])).r as Row
        eq('and the borrower can take it back', w.status, 'withdrawn')
      }

      /* ================================================================ K */
      rule('K. THE SHOP WINDOW SHOWS ONLY WHAT CAN BE ASKED FOR')

      {
        /**
         * The query /api/loans runs, asserted here rather than only through
         * the screen: every row the window offers must be a row the game
         * would accept a request for.
         */
        await c.query('update players set squad_role=$2 where id=$1', [other, 'Bench'])
        const windowRows = (await c.query(
          `select p.id, loan_listing_state(p.id) as state
             from players p
            where p.loan_listed and p.academy_club_id is null
              and p.club_id is distinct from $1`, [B])).rows as Row[]
        ok('the window has something in it', windowRows.length > 0,
          `${windowRows.length} rows`)
        const bad = windowRows.filter((r) => String(r.state) !== 'listed')
        ok('and every row in it is askable right now', bad.length === 0,
          `${bad.length} are not: ${bad.map((r) => r.state).join(', ')}`)

        /* a computer club is never in it, because nothing lists for one */
        eq('no computer club has advertised anybody', await val(c,
          `select count(*)::int from players p join clubs cl on cl.id=p.club_id
            where p.loan_listed and cl.claimed_by is null`), 0)
      }

      /* ================================================================ L */
      rule('L. AND THE WHOLE JOURNEY, WITH A FEE, FROM THE WINDOW')

      {
        /**
         * The one path a manager actually walks: his owner advertises him,
         * another manager finds him in the window, asks with a real fee, and
         * the owner says yes. Only THIS moves coins, moves the player and
         * writes a loan into the record.
         */
        await freePairs()
        await c.query('update players set squad_role=$2 where id=$1', [other, 'Bench'])
        await put(mA, other, true)

        const row = await one(c,
          `select p.id, loan_listing_state(p.id) as state,
                  loan_fee_cap(p.overall_rating, p.age) as cap
             from players p where p.id=$1`, [other])
        eq('he is in the window', row.state, 'listed')
        const fee = Math.max(0, Number(row.cap) - 500)

        const coinsA = Number(await val(c, 'select coins from managers where id=$1', [mA]))
        const coinsB = Number(await val(c, 'select coins from managers where id=$1', [mB]))

        const p = (await one(c, 'select propose_loan($1,$2,$3) as r',
          [mB, other, fee])).r as Row
        ok('the request goes in', p.ok === true, JSON.stringify(p))
        eq('and nothing has moved yet', await val(c,
          'select club_id from players where id=$1', [other]), A)
        eq('nor has a coin', await val(c,
          'select coins from managers where id=$1', [mB]), coinsB)
        eq('the owner was told', await val(c,
          `select count(*)::int from notifications
            where club_id=$1 and kind='loan_proposed' and subject_id=$2`,
          [A, String(p.id)]), 1)

        const a = (await one(c, 'select answer_loan($1,$2,$3) as r',
          [mA, String(p.id), 'accept'])).r as Row
        eq('the owner says yes', a.status, 'accepted')
        eq('he is at the borrower', await val(c,
          'select club_id from players where id=$1', [other]), B)
        eq('owned by his own club still', await val(c,
          'select owner_club_id from players where id=$1', [other]), A)
        eq('the borrower paid', await val(c,
          'select coins from managers where id=$1', [mB]), coinsB - fee)
        eq('the owner was paid', await val(c,
          'select coins from managers where id=$1', [mA]), coinsA + fee)
        eq('and it is in the record as a loan', await val(c,
          `select count(*)::int from transfers
            where player_id=$1 and transfer_type='loan' and price=$2`,
          [other, fee]), 1)
        eq('with the advert gone', await val(c,
          'select loan_listed from players where id=$1', [other]), false)
        eq('and he is out of the window', await val(c,
          'select loan_listing_state($1)', [other]), 'away')
      }

      /* ================================================================ M */
      rule('M. MORE THAN A PAGEFUL, AND NOTHING ELIGIBLE IS LOST')

      {
        /**
         * THE BUG THIS EXISTS FOR. The first version read sixty raw adverts
         * `order by loan_listed_at desc` and THEN asked which of them were
         * eligible. So sixty-one dormant adverts placed this morning would
         * have pushed every live one placed last week off the end -- and
         * silently: the screen would have shown a short list and nothing
         * would have looked wrong.
         *
         * loan_window filters first and pages second. This stages exactly
         * that shape -- plenty of eligible OLD adverts, a pile of dormant
         * NEW ones on top of them -- and walks the pages.
         */
        const clubs20 = (await c.query(
          `select c.id from clubs c
            where c.id <> $1
              and (select count(*) from players p
                    where p.club_id = c.id and p.academy_club_id is null
                      and p.owner_club_id is null) >= 22
            order by c.id limit 8`, [B])).rows as Row[]
        ok('the bench has clubs to stage with', clubs20.length >= 4,
          `${clubs20.length} clubs`)

        /* OLD and eligible: listed a week ago, on the bench, not in an XI */
        const old: string[] = []
        for (const cl of clubs20) {
          const men = (await c.query(
            `select id from players
              where club_id=$1 and academy_club_id is null and owner_club_id is null
                and position <> 'GK'
                and coalesce(not_for_sale,false) = false
                and coalesce(squad_role,'') <> 'Starting XI'
              order by overall_rating desc limit 10`, [cl.id])).rows as Row[]
          for (const m of men) old.push(String(m.id))
        }
        await c.query(
          `update players set loan_listed = true,
                  loan_listed_at = now() - interval '7 days'
            where id = any($1::uuid[])`, [old])
        ok('plenty of old adverts, all of them live', old.length > 60,
          `${old.length} staged`)

        /* NEW and dormant: listed a minute ago, and in their clubs' elevens */
        const fresh = (await c.query(
          `select id from players
            where club_id = any($1::uuid[]) and academy_club_id is null
              and owner_club_id is null
              and coalesce(squad_role,'') = 'Starting XI'
            order by id limit 25`, [clubs20.map((x) => String(x.id))])).rows as Row[]
        await c.query(
          `update players set loan_listed = true, loan_listed_at = now()
            where id = any($1::uuid[])`, [fresh.map((x) => String(x.id))])
        ok('and a pile of newer ones that are dormant', fresh.length >= 10,
          `${fresh.length} staged`)

        const flagged = Number(await val(c,
          `select count(*)::int from players where loan_listed`))
        const total = Number(await val(c, 'select loan_window_count($1)', [B]))
        say(`   ${flagged} adverts in all, ${total} of them askable`)
        ok('the count counts the ELIGIBLE ones, not the flagged ones',
          total < flagged && total >= old.length,
          `count ${total}, flagged ${flagged}, old ${old.length}`)

        /* walk every page the screen would walk, by cursor */
        type Page = { rows: Row[]; at: string | null; id: string | null }
        const pageFrom = async (at: string | null, id: string | null): Promise<Page> => {
          const rows = (await c.query(
            'select id, listed_at from loan_window($1, 30, $2, $3)',
            [B, at, id])).rows as Row[]
          const last = rows[rows.length - 1]
          return {
            rows,
            at: last ? (last.listed_at as string | null) : null,
            id: last ? String(last.id) : null,
          }
        }

        const seen = new Set<string>()
        let cur: Page = { rows: [], at: null, id: null }
        for (let guard = 0; guard < 20; guard += 1) {
          cur = await pageFrom(cur.at, cur.id)
          for (const r of cur.rows) seen.add(String(r.id))
          if (cur.rows.length === 0) break
        }
        eq('walking the pages reaches every one of them', seen.size, total)

        const lost = old.filter((id) => !seen.has(id))
        ok('AND EVERY OLD ELIGIBLE ADVERT IS AMONG THEM', lost.length === 0,
          `${lost.length} were lost behind the newer dormant ones`)

        const wrong = (await c.query(
          `select p.id from players p
            where p.id = any($1::uuid[])
              and loan_listing_state(p.id) <> 'listed'`,
          [[...seen]])).rows as Row[]
        ok('and nothing dormant got in', wrong.length === 0, `${wrong.length} did`)

        eq('a cursor past the end is empty, not an error', (await c.query(
          `select id from loan_window($1, 30, '-infinity'::timestamptz,
                                      '00000000-0000-0000-0000-000000000000')`,
          [B])).rows.length, 0)
        eq('and a cursor from nowhere is simply the first page', (await c.query(
          'select count(*)::int from loan_window($1, 30, $2, null)',
          [B, new Date().toISOString()])).rows[0].count, Math.min(30, total))

        /* ============================================================ M2
           THE LIST MOVING WHILE SOMEBODY IS READING IT */
        rule('M2. AN ADVERT WITHDRAWN FROM PAGE ONE MUST NOT COST PAGE TWO A MAN')

        {
          /**
           * THE BUG, STATED AS A SEQUENCE. `offset 30` means "skip the
           * first thirty there are NOW". A manager reads page one; somebody
           * on it withdraws; the set shrinks by one; every row below moves
           * up a place; the row that was 31st is now 30th -- the last one
           * skipped -- and page two begins at what used to be 32nd. An
           * ELIGIBLE player, gone from the browse, with nothing on screen
           * to say so.
           *
           * Both are run here against the same shrunk list: the cursor the
           * window uses, and the offset it used to use. One of them loses
           * a man.
           */
          const everyone = ((await c.query(
            `select id from loan_window($1, 100, null, null)`, [B])).rows as Row[])
            .map((r) => String(r.id))
          ok('more than a page to walk', everyone.length > 31,
            `${everyone.length} eligible`)

          const one = await pageFrom(null, null)
          const firstPage = one.rows.map((r) => String(r.id))
          eq('page one is a full page', firstPage.length, 30)

          /* somebody ON PAGE ONE takes his advert down, which is the whole
             point: it is above the cursor, so a cursor cannot care */
          const gone = firstPage[5]
          await c.query(
            'update players set loan_listed=false, loan_listed_at=null where id=$1',
            [gone])
          eq('he is out of the window now', await val(c,
            'select loan_listing_state($1)', [gone]), 'unlisted')

          /**
           * THE MAN IT COSTS, NAMED. He was 31st and therefore the first
           * row of page two; one row above him has gone, so he is now 30th
           * -- the last row `offset 30` skips.
           */
          const victim = everyone[30]

          const two = await pageFrom(one.at, one.id)
          const cursorTwo = two.rows.map((r) => String(r.id))
          const offsetTwo = ((await c.query(
            `select p.id from players p join clubs cl on cl.id = p.club_id
              where p.loan_listed and p.academy_club_id is null
                and p.club_id is distinct from $1
                and loan_listing_state(p.id) = 'listed'
              order by coalesce(p.loan_listed_at,'-infinity')::timestamptz(3) desc,
                       p.id desc
              limit 30 offset 30`, [B])).rows as Row[]).map((r) => String(r.id))

          ok('THE CURSOR STILL RETURNS HIM', cursorTwo.includes(victim),
            'he is not on page two')
          ok('and the offset it replaced would have skipped him -- which is why',
            !offsetTwo.includes(victim),
            'the offset returned him too, so this test is not showing the bug'
            + ' it was written for')

          /* and the whole walk, which is the requirement itself: every
             advert still standing must be reachable through the pages */
          const reached = new Set<string>(firstPage)
          let walk = two
          for (let guard = 0; guard < 20 && walk.rows.length > 0; guard += 1) {
            for (const r of walk.rows) reached.add(String(r.id))
            walk = await pageFrom(walk.at, walk.id)
          }
          const missed = everyone.filter((id) => id !== gone && !reached.has(id))
          ok('and every advert still standing is reachable', missed.length === 0,
            `${missed.length} unreachable`)

          /* ------------------------------------- and one arriving instead */
          const fresher = String(await val(c,
            `select id from players
              where club_id = any($1::uuid[]) and academy_club_id is null
                and owner_club_id is null and not loan_listed
                and position <> 'GK'
                and coalesce(squad_role,'') <> 'Starting XI'
                and coalesce(not_for_sale,false) = false
              limit 1`, [clubs20.map((x) => String(x.id))]))
          if (fresher && fresher !== 'undefined') {
            await c.query(
              `update players set loan_listed=true, loan_listed_at=now() where id=$1`,
              [fresher])
            /**
             * A NEW ADVERT CARRIES now(), SO IT SORTS ABOVE THE CURSOR. It
             * is not wedged into the middle of a list a manager is halfway
             * down, and -- the part that matters -- it displaces nothing
             * below him. He sees it the next time the screen loads.
             */
            const after = new Set<string>(firstPage)
            let w = await pageFrom(one.at, one.id)
            let sawFresh = false
            for (let guard = 0; guard < 20 && w.rows.length > 0; guard += 1) {
              for (const r of w.rows) {
                after.add(String(r.id))
                if (String(r.id) === fresher) sawFresh = true
              }
              w = await pageFrom(w.at, w.id)
            }
            ok('a NEW advert does not appear below the cursor', !sawFresh,
              'it was wedged into a page the manager had already passed')
            const stillMissed = everyone
              .filter((id) => id !== gone).filter((id) => !after.has(id))
            ok('and it costs the pages below it nothing',
              stillMissed.length === 0, `${stillMissed.length} unreachable`)
            eq('it is in the count, so the screen knows it is there', await val(c,
              `select loan_window_count($1) > $2`, [B, everyone.length - 1]), true)
          }

          /* put the withdrawn one back for the sections after this */
          await c.query(
            `update players set loan_listed=true,
                    loan_listed_at = now() - interval '7 days' where id=$1`, [gone])
        }

        rule('M3. AND THE TWO SCREENS STILL AGREE')
        /**
         * AND THE TWO SCREENS AGREE, which is the other half of the finding.
         * The market used to read the column while the Loans screen read
         * the state. loan_listing_states is what the market asks now, so
         * the same man gets the same answer from both.
         */
        const sample = [...seen].slice(0, 20).concat(
          fresh.slice(0, 5).map((x) => String(x.id)))
        const states = (await c.query(
          'select player_id, state from loan_listing_states($1::uuid[])',
          [sample])).rows as Row[]
        const inWindow = new Set(((await c.query(
          `select p.id from players p
            where p.id = any($1::uuid[]) and p.loan_listed
              and loan_listing_state(p.id) = 'listed'`, [sample])).rows as Row[])
          .map((r) => String(r.id)))
        const disagree = states.filter((s) =>
          (String(s.state) === 'listed') !== inWindow.has(String(s.player_id)))
        ok('the batched state and the window say the same thing about each man',
          disagree.length === 0, `${disagree.length} disagree`)
      }

      say()
      say(`${pass} passed so far`)
    } finally {
      await c.query('rollback')
      say('\nRolled back.')
    }

    await raceTheManagerChange(c, conn as string)

    say()
    say(`${pass} passed, ${fail} failed`)
  } finally {
    await c.end()
  }
  if (fail > 0) process.exit(1)
}

/* ====================================================================== N
   THE MANAGER-CHANGE RACE

   TWO CONNECTIONS, SO IT CANNOT LIVE IN THE TRANSACTION ABOVE. It needs 112
   to be really applied, which on the bench it is -- the rehearsal in
   sim/rollback-112-rehearsal.ts takes it off again if it ever has to come
   off.

   THE HOLE IT CLOSES. set_loan_listed used to read `claimed_by` before
   taking any lock, and a manager change clears every listing at that club.
   Interleave them the wrong way --

       reads claimed_by -> manager changes, trigger clears -> writes true

   -- and the club is left advertising a player on the word of a manager who
   no longer runs it. The write is last and the trigger has been and gone.

   THE FIX IS THE HOUSE LOCK ORDER: loan_lock(array[club]) -- matches, then
   clubs -- and `claimed_by` re-read under it. Both interleavings are then
   safe, and both are proved here through the real entry point rather than
   by reading the body.

   IT RESTORES WHAT IT TOUCHES, in a finally, because there is no
   transaction to throw away: the club's manager and the player's advert are
   recorded first and put back whatever happens.
   ====================================================================== */
async function raceTheManagerChange(c: Client, conn: string) {
  rule('N. A MANAGER CHANGE, RACED FROM BOTH SIDES')

  const c2 = new Client({ connectionString: conn })
  await c2.connect()
  await c2.query(`set statement_timeout = '60s'`)
  await c2.query(`set idle_in_transaction_session_timeout = '120s'`)

  type Settled = { ok: boolean; err?: Error }
  /**
   * A statement that must STILL be waiting on a lock after `ms`.
   *
   * THE PROMISE COMES BACK IN A BOX. An async function that returns a
   * promise has it flattened by `await` at the call site, so
   * `const v = await blocks(...)` would wait for the blocked query -- which
   * cannot finish until the other transaction commits, which is the next
   * line. sim/loans.ts learned that the expensive way; this is the same
   * helper and the same reason.
   */
  const blocks = async (
    name: string, run: () => Promise<unknown>, ms = 1500,
  ): Promise<{ p: Promise<Settled> }> => {
    let settled = false
    const p: Promise<Settled> = run()
      .then(() => { settled = true; return { ok: true } })
      .catch((e: Error) => { settled = true; return { ok: false, err: e } })
    await new Promise((r) => setTimeout(r, ms))
    ok(name, !settled, 'it answered without waiting, so the lock was not held')
    return { p }
  }

  /* --------------------------------------------------------- the staging */
  const club = (await one(c,
    `select c.id, c.claimed_by from clubs c
      where c.claimed_by is not null
        and (select count(*) from players p
              where p.club_id = c.id and p.academy_club_id is null
                and p.owner_club_id is null) >= 20
      order by c.id limit 1`))
  if (!club.id) { ok('a managed club to race over', false, 'none on the bench'); return }
  const A = String(club.id)
  const mA = String(club.claimed_by)
  const him = String(await val(c,
    `select id from players
      where club_id=$1 and academy_club_id is null and owner_club_id is null
        and position <> 'GK' and coalesce(not_for_sale,false) = false
        and coalesce(squad_role,'') <> 'Starting XI'
      order by overall_rating desc limit 1`, [A]))
  const was = await one(c,
    'select loan_listed, loan_listed_at from players where id=$1', [him])
  say(`   club ${A}`)
  say(`   man  ${him}`)

  try {
    /* ---------------------------------------- ordering 1: the change wins */
    await c.query('update players set loan_listed=false, loan_listed_at=null where id=$1', [him])

    await c2.query('begin')
    await c2.query('update clubs set claimed_by = null where id=$1', [A])

    const first = await blocks(
      'the listing waits while the manager change is open',
      () => c.query('select set_loan_listed($1,$2,true)', [mA, him]))
    await c2.query('commit')
    const r1 = await first.p
    ok('and is then REFUSED: he is not the manager any more',
      !r1.ok && String(r1.err?.message ?? '').includes('NOT_YOURS'),
      r1.ok ? 'it was allowed' : String(r1.err?.message ?? '').split('\n')[0])
    eq('nothing was written', await val(c,
      'select loan_listed from players where id=$1', [him]), false)

    /* put the manager back for the second ordering */
    await c.query('update clubs set claimed_by=$2 where id=$1', [A, mA])

    /* ------------------------------------- ordering 2: the listing wins */
    await c.query('begin')
    await c.query('select set_loan_listed($1,$2,true)', [mA, him])

    const second = await blocks(
      'the manager change waits while the listing is open',
      () => c2.query('update clubs set claimed_by = null where id=$1', [A]))
    await c.query('commit')
    const r2 = await second.p
    ok('and then goes through', r2.ok,
      String(r2.err?.message ?? '').split('\n')[0])
    eq('the advert existed for a moment', await val(c,
      'select count(*)::int from players where id=$1', [him]), 1)
    eq('AND THE MANAGER CHANGE CLEARED IT', await val(c,
      'select loan_listed from players where id=$1', [him]), false)
  } finally {
    /* there is no transaction to throw away, so put it back by hand */
    try { await c2.query('rollback') } catch { /* already out of one */ }
    try { await c.query('rollback') } catch { /* already out of one */ }
    await c.query('update clubs set claimed_by=$2 where id=$1', [A, mA])
    await c.query(
      'update players set loan_listed=$2, loan_listed_at=$3 where id=$1',
      [him, was.loan_listed ?? false, was.loan_listed_at ?? null])
    const back = await one(c,
      'select loan_listed from players where id=$1', [him])
    eq('restored: the club has its manager again', await val(c,
      'select claimed_by from clubs where id=$1', [A]), mA)
    eq('restored: and the advert is as it was',
      back.loan_listed, was.loan_listed ?? false)
    await c2.end()
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
