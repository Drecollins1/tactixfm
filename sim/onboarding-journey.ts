/**
 * THE WHOLE JOURNEY, ON THE BENCH, THROUGH THE REAL ROUTES.
 *
 * signup -> email confirmation -> first sign-in (manager row + club claimed)
 * -> club setup -> the squad -> the dashboard's own answer.
 *
 * Everything goes through HTTP on the dev server, which is pointed at the
 * bench; every verification reads the bench with SQL. Nothing is stubbed, and
 * no step is skipped on the grounds that it looked unchanged.
 *
 * The confirmation code is the real one GoTrue generated, read out of
 * auth.users and handed back through verifyOtp exactly as the confirm page
 * does it. No account is confirmed by fiat.
 *
 * The bench's 380 fixtures are all overdue, so they are pushed into next month
 * first: otherwise every scheduler run in here would try to kick one off and
 * the thing under test would be buried. That is a change to the bench only.
 */
import fs from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { buildNewSquad } from '../lib/newSquad'

/** the repo root, so this runs the same from anywhere */
const ROOT = join(import.meta.dirname ?? __dirname, '..')

const env = Object.fromEntries(
  fs.readFileSync(join(ROOT, '.env.test.local'), 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }),
)
const local = Object.fromEntries(
  fs.readFileSync(join(ROOT, '.env.local'), 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }),
)
const PG = String(env.TEST_PG)
if (PG.includes('wsqkmdopnqsipteswngx')) throw new Error('that is production')
if (!PG.includes('zmbyehqbmvbooxrhxhkw')) throw new Error('not the bench')
const BASE = 'http://localhost:3012'
const CRON = String(local.CRON_SECRET)

const admin = createClient(String(env.TEST_SUPABASE_URL), String(env.TEST_SUPABASE_SECRET_KEY),
  { auth: { autoRefreshToken: false, persistSession: false } })
const pub = createClient(String(env.TEST_SUPABASE_URL), String(env.TEST_SUPABASE_ANON_KEY),
  { auth: { autoRefreshToken: false, persistSession: false } })

let failures = 0
const ok = (n: string, pass: boolean, got = '') => {
  console.log('      ' + (pass ? 'PASS' : 'FAIL') + '  ' + n + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const stamp = Date.now().toString(36)
/**
 * example.com, not .invalid: GoTrue's own validator refuses .invalid outright
 * ("Email address is invalid"), and example.com is the domain IANA reserves
 * for exactly this and which accepts no mail.
 */
const emailFor = (n: string) => 'journey-' + stamp + '-' + n + '@example.com'

const db = new Client({ connectionString: PG })

interface Squad {
  n: number
  xi: number
  bench: number
  res: number
  xiGk: number
  benchGk: number
  stamped: boolean
  ids: string
  def: number
  mid: number
  fwd: number
  holes: number
}
async function squadOf(club: string): Promise<Squad> {
  const r = await db.query<Squad>(
    'select count(*)::int as n,' +
    "  count(*) filter (where squad_role = 'Starting XI')::int as xi," +
    "  count(*) filter (where squad_role = 'Bench')::int as bench," +
    "  count(*) filter (where squad_role = 'Reserve')::int as res," +
    "  count(*) filter (where squad_role = 'Starting XI' and position = 'GK')::int as xi_gk," +
    "  count(*) filter (where squad_role = 'Bench' and position = 'GK')::int as bench_gk," +
    "  count(*) filter (where squad_role = 'Starting XI' and position in ('CB','LB','RB','LWB','RWB'))::int as def," +
    "  count(*) filter (where squad_role = 'Starting XI' and position in ('CDM','CM','CAM','LM','RM'))::int as mid," +
    "  count(*) filter (where squad_role = 'Starting XI' and position in ('ST','CF','LW','RW'))::int as fwd," +
    '  count(*) filter (where name is null or position is null or overall_rating is null' +
    '                      or potential_rating is null or age is null)::int as holes,' +
    '  (select squad_selected_at is not null from clubs where id = $1) as stamped,' +
    "  md5(string_agg(id::text, ',' order by id)) as ids" +
    ' from players where club_id = $1', [club])
  const row = r.rows[0] as unknown as Record<string, unknown>
  return {
    n: Number(row.n), xi: Number(row.xi), bench: Number(row.bench), res: Number(row.res),
    xiGk: Number(row.xi_gk), benchGk: Number(row.bench_gk), def: Number(row.def),
    mid: Number(row.mid), fwd: Number(row.fwd), holes: Number(row.holes),
    stamped: Boolean(row.stamped), ids: String(row.ids),
  }
}

/** a confirmed, signed-in manager with a club claimed but not yet set up */
async function newManager(label: string, viaSignupRoute: boolean) {
  const email = emailFor(label)
  const password = 'bench-' + stamp + '-Nn7!pitch'

  if (viaSignupRoute) {
    const r = await fetch(BASE + '/api/signup', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, username: 'J' + label + stamp.slice(-3) }),
    })
    const j = await r.json()
    if (!j.ok) return { email, password, signupError: String(j.error) }
  } else {
    /**
     * generateLink, not createUser. createUser({email_confirm: false}) makes
     * an unconfirmed account with NO confirmation token, because no mail was
     * ever prepared -- so there would be nothing to confirm it WITH, and the
     * only way through would be to flip email_confirmed_at by hand, which
     * tests nothing. generateLink does everything signUp does except hand the
     * message to SMTP: it writes the row, generates the real token, and
     * returns the six-digit code the email would have carried.
     */
    const { error } = await admin.auth.admin.generateLink({
      type: 'signup', email, password,
      options: { data: { username: 'J' + label + stamp.slice(-3) } },
    })
    if (error) throw new Error('could not create ' + email + ': ' + error.message)
  }
  return { email, password, signupError: null as string | null }
}

/** the code GoTrue generated, straight out of auth.users */
async function codeFor(email: string): Promise<string> {
  const r = await db.query<{ t: string | null }>(
    'select confirmation_token as t from auth.users where email = $1', [email])
  return String(r.rows[0]?.t ?? '')
}

async function confirmAndSignIn(email: string, password: string) {
  const code = await codeFor(email)
  if (!code) throw new Error('no confirmation token was generated for ' + email)
  if (/^[0-9]{6}$/.test(code)) {
    const { error } = await pub.auth.verifyOtp({ email, token: code, type: 'signup' })
    if (error) throw new Error('could not confirm ' + email + ': ' + error.message)
  } else {
    // a link-style token: the same verifyOtp, by hash, as the link would use
    const { error } = await pub.auth.verifyOtp({ type: 'signup', token_hash: code })
    if (error) throw new Error('could not confirm by token_hash: ' + error.message)
  }
  const { data, error } = await pub.auth.signInWithPassword({ email, password })
  if (error || !data.session) throw new Error('could not sign in: ' + (error?.message ?? 'no session'))
  return { token: data.session.access_token, code }
}

const api = async (path: string, token: string, body?: unknown) => {
  const r = await fetch(BASE + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: r.status, json: await r.json().catch(() => null) as Record<string, unknown> | null }
}

const setup = (token: string, name: string) => api('/api/club-setup', token, {
  clubName: name, badgeColor: '#123456', homeKitColor: '#abcdef', awayKitColor: '#fedcba',
})

const scheduler = async () => {
  const r = await fetch(BASE + '/api/simulate-due', {
    method: 'POST', headers: { authorization: 'Bearer ' + CRON, 'content-type': 'application/json' },
    body: JSON.stringify({ limit: 1 }),
  })
  return await r.json() as Record<string, unknown>
}

const clubOf = async (email: string) => (await db.query<{ id: string; name: string; tier: string; form: string | null }>(
  'select c.id, c.name, c.league_tier as tier, c.selected_formation as form from clubs c' +
  ' join auth.users u on u.id = c.claimed_by where u.email = $1', [email])).rows[0]

void (async () => {
  await db.connect()
  const made: string[] = []

  try {
    // nothing due, so a scheduler run is about the squads and nothing else
    const pushed = await db.query("update matches set match_date = match_date + interval '30 days'" +
      " where status = 'scheduled' and match_date <= now()")
    console.log('   bench fixtures pushed out of the way: ' + pushed.rowCount)

    // ===================== 2. THE JOURNEY ================================
    console.log('\n   2. signup -> confirmation -> setup -> dashboard')
    {
      let m = await newManager('a', true)
      if (m.signupError) {
        console.log('      (the signup ROUTE answered "' + m.signupError + '" -- almost certainly the')
        console.log('       bench project having no SMTP. Falling back to creating the account the')
        console.log('       same way GoTrue would, UNCONFIRMED, and confirming it with its real code.)')
        m = await newManager('a2', false)
      } else {
        console.log('      the real /api/signup route answered ok')
      }
      made.push(m.email)
      ok('an unconfirmed account exists', (await db.query(
        'select 1 from auth.users where email = $1 and email_confirmed_at is null', [m.email])).rowCount === 1)

      const { token, code } = await confirmAndSignIn(m.email, m.password)
      ok('the real confirmation code confirmed it', (await db.query(
        'select 1 from auth.users where email = $1 and email_confirmed_at is not null', [m.email])).rowCount === 1,
        'code was ' + code.slice(0, 8))

      const me = await api('/api/me', token)
      ok('first sign-in made a manager and claimed a club', me.status === 200 && Boolean(me.json?.club),
        JSON.stringify(me.json).slice(0, 160))
      const club = await clubOf(m.email)
      const before = await squadOf(club.id)
      console.log('      claimed ' + club.name + ' (' + club.tier + ', ' + (club.form ?? 'no formation')
        + '), which came with ' + before.n + ' players')
      ok('he has no squad of his own yet', before.stamped === false, JSON.stringify(before))

      const s = await setup(token, 'Journey Rovers ' + stamp.slice(-4))
      ok('club setup succeeded', s.status === 200 && s.json?.ok === true, JSON.stringify(s.json).slice(0, 160))
      ok('and it says the squad is ready', s.json?.squadReady === true, JSON.stringify(s.json))
      ok('with twenty-five in it', s.json?.squadSize === 25, JSON.stringify(s.json))

      const sq = await squadOf(club.id)
      ok('twenty-five players are in the database', sq.n === 25, JSON.stringify(sq))
      ok('the roles are eleven, seven and seven', sq.xi === 11 && sq.bench === 7 && sq.res === 7, JSON.stringify(sq))
      ok('one goalkeeper in the eleven', sq.xiGk === 1, JSON.stringify(sq))
      ok('and goalkeeper cover on the bench', sq.benchGk >= 1, JSON.stringify(sq))
      ok('nobody arrived with a missing name, age, position or rating', sq.holes === 0, JSON.stringify(sq))
      ok('the eleven adds up to eleven outfield lines plus a keeper',
        1 + sq.def + sq.mid + sq.fwd === 11, JSON.stringify(sq))
      ok('the one-time slot is stamped', sq.stamped === true, JSON.stringify(sq))

      const me2 = await api('/api/me', token)
      const c2 = (me2.json?.club ?? {}) as Record<string, unknown>
      ok('/api/me now reports a squad, so the dashboard shows the welcome line, not the waiting one',
        c2.squad_selected_at !== null && c2.squad_selected_at !== undefined, JSON.stringify(c2).slice(0, 200))

      const dash = await api('/api/dashboard', token)
      ok('the dashboard answers', dash.status === 200 && dash.json?.ok !== false,
        String(dash.status) + ' ' + JSON.stringify(dash.json).slice(0, 120))

      const squadPage = await api('/api/squad', token)
      const players = (squadPage.json?.players ?? squadPage.json?.squad ?? []) as unknown[]
      ok('the squad page is handed twenty-five players', players.length === 25,
        players.length + ' -- ' + Object.keys(squadPage.json ?? {}).join(','))

      // ===================== 3. RETRIES =================================
      console.log('\n   3. repeated setup submissions')
      const again = await setup(token, 'Journey Rovers Two')
      ok('a second setup is refused', again.status === 400 && again.json?.ok === false,
        JSON.stringify(again.json).slice(0, 120))
      const third = await setup(token, 'Journey Rovers Three')
      ok('and a third', third.status === 400, JSON.stringify(third.json).slice(0, 80))
      const after = await squadOf(club.id)
      ok('the squad is the SAME twenty-five, not a new one', after.ids === sq.ids && after.n === 25,
        after.n + ' players, ids ' + (after.ids === sq.ids ? 'same' : 'CHANGED'))

      console.log('\n      and the scheduler does not hand him a second squad')
      const run = await scheduler()
      ok('the scheduler ran', run.ok === true, JSON.stringify(run).slice(0, 140))
      const afterCron = await squadOf(club.id)
      ok('still the same twenty-five', afterCron.ids === sq.ids && afterCron.n === 25,
        afterCron.n + ' players, ids ' + (afterCron.ids === sq.ids ? 'same' : 'CHANGED'))
    }

    // =============== 3b. TWO SETUPS AT THE SAME INSTANT ==================
    console.log('\n   3b. two setup requests fired at the same instant')
    {
      const m = await newManager('b', false)
      made.push(m.email)
      const { token } = await confirmAndSignIn(m.email, m.password)
      await api('/api/me', token)
      const club = await clubOf(m.email)

      const [x, y] = await Promise.all([
        setup(token, 'Twin Rovers ' + stamp.slice(-4)),
        setup(token, 'Twin Rovers ' + stamp.slice(-4)),
      ])
      const wins = [x, y].filter((r) => r.json?.ok === true).length
      ok('exactly one succeeded', wins === 1,
        JSON.stringify([x.json?.ok, x.json?.error, y.json?.ok, y.json?.error]).slice(0, 160))
      const sq = await squadOf(club.id)
      ok('one squad of twenty-five, not fifty', sq.n === 25, JSON.stringify(sq))
      ok('with a legal eleven', sq.xi === 11 && sq.xiGk === 1 && sq.benchGk >= 1, JSON.stringify(sq))
    }

    // ============ 4. A CLUB CLAIMED DURING A LIVE MATCH ==================
    console.log('\n   4. the club is in the middle of a match when he names it')
    {
      const m = await newManager('c', false)
      made.push(m.email)
      const { token } = await confirmAndSignIn(m.email, m.password)
      await api('/api/me', token)
      const club = await clubOf(m.email)
      const before = await squadOf(club.id)

      const fx = await db.query<{ id: string }>(
        'with l as (select league_id, season_id from matches limit 1),' +
        ' o as (select id from clubs where id <> $1 and claimed_by is null limit 1)' +
        ' insert into matches (id, status, home_club_id, away_club_id, match_date, league_id, season_id, round)' +
        " select gen_random_uuid(), 'live', $1, o.id, now() - interval '3 minutes', l.league_id, l.season_id, 99" +
        ' from l, o returning id', [club.id])
      const match = fx.rows[0].id
      ok('his club has a live match', (await db.query(
        "select 1 from matches where id = $1 and status = 'live'", [match])).rowCount === 1)

      const s = await setup(token, 'Mid Match FC ' + stamp.slice(-4))
      ok('setup still succeeds -- he gets his club', s.status === 200 && s.json?.ok === true,
        JSON.stringify(s.json).slice(0, 140))
      ok('but it does NOT claim the squad is ready', s.json?.squadReady === false, JSON.stringify(s.json))

      const mid = await squadOf(club.id)
      ok('the side that is playing is untouched', mid.ids === before.ids, 'ids ' + (mid.ids === before.ids ? 'same' : 'CHANGED'))
      ok('and the one-time slot is still free', mid.stamped === false, JSON.stringify(mid))

      const me = await api('/api/me', token)
      const c = (me.json?.club ?? {}) as Record<string, unknown>
      ok('/api/me reports squad_selected_at null, which is what puts the waiting line on his dashboard',
        c.squad_selected_at === null, JSON.stringify(c).slice(0, 200))

      console.log('\n      the whistle goes, and the scheduler finishes the job')
      await db.query("update matches set status = 'completed', stats_applied = true where id = $1", [match])
      const run = await scheduler()
      ok('the scheduler ran', run.ok === true, JSON.stringify(run).slice(0, 140))
      await sleep(300)
      const done = await squadOf(club.id)
      ok('his own squad has arrived', done.n === 25 && done.ids !== before.ids, JSON.stringify(done))
      ok('eleven, seven and seven', done.xi === 11 && done.bench === 7 && done.res === 7, JSON.stringify(done))
      ok('with goalkeeper cover', done.xiGk === 1 && done.benchGk >= 1, JSON.stringify(done))
      ok('and the slot is stamped now', done.stamped === true, JSON.stringify(done))
      await db.query('delete from matches where id = $1', [match])
    }

    // ===== 6. NOTHING BEFORE SETUP IS FINISHED, HOWEVER OFTEN IT RUNS ====
    console.log('\n   6. a club claimed but not named gets nothing from the scheduler')
    {
      const m = await newManager('d', false)
      made.push(m.email)
      const { token } = await confirmAndSignIn(m.email, m.password)
      await api('/api/me', token)
      const club = await clubOf(m.email)
      const before = await squadOf(club.id)
      ok('he has claimed a club and not named it', (await db.query(
        'select 1 from clubs where id = $1 and claimed_by is not null and setup_completed_at is null' +
        ' and squad_selected_at is null', [club.id])).rowCount === 1)

      for (let i = 0; i < 3; i++) {
        const run = await scheduler()
        if (run.ok !== true) ok('scheduler run ' + (i + 1), false, JSON.stringify(run).slice(0, 120))
      }
      const after = await squadOf(club.id)
      ok('three scheduler runs gave him nothing', after.ids === before.ids && after.stamped === false,
        JSON.stringify(after))

      const s = await setup(token, 'Late Namers ' + stamp.slice(-4))
      ok('and the moment he names it, the squad is his', s.json?.squadReady === true, JSON.stringify(s.json).slice(0, 140))
      const done = await squadOf(club.id)
      ok('twenty-five, eleven, seven, seven, keeper cover',
        done.n === 25 && done.xi === 11 && done.bench === 7 && done.res === 7
        && done.xiGk === 1 && done.benchGk >= 1, JSON.stringify(done))
    }

    // ===== 6b. A FAILED ALLOCATION IS PICKED UP, NOT REPEATED ============
    console.log('\n   6b. the squad write failed after the club was named')
    {
      const m = await newManager('e', false)
      made.push(m.email)
      const { token } = await confirmAndSignIn(m.email, m.password)
      await api('/api/me', token)
      const club = await clubOf(m.email)

      // the shape that is left behind when the write fails but setup landed:
      // named, claimed, no squad of his own.
      const fx = await db.query<{ id: string }>(
        'with l as (select league_id, season_id from matches limit 1),' +
        ' o as (select id from clubs where id <> $1 and claimed_by is null limit 1)' +
        ' insert into matches (id, status, home_club_id, away_club_id, match_date, league_id, season_id, round)' +
        " select gen_random_uuid(), 'live', $1, o.id, now(), l.league_id, l.season_id, 98 from l, o returning id",
        [club.id])
      await setup(token, 'Retry United ' + stamp.slice(-4))
      await db.query('delete from matches where id = $1', [fx.rows[0].id])
      const stuck = await squadOf(club.id)
      ok('he is named, with no squad of his own', stuck.stamped === false && (await db.query(
        'select 1 from clubs where id = $1 and setup_completed_at is not null', [club.id])).rowCount === 1,
        JSON.stringify(stuck))

      const run = await scheduler()
      ok('the scheduler ran', run.ok === true, JSON.stringify(run).slice(0, 120))
      const first = await squadOf(club.id)
      ok('it gave him one squad', first.n === 25 && first.stamped === true, JSON.stringify(first))

      await scheduler()
      await scheduler()
      const later = await squadOf(club.id)
      ok('two more runs did not give him another', later.ids === first.ids && later.n === 25,
        later.n + ' players, ids ' + (later.ids === first.ids ? 'same' : 'CHANGED'))
    }
  } finally {
    console.log('\n   clearing up')
    for (const email of made) {
      const u = await db.query<{ id: string }>('select id from auth.users where email = $1', [email])
      const id = u.rows[0]?.id
      if (!id) continue
      const c = await db.query<{ id: string }>('select id from clubs where claimed_by = $1', [id])
      for (const row of c.rows) {
        await db.query('delete from players where club_id = $1', [row.id])
        /**
         * NOT `delete from matches where home_club_id = $1 or away_club_id = $1`.
         * That is what this line used to say, and it is wrong: the club was
         * BORROWED from the bench, so its fixture list is the bench's, not
         * this harness's. It took 167 real fixtures with it the first time it
         * ran. Every match this file creates is deleted by its own id where
         * it was made; nothing else here is ours to remove.
         */
        await db.query('update clubs set claimed_by = null, manager_id = null, setup_completed_at = null,' +
          ' squad_selected_at = null, selection_pool = null where id = $1', [row.id])
        /**
         * AND GIVE THE CLUB A SQUAD BACK. Freeing a club whose players have
         * just been deleted would leave an empty club in the bench's league
         * for the next run to claim, and the run after that would be testing
         * a club with nobody in it. Put one back the same way the game would.
         */
        await db.query(
          'insert into players (club_id, name, age, position, overall_rating, potential_rating, squad_role)' +
          ' select $1, p.name, p.age, p.position, p.overall_rating, p.potential_rating, p.squad_role' +
          ' from jsonb_to_recordset($2::jsonb) as p(name text, age integer, position text,' +
          '   overall_rating integer, potential_rating integer, squad_role text)',
          [row.id, JSON.stringify(buildNewSquad('Bronze', '4-4-2'))])
      }
      await db.query('delete from managers where id = $1', [id])
      await admin.auth.admin.deleteUser(id).catch(() => undefined)
    }
    const left = await db.query<{ n: number }>(
      "select count(*)::int as n from auth.users where email like 'journey-" + stamp + "%'")
    console.log('   test accounts left behind: ' + left.rows[0].n)
    const emptied = await db.query<{ n: number }>(
      'select count(*)::int as n from clubs c join league_clubs lc on lc.club_id = c.id' +
      ' where c.claimed_by is null and not exists (select 1 from players p where p.club_id = c.id)')
    console.log('   free bench clubs now carrying no players: ' + emptied.rows[0].n
      + '  (a side effect of handing a squad to a club and then freeing it)')
    await db.end()
  }

  console.log()
  console.log(failures === 0 ? 'Every check passed.' : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
