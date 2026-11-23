/**
 * Tactix FM — rehearse 111_ROLLBACK.sql on the bench.
 *
 *   npx --yes tsx sim/rollback-111-rehearsal.ts
 *
 * Bench only, and EVERYTHING RUNS INSIDE ONE TRANSACTION THAT ROLLS BACK --
 * the rollback's own `begin` and `commit` are skipped and this harness
 * supplies the transaction instead, so the bench still has 111 on it
 * afterwards. DDL is transactional in Postgres, which is what made the whole
 * 110 rehearsal possible.
 *
 * WHAT IT HAS TO SHOW, beyond "it ran":
 *
 *   the two go back     propose_loan and answer_loan are 110's again, by
 *                       md5, not by eye.
 *   the five are gone   and the column with them.
 *   it REFUSES          a pending request stops it, because a request made
 *                       under one rule and answered under another is the
 *                       kind of thing nobody can explain afterwards.
 *   a loan SURVIVES     this is the point. A man already borrowed from a
 *                       computer club still has his owner, his return date
 *                       and his transfers row, and still goes home -- none
 *                       of those paths ever asked whether his owner has a
 *                       manager.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { statements } from './sqlStatements'

const ROLLBACK = 'supabase/migrations/111_ROLLBACK.sql'
const M110 = 'supabase/migrations/110_a_player_can_be_borrowed.sql'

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
const rule = (s: string) => console.log(`\n-- ${s} ${'-'.repeat(Math.max(0, 56 - s.length))}`)
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}
const eq = (n: string, got: unknown, want: unknown) =>
  ok(n, String(got) === String(want), `got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`)

type Row = Record<string, unknown>
async function val(c: Client, sql: string, p: unknown[] = []): Promise<unknown> {
  const r = await c.query(sql, p)
  const row = r.rows[0] as Row | undefined
  return row ? Object.values(row)[0] : null
}

/** the body 110 ships, normalised the way the database will report it */
function from110(name: string): string {
  const src = readFileSync(M110, 'utf8')
  const start = src.indexOf(`create or replace function public.${name}(`)
  const end = src.indexOf('\n$function$;', start)
  return src.slice(start, end + '\n$function$;'.length)
}
const md5 = (s: string) => createHash('md5').update(s.replace(/\r/g, '')).digest('hex')

/** prosrc is the body BETWEEN the dollar quotes, so compare that slice */
function innards(whole: string): string {
  const a = whole.indexOf('as $function$') + 'as $function$'.length
  const b = whole.lastIndexOf('$function$;')
  return whole.slice(a, b)
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '180s'`)

    const was = {
      propose: await val(c, `select md5(replace(prosrc, chr(13), '')) from pg_proc
                              where proname='propose_loan'
                                and pronamespace='public'::regnamespace`),
      five: await val(c, `select count(*)::int from pg_proc
                           where pronamespace='public'::regnamespace
                             and proname in ('line_need','loan_cover_ok','loan_min_fee',
                                             'loan_accept','decide_loan_ai')`),
    }
    eq('111 is on the bench to roll back', was.five, 5)

    const sql = statements(readFileSync(ROLLBACK, 'utf8'))
      .filter((s) => !/^\s*(begin|commit)\s*;?\s*$/i.test(s))
    say(`   ${sql.length} statements, its own begin/commit left out`)

    await c.query('begin')
    try {
      /* ------------------------------------------------- it refuses first */
      rule('IT REFUSES WHILE A REQUEST IS WAITING')
      const anyPlayer = String(await val(c,
        `select id from players where club_id is not null and academy_club_id is null limit 1`))
      const clubs = (await c.query(
        `select id from clubs order by id limit 2`)).rows as Row[]
      await c.query('savepoint pending')
      await c.query(
        `insert into loans (player_id, owner_club_id, borrow_club_id, season_id, fee,
                            status, expires_at)
         values ($1,$2,$3,(select id from seasons where is_active limit 1),0,'pending',
                 now() + interval '2 hours')`,
        [anyPlayer, String(clubs[0].id), String(clubs[1].id)])
      let refused = ''
      try {
        for (const s of sql) await c.query(s)
      } catch (e) { refused = String((e as Error).message ?? e) }
      ok('a waiting request stops it', /still waiting for an answer/.test(refused),
        refused.split('\n')[0] || '(it ran)')
      await c.query('rollback to savepoint pending')

      /* ------------------------------- a loan from a computer club, open */
      rule('A LOAN FROM A COMPUTER CLUB, ALREADY AGREED')
      const ai = String(await val(c,
        `select c.id from clubs c where c.claimed_by is null
            and public.playable(c.id) - 1 >= 18 order by c.id limit 1`))
      const borrower = String(await val(c, `select id from clubs where id <> $1 order by id limit 1`, [ai]))
      const lent = String(await val(c,
        `select id from players where club_id=$1 and academy_club_id is null
            and owner_club_id is null and position <> 'GK' limit 1`, [ai]))
      await c.query(
        `update players set club_id=$2, owner_club_id=$1,
                loan_until = public.loan_returns_at(), squad_role='Reserve'
          where id=$3`, [ai, borrower, lent])
      await c.query(
        `insert into transfers (player_id, from_club_id, to_club_id, price,
                                transfer_type, status, season_id, created_at)
         values ($1,$2,$3,0,'loan','completed',
                 (select id from seasons where is_active limit 1), now())`,
        [lent, ai, borrower])
      /* and the loans row that goes with him: return_loans_at_rollover
         closes rows, and asserts afterwards that nobody is left owned
         elsewhere, so a player set up without one fails that check rather
         than proving anything about the rollback */
      await c.query(
        `insert into loans (player_id, owner_club_id, borrow_club_id, season_id, fee,
                            status, expires_at, decided_at)
         values ($1,$2,$3,(select id from seasons where is_active limit 1),0,'accepted',
                 now() + interval '2 hours', now())`,
        [lent, ai, borrower])

      /* ---------------------------------------------------- now roll back */
      rule('THE ROLLBACK ITSELF')
      for (const s of sql) await c.query(s)
      say('   it ran')

      eq('the five are gone', await val(c,
        `select count(*)::int from pg_proc where pronamespace='public'::regnamespace
          and proname in ('line_need','loan_cover_ok','loan_min_fee',
                          'loan_accept','decide_loan_ai')`), 0)
      eq('and the column with them', await val(c,
        `select count(*)::int from information_schema.columns
          where table_schema='public' and table_name='loans'
            and column_name='decision_note'`), 0)

      for (const name of ['propose_loan', 'answer_loan']) {
        const live = String(await val(c,
          `select md5(replace(prosrc, chr(13), '')) from pg_proc
            where proname=$1 and pronamespace='public'::regnamespace`, [name]))
        ok(`${name} is 110's again, by md5`, live === md5(innards(from110(name))),
          `${live} vs ${md5(innards(from110(name)))}`)
      }
      ok('and propose_loan has really changed from the 111 one',
        String(await val(c, `select md5(replace(prosrc, chr(13), '')) from pg_proc
                              where proname='propose_loan'
                                and pronamespace='public'::regnamespace`)) !== String(was.propose))

      eq('propose_loan refuses a computer club again', String(await val(c,
        `select position('NOT_MANAGED' in prosrc) > 0 from pg_proc
          where proname='propose_loan' and pronamespace='public'::regnamespace`)), 'true')

      /* ------------------------------------------------- and he survives */
      rule('THE MAN ALREADY BORROWED IS UNDISTURBED')
      eq('he is still at the borrowing club',
        await val(c, 'select club_id from players where id=$1', [lent]), borrower)
      eq('still owned by the computer club',
        await val(c, 'select owner_club_id from players where id=$1', [lent]), ai)
      eq('still with a return date',
        await val(c, 'select loan_until is not null from players where id=$1', [lent]), true)
      eq('and his loan is still in the history',
        await val(c, `select count(*)::int from transfers
                       where player_id=$1 and transfer_type='loan'`, [lent]), 1)
      await c.query('select return_loans_at_rollover()')
      eq('and he still goes home at the rollover',
        await val(c, 'select owner_club_id from players where id=$1', [lent]), null)
      eq('back where he came from',
        await val(c, 'select club_id from players where id=$1', [lent]), ai)
    } finally {
      await c.query('rollback')
    }

    rule('AND THE BENCH STILL HAS 111')
    eq('the five are back', await val(c,
      `select count(*)::int from pg_proc where pronamespace='public'::regnamespace
        and proname in ('line_need','loan_cover_ok','loan_min_fee',
                        'loan_accept','decide_loan_ai')`), 5)
    eq('propose_loan is the 111 one again', await val(c,
      `select md5(replace(prosrc, chr(13), '')) from pg_proc
        where proname='propose_loan' and pronamespace='public'::regnamespace`), was.propose)
    eq('nobody is left on loan', await val(c,
      'select count(*)::int from players where owner_club_id is not null'), 0)
  } finally {
    await c.end()
  }
  say(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
