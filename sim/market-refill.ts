/**
 * Tactix FM — the market replenishes keepers, in the same breath (chat 60)
 *
 *   npx --yes tsx sim/market-refill.ts
 *
 * THE BENCH ONLY, AND IT WRITES THERE. It creates a throwaway manager,
 * claims a club, rearranges one tier's shelf, and puts all of it back in a
 * finally block. Production is unreachable: the connection comes from
 * .env.test.local and the project ref is checked before anything loads.
 *
 * WHAT IT HAS TO PROVE
 *
 *   1. A FULL POOL WITH NO KEEPER IN IT still gets keepers. This is the
 *      case the old rule could never recover from: it computed
 *      `missing = POOL_SIZE - count`, found nothing missing, inserted
 *      nothing, and left the tier keeperless for ever however many times
 *      anybody opened the market.
 *   2. They are in THE SAME RESPONSE that triggered the refill -- not the
 *      next one. A manager who is told to go and sign a goalkeeper must
 *      find one when he gets there, not after a reload.
 *   3. Two managers opening the market at the same instant.
 *   4. Two managers buying the SAME keeper at the same instant.
 *
 * IT CALLS THE REAL ROUTE HANDLER, not a copy of its logic and not an
 * HTTP server. app/api/market/route.ts exports GET as an ordinary
 * function; given a Request with a real bearer token it runs the whole
 * path -- auth, the top-ups, the pool read -- which is the only way to
 * test (2) honestly. The ordering that makes (2) true is one `await` in
 * that file, and an assertion about the shape of the code would not
 * notice if somebody moved it.
 */
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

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

// the names the app reads. Set BEFORE any module that builds a client is
// imported, which is why every import below is dynamic.
process.env.NEXT_PUBLIC_SUPABASE_URL = url
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = test.TEST_SUPABASE_ANON_KEY
process.env.SUPABASE_SECRET_KEY = test.TEST_SUPABASE_SECRET_KEY

const EMAIL = 'market-refill@tactixfm.invalid'
const POOL_SIZE = 30

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

async function main() {
  const { Client } = await import('pg')
  const { createClient } = await import('@supabase/supabase-js')
  const { keeperFloor } = await import('../lib/keeperFloor')
  const route = await import('../app/api/market/route')

  const admin = createClient(url, test.TEST_SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const anon = createClient(url, test.TEST_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows

  say(`THE MARKET REFILLS KEEPERS   bench ${BENCH_REF}`)

  const undo: (() => Promise<unknown>)[] = []
  let userId = ''
  let parked: string[] = []
  /**
   * EVERY FREE AGENT THAT EXISTED BEFORE THIS RAN.
   *
   * The function under test INSERTS PLAYERS -- that is its whole job --
   * so restoring columns is not enough: the rows it generated have to go
   * too, or every run leaves a bigger shelf behind than it found. The
   * first two runs of this file inflated the bench's Silver pool from 39
   * free agents to 52, with 19 goalkeepers in it, and left three keepers
   * with no tier at all.
   *
   * Anything free at the end that was not free at the start, and that no
   * market_log row refers to, was made here and is deleted here.
   */
  let knownFree = new Set<string>()

  try {
    knownFree = new Set((await q(
      'select id from players where club_id is null')).map((r) => String(r.id)))
    say(`   ${knownFree.size} free players on the bench before this ran`)

    /* ------------------------------------------------------- the manager */
    const password = `Bench-${randomBytes(12).toString('base64url')}`
    const existing = await q('select id from auth.users where email = $1', [EMAIL])
    if (existing.length > 0) {
      userId = existing[0].id as string
      await admin.auth.admin.updateUserById(userId, { password })
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: EMAIL, password, email_confirm: true,
      })
      if (error || !data.user) throw new Error(`could not create the user: ${error?.message}`)
      userId = data.user.id
    }
    undo.push(async () => admin.auth.admin.deleteUser(userId))

    await q(
      `insert into managers (id, username, email, coins, cash_balance)
       values ($1, 'Market Refill', $2, 500000, 0)
       on conflict (id) do update set coins = 500000`, [userId, EMAIL])
    undo.push(async () => q('delete from managers where id = $1', [userId]))

    const club = (await q(
      `select c.id, c.name, c.league_tier from clubs c
        where (c.claimed_by is null or c.claimed_by = $1)
          and c.league_tier is not null
        order by c.claimed_by nulls last, c.name limit 1`, [userId]))[0]
    if (!club) throw new Error('the bench has no unclaimed club')
    const tier = String(club.league_tier)

    await q(
      `update clubs set claimed_by = $1, manager_id = $1,
              setup_completed_at = coalesce(setup_completed_at, now()),
              squad_selected_at = coalesce(squad_selected_at, now())
        where id = $2`, [userId, club.id])
    undo.push(async () => q(
      `update clubs set claimed_by = null, manager_id = null,
              setup_completed_at = null, squad_selected_at = null where id = $1`, [club.id]))

    const { data: session, error: signInErr } = await anon.auth.signInWithPassword({
      email: EMAIL, password,
    })
    if (signInErr || !session.session) throw new Error(`could not sign in: ${signInErr?.message}`)
    const token = session.session.access_token

    const managed = Number((await q(
      `select count(*)::int n from clubs where league_tier = $1 and claimed_by is not null`,
      [tier]))[0].n)
    const floor = keeperFloor(managed)
    say(`   ${club.name}, ${tier}: ${managed} managed clubs, floor ${floor}`)

    /* ---------------------------------------- a full pool with no keeper */
    /**
     * The keepers are PARKED rather than deleted -- moved out of the tier
     * and back at the end -- so the bench keeps every row it had.
     */
    const keepers = await q(
      `select id from players where club_id is null and market_tier = $1
         and position = 'GK'`, [tier])
    parked = keepers.map((r) => String(r.id))
    if (parked.length > 0) {
      await q(`update players set market_tier = null where id = any($1::uuid[])`, [parked])
    }
    undo.push(async () => parked.length === 0 ? null : q(
      `update players set market_tier = $1 where id = any($2::uuid[])`, [tier, parked]))

    // and fill it to exactly POOL_SIZE with outfielders, so `missing` is 0
    const before = async () => ({
      pool: Number((await q(
        `select count(*)::int n from players where club_id is null
           and market_tier = $1 and is_star = false and no_fee = false`, [tier]))[0].n),
      gk: Number((await q(
        `select count(*)::int n from players where club_id is null
           and market_tier = $1 and position = 'GK' and is_star = false`, [tier]))[0].n),
    })

    /**
     * THE POOL MUST BE EXACTLY FULL, or this tests the wrong thing.
     *
     * Parking the keepers takes them out of the count as well as off the
     * shelf, so the pool drops below thirty and `missing` is no longer
     * zero -- at which point the old rule WOULD have inserted something,
     * and the decisive case has quietly turned into an ordinary one. The
     * first run of this file sat at 27 and the assertion caught it.
     *
     * Outfielders are BORROWED from another tier rather than created, so
     * the bench ends with the rows it started with.
     */
    let state = await before()
    if (state.pool > POOL_SIZE) {
      const extra = await q(
        `select id from players where club_id is null and market_tier = $1
           and is_star = false and no_fee = false limit $2`,
        [tier, state.pool - POOL_SIZE])
      const ids = extra.map((r) => String(r.id))
      await q(`update players set market_tier = null where id = any($1::uuid[])`, [ids])
      undo.push(async () => q(
        `update players set market_tier = $1 where id = any($2::uuid[])`, [tier, ids]))
    } else if (state.pool < POOL_SIZE) {
      const borrowed = await q(
        `select id, market_tier from players
          where club_id is null and market_tier is not null and market_tier <> $1
            and position <> 'GK' and is_star = false and no_fee = false
          limit $2`, [tier, POOL_SIZE - state.pool])
      for (const row of borrowed) {
        const from = String(row.market_tier)
        const id = String(row.id)
        await q('update players set market_tier = $1 where id = $2', [tier, id])
        undo.push(async () => q('update players set market_tier = $1 where id = $2', [from, id]))
      }
      say(`   borrowed ${borrowed.length} outfielders from other tiers to fill the shelf`)
    }
    state = await before()

    rule('1. A FULL POOL WITH NO KEEPER IN IT')
    say(`   before: ${state.pool} free agents, ${state.gk} keepers`)
    ok('the pool is full, so the old rule would have inserted nothing',
      state.pool >= POOL_SIZE, `${state.pool}`)
    ok('and there is not one goalkeeper for sale', state.gk === 0, `${state.gk}`)

    /* ------------------------------------ the real route, one real request */
    const call = () => route.GET(new Request('http://localhost/api/market', {
      headers: { Authorization: `Bearer ${token}` },
    }))

    const res = await call()
    const body = await res.json() as {
      ok: boolean; tier: string
      pool: { id: string; name: string; position: string; price: number }[]
    }
    ok('the request succeeded', res.status === 200 && body.ok === true, String(res.status))

    const shown = body.pool ?? []
    const shownKeepers = shown.filter((p) => p.position === 'GK')
    say(`   the response carries ${shown.length} players, ${shownKeepers.length} of them keepers`)

    ok('KEEPERS ARE IN THE SAME RESPONSE THAT TRIGGERED THE REFILL',
      shownKeepers.length > 0, `${shownKeepers.length}`)
    ok('and there are at least as many as the floor',
      shownKeepers.length >= floor, `${shownKeepers.length} vs floor ${floor}`)
    ok('each one has a price a manager can act on',
      shownKeepers.every((p) => Number.isFinite(p.price) && p.price >= 0),
      JSON.stringify(shownKeepers.slice(0, 2)))

    const after = await before()
    say(`   after:  ${after.pool} free agents, ${after.gk} keepers`)
    ok('the shelf really holds them, not just the reply',
      after.gk >= floor, `${after.gk}`)
    say('   -> the pool was allowed past 30 to make room, which is the fix:')
    say('      a full pool with no keeper had nothing "missing" to fill.')

    /* --------------------------------------------------------------- 2 */
    rule('2. A SECOND VISIT ADDS NOTHING')
    const poolBefore = (await before()).pool
    const res2 = await call()
    const body2 = await res2.json() as { pool: unknown[] }
    const poolAfter = (await before()).pool
    say(`   ${poolBefore} free agents before, ${poolAfter} after`)
    ok('the shelf did not grow again', poolAfter === poolBefore,
      `${poolBefore} -> ${poolAfter}`)
    ok('and the manager still sees the keepers',
      (body2.pool as { position: string }[]).filter((p) => p.position === 'GK').length >= floor)
    say('   -> the overflow is self-limiting, which is what makes it safe.')

    /* --------------------------------------------------------------- 3 */
    rule('3. TWO MANAGERS OPENING THE MARKET AT THE SAME INSTANT')
    /**
     * Both requests see the same empty shelf before either has written, so
     * both decide to fill it. Nothing is lost by that -- the shelf ends up
     * fuller than the floor, never emptier -- but it is worth knowing by
     * how much rather than assuming.
     */
    /**
     * Emptying the shelf again for the race. The keepers taken off it here
     * are the ones the FIRST refill generated, so they are recorded and
     * put back -- the first run of this file left three of them with no
     * tier at all, which is litter on a database other tests read.
     */
    const cleared = (await q(
      `select id from players where club_id is null and market_tier = $1
         and position = 'GK'`, [tier])).map((r) => String(r.id))
    if (cleared.length > 0) {
      await q('update players set market_tier = null where id = any($1::uuid[])', [cleared])
      undo.push(async () => q(
        'update players set market_tier = $1 where id = any($2::uuid[])', [tier, cleared]))
    }
    const raceBefore = await before()
    const [r1, r2] = await Promise.all([call(), call()])
    await Promise.all([r1.json(), r2.json()])
    const raceAfter = await before()
    say(`   keepers ${raceBefore.gk} -> ${raceAfter.gk}, floor ${floor}`)
    ok('both requests succeeded', r1.status === 200 && r2.status === 200)
    ok('THE SHELF IS NEVER LEFT SHORT, which is the guarantee that matters',
      raceAfter.gk >= floor, `${raceAfter.gk} vs ${floor}`)
    if (raceAfter.gk > floor * 1.5) {
      say(`   NOTE: two at once produced ${raceAfter.gk} keepers for a floor of`
        + ` ${floor}. Harmless -- the next visit adds none -- but it is`)
      say('   over-supply, and worth saying out loud rather than hiding.')
    }

    /* --------------------------------------------------------------- 4 */
    rule('4. TWO MANAGERS BUYING THE SAME KEEPER AT THE SAME INSTANT')
    /**
     * The market's own guard, not this change's: buy_player takes the
     * player row `for update` and requires club_id to still be null. This
     * is here because a keeper floor is worth nothing if the keeper it
     * supplies can be sold twice.
     */
    const target = (await q(
      `select id, name, overall_rating, age from players
        where club_id is null and market_tier = $1 and position = 'GK'
          and is_star = false and no_fee = false limit 1`, [tier]))[0]
    if (!target) {
      ok('a keeper was available to buy', false, 'none on the shelf')
    } else {
      const price = Number((await q(
        'select player_price($1::int, $2::int) as p',
        [target.overall_rating, target.age]))[0].p)

      // a second manager, so both are real buyers
      const other = (await q(
        `select id from managers where id <> $1 limit 1`, [userId]))[0]
      const otherClub = other ? (await q(
        `select id from clubs where claimed_by = $1 and league_tier = $2 limit 1`,
        [other.id, tier]))[0] : null

      if (!otherClub) {
        say('   (only one managed club in this tier on the bench, so the race is')
        say('    run as the same manager twice -- which buy_player must also refuse)')
      }
      const buyer2 = otherClub ? String(other.id) : userId

      const a = new Client({ connectionString: pg })
      const b = new Client({ connectionString: pg })
      await a.connect(); await b.connect()
      const results = await Promise.allSettled([
        a.query('select buy_player($1, $2, $3) as out', [userId, target.id, price]),
        b.query('select buy_player($1, $2, $3) as out', [buyer2, target.id, price]),
      ])
      await a.end(); await b.end()

      const won = results.filter((r) => r.status === 'fulfilled').length
      const lost = results.filter((r) => r.status === 'rejected')
      say(`   ${target.name} at ${price.toLocaleString()}: ${won} bought,`
        + ` ${lost.length} refused`)
      for (const l of lost) {
        say(`   refused with: ${String((l as PromiseRejectedResult).reason?.message ?? '')
          .split('\n')[0].slice(0, 80)}`)
      }
      ok('EXACTLY ONE OF THEM GOT HIM', won === 1, `${won} succeeded`)

      const owner = (await q('select club_id from players where id = $1', [target.id]))[0]
      ok('and he belongs to exactly one club', owner.club_id !== null)
      /**
       * Both the sale and the man sold were made by this run, so both go.
       * The market_log row has to go first or the generated-player sweep
       * below will refuse to delete him -- which is exactly what it is
       * for, and why the order matters here.
       */
      undo.push(async () => {
        await q('delete from market_log where player_id = $1', [target.id])
        await q(
          `update players set club_id = null, market_tier = $1, squad_role = 'Reserve'
            where id = $2`, [tier, target.id])
      })
    }

  } finally {
    rule('PUTTING THE BENCH BACK')
    for (const step of undo.reverse()) {
      try { await step() } catch (e) { say(`   FAILED: ${(e as Error).message}`) }
    }

    /**
     * AND THE PLAYERS THIS RUN GENERATED. Only free ones, only ones that
     * were not free before it started, and only ones nothing in the
     * market log refers to -- so a man somebody actually bought or sold
     * during the run is left exactly where he is.
     */
    try {
      const nowFree = await q('select id from players where club_id is null')
      const made = nowFree.map((r) => String(r.id)).filter((id) => !knownFree.has(id))
      if (made.length > 0) {
        const deleted = await q(
          `delete from players p where p.id = any($1::uuid[])
             and not exists (select 1 from market_log m where m.player_id = p.id)
           returning p.id`, [made])
        say(`   ${deleted.length} generated player${deleted.length === 1 ? '' : 's'} removed`
          + `${made.length > deleted.length
            ? `, ${made.length - deleted.length} kept because the market log names them` : ''}`)
      }
    } catch (e) {
      say(`   could not remove generated players: ${(e as Error).message}`)
    }

    const left = await q(
      `select (select count(*)::int from auth.users where email = $1) as accounts,
              (select count(*)::int from players where market_tier is null
                 and club_id is null and retired_at is null) as orphaned,
              (select count(*)::int from players where club_id is null) as free`,
      [EMAIL])
    say(`   left behind: ${JSON.stringify(left[0])}`)
    say(`   (${knownFree.size} free players before, ${left[0].free} after)`)
    await c.end()
  }

  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
