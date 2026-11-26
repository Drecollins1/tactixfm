/**
 * Tactix FM — 114 against the real schema
 *
 *   npx --yes tsx sim/prizes-on-the-bench.ts
 *
 * THE BENCH ONLY. The address is checked and the cluster is asked which one it
 * is before a single write, through sim/benchOnly.ts. Production's ref cannot
 * be reached from here even by mistake.
 *
 * WHAT IT DOES TO THE DATABASE: nothing that lasts. Sections B to F build a
 * season, a league, twenty clubs and a plan inside ONE transaction that always
 * rolls back, pass or fail. Section A is read-only and runs before it.
 *
 * WHAT IT PROVES, which reading the SQL cannot:
 *
 *   A  the wiring: the real buildRolloverPlan, against the bench's own live
 *      season, puts a share in the plan that agrees with an independent SQL
 *      count of the same fixtures.
 *   B  apply_rollover carries the share out of the frozen plan onto the row.
 *   C  a frozen plan written BEFORE 114 still applies -- the row is written
 *      null and the rollover completes. This is the `is not distinct from`
 *      case, and with a bare `=` it would abort.
 *   D  the frozen plan guards the share: a rebuilt plan that disagrees about
 *      it is refused, exactly as one that disagrees about a position is.
 *   E  apply_ageing pays the prorated amounts, and an ORDINARY RETRY CANNOT
 *      PAY TWICE.
 *   F  and the one honest limitation, measured rather than asserted: with
 *      charging off there is no per-recipient claim, so the aged_at claim is
 *      the only guard. Defeat it deliberately and a second payment happens.
 *      Nothing in 114 changes that, and it is why the release requirements
 *      say what they say.
 *
 * ARREARS-FIRST, PREVIEW CREDITS AND THE AMBIGUOUS-RECIPIENT REFUSAL are not
 * re-tested here. They are 113's rules, untouched by 114, and sim/wages.ts
 * exercises all three against this same bench -- run it after installing 114,
 * which is the real test that they still hold.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { readFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { requireBenchConnection, requireBenchServer, assertBenchHttpUrl } from './benchOnly'
import { buildRolloverPlan } from '../lib/rollover'
import { prizeAmount, prizeShare } from '../lib/prizes'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')

/**
 * TEST_PG and the TEST_ keys only. sim/env.ts is deliberately NOT imported:
 * that one loads .env.local, which names production.
 */
const envFile = path.join(ROOT, '.env.test.local')
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 0 || line.trimStart().startsWith('#')) continue
    const k = line.slice(0, at).trim()
    if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
}

let passed = 0
let failed = 0

function ok(label: string, good: boolean, detail = '') {
  if (good) passed++
  else failed++
  console.log(`   ${good ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`)
}
function eq(label: string, got: unknown, want: unknown) {
  ok(label, JSON.stringify(got) === JSON.stringify(want),
    JSON.stringify(got) === JSON.stringify(want) ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)
}

async function num(c: Client, sql: string, args: unknown[] = []): Promise<number> {
  const r = await c.query(sql, args)
  return Number(Object.values(r.rows[0] ?? {})[0] ?? 0)
}

/**
 * The message of whatever the database refused with, or null if it did not.
 *
 * INSIDE ITS OWN SAVEPOINT, which is not a nicety: a refused statement leaves
 * the transaction aborted and every later command in it is ignored, so the
 * first expected refusal would otherwise take the rest of the run with it.
 */
async function refusal(c: Client, sql: string, args: unknown[] = []): Promise<string | null> {
  await c.query('savepoint expect')
  try {
    await c.query(sql, args)
    await c.query('release savepoint expect')
    return null
  } catch (e) {
    await c.query('rollback to savepoint expect')
    return e instanceof Error ? e.message : String(e)
  }
}

// ===========================================================================

type PlanResult = Record<string, unknown>

function world() {
  const seasonOld = randomUUID()
  const seasonNew = randomUUID()
  const leagueId = randomUUID()
  const managerId = randomUUID()
  const clubIds = Array.from({ length: 20 }, () => randomUUID())
  return { seasonOld, seasonNew, leagueId, managerId, clubIds, human: clubIds[0] }
}

async function stage(c: Client, w: ReturnType<typeof world>) {
  await c.query(
    `insert into seasons (id, season_number, start_date, end_date, is_active)
     values ($1, 9114, now() - interval '7 days', now(), true)`, [w.seasonOld])
  await c.query(
    'insert into managers (id, email, username, coins) values ($1, $2, $3, 0)',
    [w.managerId, `p114-${w.managerId.slice(0, 8)}@example.invalid`, 'p114'])
  await c.query(
    `insert into leagues (id, name, tier, season_id)
     values ($1, 'Prize Test League 1', 'Bronze', $2)`, [w.leagueId, w.seasonOld])
  for (const [i, id] of w.clubIds.entries()) {
    await c.query(
      `insert into clubs (id, name, league_tier, badge_color, home_kit_color, away_kit_color,
                          selected_formation, selected_tactic, claimed_by, squad_selected_at)
       values ($1, $2, 'Bronze', '#111111', '#111111', '#FFFFFF',
               '4-4-2', 'balanced', $3, $4)`,
      [id, `Prize Test Club ${i + 1}`, id === w.human ? w.managerId : null,
        id === w.human ? new Date(Date.now() - 6 * 86_400_000).toISOString() : null])
    await c.query(
      `insert into league_clubs (league_id, club_id, rotation_slot, played, won, drawn, lost,
                                 goals_for, goals_against, points)
       values ($1, $2, $3, 38, 10, 10, 18, 30, 40, 40)`, [w.leagueId, id, i + 1])
  }
}

/**
 * 38 rounds of 10 by the circle method. apply_rollover refuses a plan whose
 * new league does not carry its 380 (LEAGUE_NOT_380_FIXTURES), which is the
 * guard that stops a half-built season being opened.
 */
function fixtures(ids: string[], leagueId: string, start: Date) {
  const n = ids.length
  const out: Record<string, unknown>[] = []
  for (let leg = 0; leg < 2; leg++) {
    const rot = [...ids]
    for (let round = 0; round < n - 1; round++) {
      for (let i = 0; i < n / 2; i++) {
        const a = rot[i]
        const b = rot[n - 1 - i]
        out.push({
          league_id: leagueId,
          round: leg * (n - 1) + round + 1,
          home_club_id: leg === 0 ? a : b,
          away_club_id: leg === 0 ? b : a,
          match_date: new Date(start.getTime() + out.length * 60_000).toISOString(),
        })
      }
      rot.splice(1, 0, rot.pop()!)
    }
  }
  return out
}

function plan(w: ReturnType<typeof world>, result: PlanResult) {
  const day = 86_400_000
  return {
    old_season_id: w.seasonOld,
    new_season: {
      id: w.seasonNew,
      season_number: 9115,
      start_date: new Date(Date.now() + day).toISOString(),
      end_date: new Date(Date.now() + 8 * day).toISOString(),
      transfer_window_1_open: new Date(Date.now() + day).toISOString(),
      transfer_window_1_close: new Date(Date.now() + 2 * day).toISOString(),
      transfer_window_2_open: new Date(Date.now() + day).toISOString(),
      transfer_window_2_close: new Date(Date.now() + 2 * day).toISOString(),
    },
    results: [result],
    delete_club_ids: [],
    delete_league_ids: [],
    keep_league_ids: [w.leagueId],
    new_leagues: [],
    new_clubs: [],
    new_players: [],
    tier_changes: [],
    memberships: w.clubIds.map((cid, i) => ({ league_id: w.leagueId, club_id: cid, rotation_slot: i + 1 })),
    fixtures: fixtures(w.clubIds, w.leagueId, new Date(Date.now() + day)),
  }
}

/** the human club's result row, at 11th, with whatever share is being tested */
function resultRow(w: ReturnType<typeof world>, share: number | null | 'absent') {
  const base: PlanResult = {
    club_id: w.human, manager_id: w.managerId, club_name: 'Prize Test Club 1',
    league_name: 'Prize Test League 1', tier: 'Bronze', position: 11, played: 38,
    won: 10, drawn: 10, lost: 18, goals_for: 30, goals_against: 40, points: 40,
    outcome: 'stayed', eligible: false,
  }
  if (share !== 'absent') base.played_under_manager = share
  return base
}

// =============================================== A. the wiring, read-only

async function sectionA() {
  console.log('\nA. THE WIRING — the real buildRolloverPlan against the bench')
  console.log('------------------------------------------------------------')

  const url = process.env.TEST_SUPABASE_URL
  const key = process.env.TEST_SUPABASE_SECRET_KEY
  if (!url || !key) {
    console.log('   SKIPPED: TEST_SUPABASE_URL / TEST_SUPABASE_SECRET_KEY are not set')
    return
  }
  assertBenchHttpUrl(url)
  const db = createClient(url, key, { auth: { persistSession: false } })

  // requireReady: false -- the bench's season is mid-flight and that is fine.
  // buildRolloverPlan writes nothing at all; it only reads and returns.
  const built = await buildRolloverPlan(db, { requireReady: false })
  const results = built.plan?.results ?? []
  ok('a plan was built', results.length > 0, `${results.length} managed clubs`)

  let agree = 0
  const disagree: string[] = []
  const c = new Client({ connectionString: process.env.TEST_PG })
  await c.connect()
  try {
    for (const r of results) {
      // the same question asked of the database directly, in SQL, with no
      // shared code: completed league fixtures of this club, and how many
      // fell at or after its squad date
      const got = await c.query(
        `select count(*) as played,
                count(*) filter (
                  where cl.squad_selected_at is not null
                    and coalesce(m.started_at, m.match_date) >= cl.squad_selected_at
                ) as under
           from public.clubs cl
           join public.matches m
             on m.status = 'completed'
            and m.league_id is not null
            and (m.home_club_id = cl.id or m.away_club_id = cl.id)
           join public.seasons s on s.id = m.season_id and s.is_active
          where cl.id = $1`, [r.club_id])
      const want = Number(got.rows[0]?.under ?? 0)
      if (Number(r.played_under_manager) === want) agree++
      else disagree.push(`${r.club_name}: plan ${r.played_under_manager}, sql ${want}`)
    }
  } finally {
    await c.end()
  }

  ok('every club-s share agrees with an independent SQL count',
    disagree.length === 0, disagree.length === 0 ? `${agree} clubs` : disagree.join('; '))
  ok('no share exceeds the fixtures played',
    results.every((r) => (r.played_under_manager ?? 0) <= r.played), '')
  ok('no share is null, because this code always measures',
    results.every((r) => r.played_under_manager !== null), '')
}

// ====================================== B to F, inside one rolled-back txn

async function sections(c: Client) {
  // ---------------------------------------------------------------- B
  console.log('\nB. apply_rollover CARRIES THE SHARE')
  console.log('-----------------------------------')
  {
    const w = world()
    await stage(c, w)
    const p = plan(w, resultRow(w, 36))
    await c.query('select public.apply_rollover($1::jsonb)', [JSON.stringify(p)])
    const row = await c.query(
      `select played, played_under_manager, eligible, position
         from season_results where club_id = $1`, [w.human])
    eq('one result row was written', row.rows.length, 1)
    eq('the share is on it', Number(row.rows[0].played_under_manager), 36)
    eq('and the denominator with it', Number(row.rows[0].played), 38)
    eq('eligible is untouched by any of this', row.rows[0].eligible, false)
    eq('as is the position promotion reads', Number(row.rows[0].position), 11)
    await c.query('rollback to savepoint s')
    await c.query('savepoint s')
  }

  // ---------------------------------------------------------------- C
  console.log('\nC. A FROZEN PLAN FROM BEFORE 114, RESUMED')
  console.log('-----------------------------------------')
  {
    const w = world()
    await stage(c, w)
    // the key is ABSENT, exactly as a plan frozen by the old code has it
    const legacy = plan(w, resultRow(w, 'absent'))
    const froze = await c.query('select public.freeze_rollover_plan($1::uuid, $2::jsonb) as out',
      [w.seasonOld, JSON.stringify(legacy)])
    eq('the old plan froze', (froze.rows[0].out as { ok: boolean }).ok, true)

    const err = await refusal(c, 'select public.apply_rollover($1::jsonb)', [JSON.stringify(legacy)])
    ok('the rollover completed -- no abort from the frozen-plan trigger',
      err === null, err ?? 'no error')
    const row = await c.query(
      'select played_under_manager from season_results where club_id = $1', [w.human])
    eq('and the row says "never measured", not "none"',
      row.rows[0]?.played_under_manager, null)
    await c.query('rollback to savepoint s')
    await c.query('savepoint s')
  }

  // ---------------------------------------------------------------- D
  console.log('\nD. THE FROZEN PLAN GUARDS THE SHARE')
  console.log('-----------------------------------')
  {
    const w = world()
    await stage(c, w)
    const frozen = plan(w, resultRow(w, 36))
    await c.query('select public.freeze_rollover_plan($1::uuid, $2::jsonb)',
      [w.seasonOld, JSON.stringify(frozen)])

    // a rebuilt plan that counted the share differently
    const err = await refusal(c,
      `insert into season_results (season_id, season_number, club_id, manager_id, club_name,
         league_name, tier, position, played, won, drawn, lost, goals_for, goals_against,
         points, outcome, eligible, played_under_manager)
       values ($1, 9114, $2, $3, 'Prize Test Club 1', 'Prize Test League 1', 'Bronze',
               11, 38, 10, 10, 18, 30, 40, 40, 'stayed', false, 20)`,
      [w.seasonOld, w.human, w.managerId])
    ok('a different share is refused',
      (err ?? '').includes('PLAN_DISAGREES_WITH_FROZEN'), err ?? 'it was accepted')

    const same = await refusal(c,
      `insert into season_results (season_id, season_number, club_id, manager_id, club_name,
         league_name, tier, position, played, won, drawn, lost, goals_for, goals_against,
         points, outcome, eligible, played_under_manager)
       values ($1, 9114, $2, $3, 'Prize Test Club 1', 'Prize Test League 1', 'Bronze',
               11, 38, 10, 10, 18, 30, 40, 40, 'stayed', false, 36)`,
      [w.seasonOld, w.human, w.managerId])
    ok('the frozen share is accepted', same === null, same ?? 'accepted')

    await c.query('rollback to savepoint s')
    await c.query('savepoint s')
  }

  // ---------------------------------------------------------------- E
  console.log('\nE. apply_ageing PAYS THE SHARE, ONCE')
  console.log('------------------------------------')
  {
    const w = world()
    await stage(c, w)
    await c.query('select public.apply_rollover($1::jsonb)', [JSON.stringify(plan(w, resultRow(w, 36)))])

    const row = (await c.query(
      `select position, tier, played, played_under_manager, eligible
         from season_results where club_id = $1`, [w.human])).rows[0]
    const share = prizeShare(Number(row.played), Number(row.played_under_manager), row.eligible)
    const amount = prizeAmount(Number(row.position), row.tier, share)
    eq('11th in Bronze on 36 of 38 is 3,553 coins', amount, 3553)

    const ageing = {
      season_id: w.seasonOld,
      new_season_id: w.seasonNew,
      updates: [], retire: [], youth: [], roles: [],
      academy: [], academy_out: [], notices: [],
      prizes: [{ manager_id: w.managerId, amount }],
    }
    await c.query('select public.apply_ageing($1::jsonb)', [JSON.stringify(ageing)])
    eq('the manager was paid it', await num(c, 'select coins from managers where id = $1', [w.managerId]), 3553)
    eq('and not the full 3,750',
      await num(c, 'select coins from managers where id = $1', [w.managerId]) === 3750 ? 'yes' : 'no', 'no')

    /**
     * AN ORDINARY RETRY. This is what happens when a scheduler tick runs
     * again: apply_ageing is called with the same plan. The aged_at claim at
     * 031:110 matched nothing the second time and the whole call raises, so
     * not a coin moves.
     */
    const again = await refusal(c, 'select public.apply_ageing($1::jsonb)', [JSON.stringify(ageing)])
    ok('a retry raises ALREADY_AGED', (again ?? '').includes('ALREADY_AGED'), again ?? 'it did not')
    eq('and the manager still has exactly one payment',
      await num(c, 'select coins from managers where id = $1', [w.managerId]), 3553)

    await c.query('rollback to savepoint s')
    await c.query('savepoint s')
  }

  // ---------------------------------------------------------------- F
  console.log('\nF. THE LIMIT OF THE PREVIEW GUARD, MEASURED')
  console.log('-------------------------------------------')
  {
    const w = world()
    await stage(c, w)
    await c.query('select public.apply_rollover($1::jsonb)', [JSON.stringify(plan(w, resultRow(w, 36)))])
    const ageing = {
      season_id: w.seasonOld, new_season_id: w.seasonNew,
      updates: [], retire: [], youth: [], roles: [],
      academy: [], academy_out: [], notices: [],
      prizes: [{ manager_id: w.managerId, amount: 3553 }],
    }
    eq('charging is off, as the release requires',
      await num(c, 'select count(*) from wage_activation'), 0)
    await c.query('select public.apply_ageing($1::jsonb)', [JSON.stringify(ageing)])
    eq('paid once', await num(c, 'select coins from managers where id = $1', [w.managerId]), 3553)
    eq('and NO per-recipient claim row exists while charging is off',
      await num(c, `select count(*) from wage_credits where source_kind = 'season_prize'
                     and actor_manager_id = $1`, [w.managerId]), 0)

    // defeat the only guard there is, on purpose
    await c.query('update seasons set aged_at = null where id = $1', [w.seasonOld])
    await c.query('select public.apply_ageing($1::jsonb)', [JSON.stringify(ageing)])
    eq('with aged_at cleared by hand, it pays again -- 113 says so in writing',
      await num(c, 'select coins from managers where id = $1', [w.managerId]), 7106)
    console.log('        ^ not a defect introduced by 114: the preview branch is the')
    console.log('          captured production arithmetic, and aged_at is a step-level')
    console.log('          guard. With charging ON the (season, manager) claim row is a')
    console.log('          second, independent guard -- sim/wages.ts proves that one.')

    await c.query('rollback to savepoint s')
    await c.query('savepoint s')
  }
}

// ===========================================================================

async function main() {
  const ref = requireBenchConnection(process.env.TEST_PG)

  await sectionA()

  const c = new Client({ connectionString: process.env.TEST_PG })
  await c.connect()
  await requireBenchServer(c, ref)

  await c.query('begin')
  await c.query('savepoint s')
  try {
    await sections(c)
  } catch (e) {
    failed++
    console.log(`\n   FAIL  the harness itself threw: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    await c.query('rollback')
    console.log('\n   (every staged row rolled back)')
    const left = await num(c,
      `select count(*) from clubs where name like 'Prize Test Club %'`)
    ok('nothing of it is left behind', left === 0, `${left} staged clubs remain`)
    await c.end()
  }

  console.log(`\n${passed} passed, ${failed} failed\n`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
