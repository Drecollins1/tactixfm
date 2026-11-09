/**
 * Tactix FM — a test manager on the bench, and a forfeit to look at
 * (chat 60)
 *
 *   npx --yes tsx sim/bench-test-account.ts setup
 *   npx --yes tsx sim/bench-test-account.ts teardown
 *
 * THE BENCH ONLY, AND IT WRITES. Ola, chat 60: "Close visual verification
 * using a dedicated bench test account, without using existing managers'
 * credentials."
 *
 * So this makes one, from nothing:
 *
 *   setup     creates an auth user, a manager row, claims a club for it,
 *             and resolves two fixtures in that club's league -- one
 *             walkover and one double forfeit -- so the league table and
 *             the fixtures list have something to draw
 *   teardown  undoes all of it: the forfeits, the league rows, the claim,
 *             the manager and the auth user
 *
 * THE PASSWORD IS GENERATED AND WRITTEN TO A GITIGNORED FILE, never to the
 * terminal and never into this source. It belongs to an account on a
 * rehearsal database that holds no real person's data, and it is deleted
 * at teardown.
 *
 * Production cannot be reached: the connection comes from .env.test.local,
 * and the project ref is checked before anything is written.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'
const CREDENTIALS = '.bench-test-account.local'

const test: Record<string, string> = {}
for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  test[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

const pg = test.TEST_PG ?? ''
const url = test.TEST_SUPABASE_URL ?? ''
if (!pg.includes(BENCH_REF) || !url.includes(BENCH_REF)
    || pg.includes(PRODUCTION_REF) || url.includes(PRODUCTION_REF)) {
  console.error(`REFUSING TO RUN: that is not the bench (${BENCH_REF}).`)
  process.exit(2)
}

const EMAIL = 'bench-tester@tactixfm.invalid'
const USERNAME = 'Bench Tester'

const say = (s = '') => console.log(s)

async function setup() {
  const admin = createClient(url, test.TEST_SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows

  try {
    // ---- the account ----------------------------------------------------
    // `.invalid` is reserved by RFC 2606 and can never be delivered to, so
    // this address cannot belong to a real person even by coincidence
    const password = `Bench-${randomBytes(12).toString('base64url')}`

    const existing = await q('select id from auth.users where email = $1', [EMAIL])
    let userId: string
    if (existing.length > 0) {
      userId = existing[0].id as string
      await admin.auth.admin.updateUserById(userId, { password })
      say(`   reusing the test account (${userId.slice(0, 8)})`)
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: EMAIL,
        password,
        email_confirm: true,
      })
      if (error || !data.user) throw new Error(`could not create the user: ${error?.message}`)
      userId = data.user.id
      say(`   created the test account (${userId.slice(0, 8)})`)
    }

    await q(
      `insert into managers (id, username, email, coins, cash_balance)
       values ($1, $2, $3, 30000, 0)
       on conflict (id) do update set username = excluded.username`,
      [userId, USERNAME, EMAIL])

    // ---- a club for it, one nobody else has -----------------------------
    const club = (await q(
      `select c.id, c.name, lc.league_id
         from clubs c join league_clubs lc on lc.club_id = c.id
        where c.claimed_by is null or c.claimed_by = $1
        order by c.claimed_by nulls last, c.name limit 1`, [userId]))[0]
    if (!club) throw new Error('the bench has no unclaimed club in a league')

    await q(
      `update clubs set claimed_by = $1, manager_id = $1,
              setup_completed_at = coalesce(setup_completed_at, now()),
              squad_selected_at = coalesce(squad_selected_at, now())
        where id = $2`, [userId, club.id])
    say(`   claimed ${club.name}`)

    // ---- something to look at -------------------------------------------
    /**
     * TWO FIXTURES IN HIS OWN LEAGUE, one each kind, so the fixtures list
     * shows both rows and the table grows an F column with a real number
     * in it. Resolved through resolve_forfeit -- the real function -- so
     * what is on screen is what the policy would actually produce.
     */
    const fixtures = await q(
      `select id, home_club_id, away_club_id from matches
        where league_id = $1 and status = 'scheduled'
          and (home_club_id = $2 or away_club_id = $2)
        order by match_date limit 2`, [club.league_id, club.id])
    if (fixtures.length < 2) throw new Error('not enough scheduled fixtures for that club')

    // the first: his opponent could not field a side, so he wins it
    const first = fixtures[0]
    const theyAreAway = first.home_club_id === club.id
    await q('select resolve_forfeit($1, $2)', [first.id, theyAreAway ? 'away' : 'home'])
    say(`   fixture 1 -> walkover ${theyAreAway ? 'to' : 'against'} him`)

    // the second: neither club could, so it is a double forfeit
    await q('select resolve_forfeit($1, $2)', [fixtures[1].id, 'both'])
    say('   fixture 2 -> double forfeit')

    /**
     * AND ONE ABANDONED IN PLAY, which is the other half of the policy and
     * the only way to see the awarded score differ from the played one on
     * screen. Written straight onto the row rather than through
     * save_advance: the engine's write-back is tested in sim/abandoned.ts,
     * and what is wanted here is the stored shape the pages read.
     */
    const third = (await q(
      `select id, home_club_id from matches
        where league_id = $1 and status = 'scheduled'
          and (home_club_id = $2 or away_club_id = $2)
        order by match_date limit 1`, [club.league_id, club.id]))[0]
    if (third) {
      const hisHome = third.home_club_id === club.id
      // played 2-1 to him, awarded 3-0: the case where the two differ
      await q(
        `update matches
            set status = 'completed', stats_applied = true, fatigue_applied = true,
                home_score = $2::int, away_score = $3::int,
                forfeit = $4::text,
                abandoned = jsonb_build_object('minute', 63, 'side', $4::text,
                              'men', jsonb_build_object('home', $5::int, 'away', $6::int)),
                awarded_home = $7::int, awarded_away = $8::int
          where id = $1::uuid`,
        [third.id,
          hisHome ? 2 : 1, hisHome ? 1 : 2,
          hisHome ? 'away' : 'home',
          hisHome ? 10 : 6, hisHome ? 6 : 10,
          hisHome ? 3 : 0, hisHome ? 0 : 3])
      await q(
        `update league_clubs set played = played + 1, won = won + 1,
                goals_for = goals_for + 3, points = points + 3
          where league_id = $1 and club_id = $2`, [club.league_id, club.id])
      say('   fixture 3 -> abandoned at 63 minutes, played 2-1, awarded 3-0')
    }

    writeFileSync(CREDENTIALS,
      `# A throwaway account on the BENCH (${BENCH_REF}). Not production.\n`
      + `# Deleted by: npx tsx sim/bench-test-account.ts teardown\n`
      + `BENCH_TEST_EMAIL=${EMAIL}\n`
      + `BENCH_TEST_PASSWORD=${password}\n`
      + `BENCH_TEST_CLUB=${club.name}\n`, 'utf8')

    say('')
    say(`   credentials written to ${CREDENTIALS} (gitignored)`)
    say(`   club: ${club.name}`)
    say('')
    say('   now:  node sim/bench-dev.mjs      then sign in at localhost:3100/login')
    say('   after: npx --yes tsx sim/bench-test-account.ts teardown')
  } finally {
    await c.end()
  }
}

async function teardown() {
  const admin = createClient(url, test.TEST_SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows

  try {
    const user = (await q('select id from auth.users where email = $1', [EMAIL]))[0]

    // every forfeit and abandonment anywhere on the bench, whoever made it
    const put = await q(
      `update matches set status = 'scheduled', forfeit = null, abandoned = null,
              home_score = null, away_score = null, awarded_home = null,
              awarded_away = null, stats_applied = false, fatigue_applied = false
        where forfeit is not null or abandoned is not null returning id`)
    say(`   ${put.length} fixture${put.length === 1 ? '' : 's'} put back to scheduled`)

    await q(`update league_clubs set played = 0, won = 0, drawn = 0, lost = 0,
               forfeited = 0, goals_for = 0, goals_against = 0, points = 0`)
    say('   league rows reset')

    if (user) {
      const claimed = await q(
        `update clubs set claimed_by = null, manager_id = null,
                setup_completed_at = null, squad_selected_at = null
          where claimed_by = $1 returning name`, [user.id])
      for (const r of claimed) say(`   released ${r.name}`)
      await q('delete from managers where id = $1', [user.id])
      const { error } = await admin.auth.admin.deleteUser(user.id as string)
      say(error ? `   could not delete the auth user: ${error.message}`
        : '   auth user deleted')
    } else {
      say('   no test account to remove')
    }

    if (existsSync(CREDENTIALS)) {
      rmSync(CREDENTIALS)
      say(`   ${CREDENTIALS} deleted`)
    }

    const left = await q(
      `select (select count(*)::int from matches where forfeit is not null) as forfeits,
              (select count(*)::int from matches where status <> 'scheduled') as not_scheduled,
              (select count(*)::int from league_clubs where played > 0) as moved,
              (select count(*)::int from auth.users where email = $1) as accounts`,
      [EMAIL])
    say('')
    say(`   left behind: ${JSON.stringify(left[0])}`)
  } finally {
    await c.end()
  }
}

const what = process.argv[2]
say(`BENCH TEST ACCOUNT   ${BENCH_REF}`)
if (what === 'setup') setup().catch((e) => { console.error(e); process.exit(1) })
else if (what === 'teardown') teardown().catch((e) => { console.error(e); process.exit(1) })
else {
  console.error('usage: bench-test-account.ts setup | teardown')
  process.exit(2)
}
void randomUUID
