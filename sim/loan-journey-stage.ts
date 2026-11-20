/**
 * Tactix FM — stage (and unstage) a signed-in loan journey on the bench
 *
 *   npx --yes tsx sim/loan-journey-stage.ts --up
 *   npx --yes tsx sim/loan-journey-stage.ts --propose-to-me
 *   npx --yes tsx sim/loan-journey-stage.ts --accept-for-them <loanId>
 *   npx --yes tsx sim/loan-journey-stage.ts --state
 *   npx --yes tsx sim/loan-journey-stage.ts --down
 *
 * WHY. sim/loans.ts proves the database. /dev/loans proves the component
 * with invented data. Neither walks the real screens signed in, through
 * /api/loans, against the bench -- which is the only thing that shows the
 * route, the session, the component and the functions agreeing.
 *
 * WHAT IT NEEDS THAT THE BENCH HAS NOT GOT.
 *
 *   1. AN OPEN TRANSFER WINDOW. 076 answers from the day of the week, and
 *      propose_loan refuses outside it. So the window is replaced for the
 *      length of the journey -- and this is a committed DDL change on a
 *      shared database, which is exactly the thing the old harness did and
 *      never put back. Here the installed body is captured first and
 *      restored by --down from the file.
 *   2. A SECOND AND THIRD MANAGED CLUB. A loan has two sides, and the bench
 *      has ONE auth user -- the throwaway account sim/bench-squad-account.ts
 *      makes. The other managers have manager rows and no way to sign in, so
 *      their half of each journey is done here, through the same RPC
 *      /api/loans calls. Said plainly rather than described as a full
 *      two-manager journey.
 *   3. TWO different counterparties, because one successful agreement per
 *      pair of clubs per season is the rule in either direction -- so the
 *      club that lends to the test account cannot also borrow from it.
 *
 * EVERYTHING IT CHANGES is written to .110-bench/journey.json BEFORE it
 * changes it, in the same shape sim/loanJournal.ts uses for the harness, and
 * --down restores from that file and then deletes it. The file is the crash
 * flag: while it exists the bench is dirty.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import {
  AUDIT, RestoreFailed, beginCapture, captureInstalled, captureRows, clearJournal,
  dropCapture, releaseCapture,
  journalState, restoreFromCapture,
} from './loanJournal'

const FILE = '.110-bench/journey.json'
const TEST_EMAIL = 'bench-squad@tactixfm.invalid'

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

type Row = Record<string, unknown>
const say = (s = '') => console.log(s)

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  const one = async (sql: string, p: unknown[] = []) =>
    ((await c.query(sql, p)).rows[0] ?? {}) as Row
  const val = async (sql: string, p: unknown[] = []) =>
    Object.values(await one(sql, p))[0]
  try {
    await requireBenchServer(c, ref)
    await c.query(`set statement_timeout = '60s'`)

    /** the test account's club and manager, whatever ids they got */
    const mine = await one(
      `select c.id as club, c.name, m.id as manager
         from clubs c join managers m on m.id = c.claimed_by
         join auth.users u on u.id = m.id
        where u.email = $1`, [TEST_EMAIL])
    if (process.argv.includes('--down')) {
      const st = journalState(FILE)
      if (st.kind === 'absent') { say(`${FILE} is not there, so nothing was staged.`); return }
      if (st.kind === 'malformed') {
        say(`${FILE} is on disk and UNREADABLE: ${st.why}`)
        say(`The captured rows in public.${AUDIT} still hold every old row.`)
        say('Use sim/loan-harness-repair.ts --apply, which handles this case.')
        process.exit(2)
      }
      say(`restoring from ${FILE} (staged ${st.journal.startedAt})`)
      try {
        for (const line of await restoreFromCapture(c, st.journal)) say(`   ${line}`)
      } catch (e) {
        if (e instanceof RestoreFailed) for (const l of e.lines) say(`   ${l}`)
        else say(`   RESTORE FAILED: ${String((e as Error).message ?? e)}`)
        say('')
        say(`   NOTHING CLEARED. ${FILE} and public.${AUDIT} are where they were.`)
        process.exit(1)
      }
      await dropCapture(c, st.journal)
      clearJournal(FILE)
      say(`${FILE} and public.${AUDIT} removed`)
      return
    }

    if (!mine.club) {
      say('The bench test account has no claimed club.')
      say('Run:  npx --yes tsx sim/bench-squad-account.ts setup')
      process.exit(2)
    }
    const myClub = String(mine.club), myMgr = String(mine.manager)

    /**
     * --set-coins <n>: move the test manager's balance behind the page, so
     * that clicking an action on /loans shows whether the screen re-reads it.
     * The lede and the ask sheet both print the total, and useLoans has no
     * reason to refresh the MANAGER -- which is how accepting a 25,000-coin
     * request left "You have 200,000 coins" on screen beside a balance that
     * was really 225,000.
     */
    /**
     * TAG THIS CONNECTION BEFORE ANY SUBCOMMAND WRITES.
     *
     * --set-coins changes a manager's balance, and it used to run before the
     * run id was set -- so the capture would not have recorded it and --down
     * would not have put it back. Any subcommand can write; the tag belongs
     * here, once, as soon as there is a journal to read it from.
     */
    const staged = journalState(FILE)
    if (staged.kind === 'present') {
      await c.query(`select set_config('tactix.capture', $1, false)`,
        [staged.journal.runId])
    }

    const sc = process.argv.indexOf('--set-coins')
    if (sc >= 0) {
      const n = Number(process.argv[sc + 1])
      if (!Number.isFinite(n)) throw new Error('give a number')
      await c.query('update managers set coins=$2 where id=$1', [myMgr, n])
      say(`the test manager now has ${String(await val(
        'select coins from managers where id=$1', [myMgr]))} coins`)
      return
    }

    if (process.argv.includes('--state')) {
      say(`test club: ${String(mine.name)}  (${myClub})`)
      say('\nloans involving it:')
      for (const r of (await c.query(
        `select id, status, fee, player_name, owner_club_name, borrow_club_name,
                returned_at is not null as returned
           from loans where owner_club_id=$1 or borrow_club_id=$1
           order by proposed_at`, [myClub])).rows as Row[]) {
        say('   ' + Object.entries(r).map(([k, v]) => `${k}=${String(v)}`).join('  '))
      }
      say('\nmen of ours that are away, and men of theirs that are here:')
      for (const r of (await c.query(
        `select name, club_id = $1 as at_our_club, owner_club_id = $1 as ours,
                loan_until, squad_role
           from players where owner_club_id is not null
             and (club_id = $1 or owner_club_id = $1)`, [myClub])).rows as Row[]) {
        say('   ' + Object.entries(r).map(([k, v]) => `${k}=${String(v)}`).join('  '))
      }
      say(`\ncoins: ours ${String(await val(
        'select coins from managers where id=$1', [myMgr]))}`)
      return
    }

    const st = journalState(FILE)

    if (process.argv.includes('--up')) {
      const held = await captureRows(c)
      const live = await captureInstalled(c)
      if (st.kind !== 'absent' || (held ?? 0) > 0 || live.length > 0) {
        if (st.kind !== 'absent') say(`${FILE} already exists (${st.kind}).`)
        if ((held ?? 0) > 0) say(`public.${AUDIT} holds ${held} captured rows.`)
        if (live.length > 0) say(`the capture trigger is live on ${live.length} tables.`)
        say('Run --down first, or sim/loan-harness-repair.ts --apply.')
        process.exit(2)
      }
      /* two counterparties, neither of them ours, with the most men */
      const others = (await c.query(
        `select c.id from clubs c
          where c.id <> $1 and c.claimed_by is null
          order by (select count(*) from players p where p.club_id=c.id) desc, c.id
          limit 2`, [myClub])).rows as Row[]
      if (others.length < 2) throw new Error('the bench has no two free clubs')
      const P = String(others[0].id), Q = String(others[1].id)
      const freeMgrs = (await c.query(
        `select m.id from managers m
          where m.id <> $1 and not exists (select 1 from clubs c where c.claimed_by = m.id)
          order by m.id limit 2`, [myMgr])).rows as Row[]
      if (freeMgrs.length < 2) throw new Error('the bench has no two spare managers')
      const mP = String(freeMgrs[0].id), mQ = String(freeMgrs[1].id)

      /**
       * CAPTURE ON BEFORE THE FIRST CHANGE. The clubs go in `notes` only so
       * that the later subcommands know which ones this staging claimed --
       * nothing in the notes is used to restore anything, which the capture
       * table decides on its own.
       */
      /**
       * THE JOURNEY HAS TO CAPTURE THE APP'S WRITES, and it cannot tag the
       * app's connections: PostgREST owns that pool and hands each request
       * to `service_role` (sim/bench-who-writes.ts prints it). So those
       * roles are opted in by name, which is BLUNTER than the GUC the
       * harness uses -- while a journey is staged, another dev server
       * writing to this bench as service_role would be captured and undone
       * with it. That is the price of cleaning up after a real browser
       * session, and it is why the plain harness passes no roles at all.
       */
      const journal = await beginCapture(c, {
        file: FILE,
        functions: ['transfer_window_open'],
        notes: { myClub, P, Q },
        roles: ['service_role', 'authenticated', 'anon', 'authenticator'],
      })
      await c.query(`select set_config('tactix.capture', $1, false)`, [journal.runId])
      say(`journal written: ${FILE}`)
      say(`   capture on: ${journal.watched.join(', ')}`)
      say(`   this run: ${journal.runId.slice(0, 8)} (this connection)`)
      say(`   plus the app's roles: ${journal.roles.join(', ')}`)
      say('   WHILE THIS IS STAGED, do not let anything else write to the bench')
      say('   as one of those roles: it would be captured and undone too.')
      say(`   transfer_window_open recorded: ${journal.functions.length === 1}`)

      await c.query(
        `create or replace function public.transfer_window_open() returns boolean
           language sql stable set search_path to 'public' as $f$ select true $f$`)
      for (const [club, mgr] of [[P, mP], [Q, mQ]] as [string, string][]) {
        await c.query(
          `update clubs set claimed_by=$2, squad_selected_at=now() where id=$1`,
          [club, mgr])
      }
      await c.query('update managers set coins = 200000 where id = any($1::uuid[])',
        [[myMgr, mP, mQ]])
      await c.query(
        `update matches set status='completed'
          where status in ('live','in_progress')
            and (home_club_id = any($1::uuid[]) or away_club_id = any($1::uuid[]))`,
        [[myClub, P, Q]])

      say('')
      say(`window open:        ${String(await val('select transfer_window_open()'))}`)
      say(`our club:           ${myClub}`)
      say(`lender to us    (P) ${P}`)
      say(`borrower from us (Q) ${Q}`)
      say(`our coins:          ${String(await val(
        'select coins from managers where id=$1', [myMgr]))}`)
      say('')
      say('Now: --propose-to-me puts a request from US in front of P... no:')
      say('  --propose-to-me  = P asks to borrow one of OUR men, so the test')
      say('                     account can ACCEPT it in the real screen.')
      say('  the browser then proposes to Q itself, and --accept-for-them')
      say('                     answers as Q, so the test account can hand')
      say('                     him back in the real screen.')
      return
    }

    if (st.kind !== 'present') {
      say(`${FILE} is ${st.kind}: run --up first.`)
      process.exit(2)
    }
    /* the tag was set above, before any subcommand could write */
    const notes = (st.journal.notes ?? {}) as { myClub?: string; P?: string; Q?: string }
    const P = String(notes.P), Q = String(notes.Q)
    const mgrOf = async (club: string) =>
      String(await val('select claimed_by from clubs where id=$1', [club]))

    if (process.argv.includes('--propose-to-me')) {
      /* P asks to borrow one of our men. A fee, so the money is exercised. */
      const man = await one(
        `select id, name, overall_rating, age, loan_fee_cap(overall_rating, age) as cap
           from players
          where club_id=$1 and academy_club_id is null and position <> 'GK'
            and owner_club_id is null
            and coalesce(squad_role,'') <> 'Starting XI'
            and coalesce(not_for_sale,false) = false
          order by overall_rating desc limit 1`, [String(notes.myClub)])
      if (!man.id) throw new Error('no lendable man at the test club')
      const fee = Number(man.cap)
      const r = (await one('select propose_loan($1,$2,$3) as r',
        [await mgrOf(P), String(man.id), fee])).r as Row
      say(`P asked for ${String(man.name)} (rated ${String(man.overall_rating)})`)
      say(`   fee ${fee}, which is the cap for him`)
      say(`   loan ${String(r.id)}, status ${String(await val(
        'select status from loans where id=$1', [String(r.id)]))}`)
      say('   -> now ACCEPT it in the real screen at /loans')
      return
    }

    const acc = process.argv.indexOf('--accept-for-them')
    if (acc >= 0) {
      const loan = process.argv[acc + 1]
      if (!loan) throw new Error('give the loan id')
      const owner = String(await val('select owner_club_id from loans where id=$1', [loan]))
      const r = (await one('select answer_loan($1,$2,$3) as r',
        [await mgrOf(owner), loan, 'accept'])).r as Row
      say(`accepted as the owner: ${JSON.stringify(r)}`)
      say('   -> now the test account is the borrower; hand him back at /loans')
      return
    }

    say('Pass one of --up, --propose-to-me, --accept-for-them <id>, --state, --down')
    void Q
  } finally {
    /* the run tag must not go back to the session-mode pooler still set */
    try { await releaseCapture(c) } catch { /* already gone */ }
    await c.end()
  }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
