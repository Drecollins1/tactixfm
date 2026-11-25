/**
 * Tactix FM — a bench manager with wage statements waiting, for the real
 * dashboard  (113)
 *
 *   npx --yes tsx sim/wages-stage-dashboard.ts setup
 *   npx --yes tsx sim/wages-stage-dashboard.ts settle      one more, later
 *   npx --yes tsx sim/wages-stage-dashboard.ts teardown
 *
 * THE BENCH ONLY, AND IT WRITES. sim/benchOnly.ts checks the address and
 * asks the cluster which it is before anything is written.
 *
 * WHY IT EXISTS. /dev/finances renders the components from fixtures, which
 * proves what they look like and nothing about the dashboard: whether the
 * pop-up opens by itself, whether the sixty-second poll finds a statement
 * that settled while the manager sat there, whether a dismissal that fails
 * puts the statement back. Those are properties of the page, and the only
 * way to see them is to sign in and look.
 *
 * `settle` is the whole point of the second command: run it while the
 * dashboard is open and a NEW statement appears for a match that finished
 * while the manager was sitting on the page. That is the case the first
 * version of the dashboard got wrong -- it loaded finances once, on entry.
 *
 * THE PASSWORD IS GENERATED AND WRITTEN TO A GITIGNORED FILE, never to the
 * terminal and never into this source. It belongs to an account on a
 * rehearsal database that holds no real person's data, and it is deleted at
 * teardown.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const CREDENTIALS = '.bench-test-account.local'
const EMAIL = 'wages-dashboard@tactixfm.invalid'
const USERNAME = 'Wages Tester'

const test: Record<string, string> = {}
for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  test[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

const say = (s = '') => console.log(s)
type Row = Record<string, unknown>

async function open() {
  const conn = test.TEST_PG ?? ''
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await requireBenchServer(c, ref)
  const admin = createClient(test.TEST_SUPABASE_URL ?? '',
    test.TEST_SUPABASE_SECRET_KEY ?? '',
    { auth: { persistSession: false, autoRefreshToken: false } })
  const q = async (s: string, p: unknown[] = []) =>
    (await c.query(s, p)).rows as Row[]
  return { c, admin, q }
}

/** one settled statement for this club, charged or preview */
async function statement(q: (s: string, p?: unknown[]) => Promise<Row[]>,
                         club: string, mgr: string, mode: string,
                         opponent: string, result: string,
                         before: number, income: number, bill: number,
                         paid: number, minutesAgo: number) {
  const rows = await q(
    `insert into match_finances (match_id, club_id, club_name,
        opponent_club_id, opponent_name, league_id, league_name, round, home,
        kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
        wage_bill, own_bill, settled_at, result, balance_before, income,
        wages_paid, relief_applied, debt_repaid, unpaid_added, debt_after,
        balance_after)
     select gen_random_uuid(), $1::uuid, c.name, null, $3::text,
            gen_random_uuid(), 'Bronze League 1', 14, true,
            now() - ($10::text || ' minutes')::interval, $2::text,
            $4::uuid, $5::text, 22,
            $8::int, $8::int,
            now() - ($10::text || ' minutes')::interval, $6::text,
            $7::int, $9::int,
            $11::int, 0, 0, 0, 0, $7::int + $9::int - $11::int
       from clubs c where c.id = $1::uuid returning id`,
    [club, mode, opponent, mgr, USERNAME, result, before, bill, income,
     String(minutesAgo), paid])
  return String(rows[0].id)
}

async function setup() {
  const { c, admin, q } = await open()
  try {
    const password = `Bench-${randomBytes(12).toString('base64url')}`
    const found = await q('select id from auth.users where email = $1', [EMAIL])
    let userId: string
    if (found.length > 0) {
      userId = String(found[0].id)
      await admin.auth.admin.updateUserById(userId, { password })
      say('   reusing the test account')
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: EMAIL, password, email_confirm: true,
      })
      if (error || !data.user) throw new Error(`could not create: ${error?.message}`)
      userId = data.user.id
      say('   created the test account')
    }

    await q(`insert into managers (id, username, email, coins, cash_balance)
             values ($1, $2, $3, 131400, 0)
             on conflict (id) do update set username = excluded.username,
               coins = 131400`, [userId, USERNAME, EMAIL])

    const club = (await q(
      `select c.id, c.name from clubs c
        join league_clubs lc on lc.club_id = c.id
       where c.claimed_by is null or c.claimed_by = $1
       order by c.claimed_by nulls last, c.name limit 1`, [userId]))[0]
    if (!club) throw new Error('the bench has no unclaimed club in a league')

    await q(`update clubs set claimed_by = $1, manager_id = $1,
                    setup_completed_at = coalesce(setup_completed_at, now()),
                    squad_selected_at = coalesce(squad_selected_at, now())
              where id = $2`, [userId, club.id])

    await q('delete from wage_ledger where club_id = $1', [club.id])
    await q('delete from wage_credits where club_id = $1', [club.id])
    await q('delete from match_finances where club_id = $1', [club.id])

    /* two waiting, so Previous and Next both have something to do */
    await statement(q, String(club.id), userId, 'preview', 'Kano Pillars',
      'win', 128400, 3000, 540, 0, 90)
    await statement(q, String(club.id), userId, 'preview', 'Enyimba',
      'loss', 131400, 0, 540, 0, 30)

    writeFileSync(CREDENTIALS,
      `# sim/wages-stage-dashboard.ts -- a BENCH account. Deleted at teardown.\n`
      + `BENCH_EMAIL=${EMAIL}\nBENCH_PASSWORD=${password}\n`
      + `BENCH_CLUB=${String(club.name)}\n`)
    say(`   claimed ${String(club.name)}, two statements waiting`)
    say(`   credentials in ${CREDENTIALS}`)
  } finally { await c.end() }
}

async function settle() {
  const { c, q } = await open()
  try {
    const club = (await q(
      `select c.id from clubs c join managers m on m.id = c.claimed_by
        where m.email = $1`, [EMAIL]))[0]
    if (!club) throw new Error('run setup first')
    const mgr = (await q('select id from managers where email = $1', [EMAIL]))[0]
    const id = await statement(q, String(club.id), String(mgr.id), 'preview',
      'Rivers United', 'draw', 131400, 1000, 540, 0, 0)
    say(`   a third statement settled just now (${id.slice(0, 8)})`)
    say('   the open dashboard should offer it within a minute')
  } finally { await c.end() }
}

async function teardown() {
  const { c, admin, q } = await open()
  try {
    const user = (await q('select id from auth.users where email = $1', [EMAIL]))[0]
    if (user) {
      const club = (await q('select id from clubs where claimed_by = $1',
        [user.id]))[0]
      if (club) {
        await q('delete from wage_ledger where club_id = $1', [club.id])
        await q('delete from wage_credits where club_id = $1', [club.id])
        await q('delete from match_finances where club_id = $1', [club.id])
        await q(`update clubs set claimed_by = null, manager_id = null,
                        setup_completed_at = null, squad_selected_at = null
                  where id = $1`, [club.id])
      }
      await q('delete from managers where id = $1', [user.id])
      await admin.auth.admin.deleteUser(String(user.id)).catch(() => {})
      say('   account, club and statements removed')
    } else say('   nothing to remove')
    if (existsSync(CREDENTIALS)) rmSync(CREDENTIALS)
  } finally { await c.end() }
}

const what = process.argv[2] ?? 'setup'
const run = what === 'teardown' ? teardown : what === 'settle' ? settle : setup
run().catch(e => { console.error(e); process.exit(1) })
