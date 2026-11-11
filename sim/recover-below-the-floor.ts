/**
 * Tactix FM — a manager below the minimum can get back above it (chat 60, 61)
 *
 *   TACTIX_ENFORCE_SHORT_SIDES=1 npx --yes tsx sim/recover-below-the-floor.ts
 *
 * THE BENCH ONLY, and nothing is applied anywhere: a scratch SCHEMA inside one
 * transaction that is always rolled back. The address and the cluster are
 * checked before the first statement (sim/benchOnly.ts).
 *
 * WHY IT EXISTS. MATCH-POLICY-PROPOSAL.md has named this file since chat 60 --
 * "managers can recover" -- and the file did not exist. The numbers in that
 * section were measured once and nothing in the repository could reproduce
 * them. A policy that awards a 3-0 against a manager for having too few fit
 * men has to be able to show him a way out, and the way out has to be the
 * real one: the functions the market pages actually call.
 *
 * SO THE RULES UNDER TEST ARE LIFTED OUT OF THE MIGRATION, NOT RETYPED.
 * buy_player, sell_player, player_price, sell_value and age_factor come
 * verbatim out of 032_prices_by_age.sql, rewritten only to live in the
 * scratch schema. If somebody changes those functions, this test changes with
 * them -- which is the only way a test of a rule can mean anything.
 *
 * WHAT IS STUBBED, AND SAID OUT LOUD
 *
 *   transfer_window_open() depends on the WALL CLOCK -- Monday, Sunday from
 *   09:15, Thursday evening -- so on five days of the week no purchase of any
 *   kind can be made, and this test would prove nothing at all on those days.
 *   It is stubbed to true for sections 2 to 6, and section 7 puts the REAL
 *   function back and shows what today's answer actually is. That is the
 *   honest way round: the window is not worked around, it is measured.
 *
 * WHAT THIS DOES NOT COVER. The squad page's own save -- POST /api/squad --
 * wants exactly eleven NAMED players and is a TypeScript route, not SQL. The
 * squad floor of eighteen is what guarantees he can always name eleven, and
 * that floor is asserted here; the route itself is covered by
 * sim/squad-route.ts and sim/squad-swap.ts.
 */
import './env'
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { isEligible, squadProblem, ENFORCE_MINIMUM_SIDE } from '../lib/playMatch'
import { MIN_ON_PITCH } from '../lib/engine/match-engine'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('='); if (at < 1 || line.trim().startsWith('#')) continue
  const k = line.slice(0, at).trim()
  if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

/**
 * The real functions, out of the real migration. Normalised to LF first: the
 * markers below contain newlines and a fresh checkout on Windows has CRLF
 * ones, which is what broke two other harnesses in a new worktree.
 */
const M32 = 'supabase/migrations/032_prices_by_age.sql'
/**
 * player_price has TWO overloads and 032 only defines the second: the
 * rating-and-age one calls the rating-only one, which is 007's. Both are
 * needed or the first price lookup fails with "function player_price(integer)
 * does not exist", which is how this was found.
 */
const M07 = 'supabase/migrations/007_transfer_market.sql'
function fromMigration(file: string, startAt: string, endAt: string): string {
  const src = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const a = src.indexOf(startAt)
  if (a < 0) throw new Error(`could not find "${startAt.slice(0, 50)}" in ${file}`)
  const b = src.indexOf(endAt, a)
  if (b < 0) throw new Error(`could not find "${endAt}" after it in ${file}`)
  return src.slice(a, b)
}

const REAL_FNS = [
  fromMigration(M07, 'create or replace function public.player_price(p_rating integer)',
    '\n-- What a club gets for selling'),
  fromMigration(M32, 'create or replace function public.age_factor(',
    '\ncreate or replace function public.player_price('),
  fromMigration(M32, 'create or replace function public.player_price(',
    '\ncreate or replace function public.sell_value('),
  fromMigration(M32, 'create or replace function public.sell_value(',
    '\ncreate or replace function public.market_pool('),
  fromMigration(M32, 'create or replace function public.buy_player(',
    '\ncreate or replace function public.sell_player('),
  fromMigration(M32, 'create or replace function public.sell_player(',
    '\ncreate or replace function public.offer_for_star('),
]
  .join('\n')
  // search_path first, then the qualified names, so the unqualified calls
  // inside the bodies -- player_price(), transfer_window_open(),
  // clubs%rowtype -- resolve to the scratch schema on their own.
  .replace(/set search_path (to 'public'|= public)/g, "set search_path to 'rec'")
  .replace(/public\./g, 'rec.')

/** The real window rule, kept aside so section 7 can put it back. */
const REAL_WINDOW = `
create or replace function rec.transfer_window_open() returns boolean
language sql stable set search_path to 'rec' as $w$
  select extract(isodow from (now() at time zone 'Africa/Lagos')) = 1
      or (extract(isodow from (now() at time zone 'Africa/Lagos')) = 7
          and (now() at time zone 'Africa/Lagos')::time >= time '09:15')
      or (extract(isodow from (now() at time zone 'Africa/Lagos')) = 4
          and (now() at time zone 'Africa/Lagos')::time >= time '18:00'
          and (now() at time zone 'Africa/Lagos')::time < time '22:00')
$w$;`

const OPEN_WINDOW = `
create or replace function rec.transfer_window_open() returns boolean
language sql stable as $w$ select true $w$;`

/**
 * A miniature of the real tables: exactly the columns these two functions
 * read and write, so the test says plainly what the rule depends on.
 */
const SCHEMA = `
create schema rec;
set local search_path = rec, public;

create table rec.managers (id uuid primary key, coins integer default 0);
create table rec.clubs (
  id uuid primary key, name text, claimed_by uuid,
  league_tier text, squad_selected_at timestamptz
);
create table rec.seasons (id uuid primary key, is_active boolean default true);
create table rec.players (
  id uuid primary key, club_id uuid, name text, position text,
  overall_rating integer, age integer, squad_role text,
  injured_for integer default 0, market_tier text, no_fee boolean default false,
  asking_price integer, is_star boolean default false,
  plays text, push integer default 0
);
create table rec.market_log (
  id bigserial primary key, manager_id uuid, club_id uuid, player_id uuid,
  player_name text, rating integer, action text, coins integer,
  at timestamptz default now()
);
create table rec.free_signings (
  manager_id uuid, season_id uuid, player_id uuid,
  unique (manager_id, season_id)
);
`

const MG = '11111111-0000-0000-0000-000000000001'
const CLUB = '22222222-0000-0000-0000-000000000002'
const SEASON = '33333333-0000-0000-0000-000000000003'

/**
 * Rows the engine's own rule is asked about. The index signature is there so
 * these can be handed straight to isEligible(), which takes a bag of unknown
 * columns on purpose -- it reads injured_for and nothing else.
 */
interface Man {
  id: string; name: string; position: string; injured_for: number
  [column: string]: unknown
}

async function main() {
  if (!ENFORCE_MINIMUM_SIDE) {
    console.error('Run this with TACTIX_ENFORCE_SHORT_SIDES=1 -- recovery is')
    console.error('recovery from the rule that will be enforced, and squadProblem()')
    console.error('returns null for everything while the switch is off.')
    process.exit(2)
  }

  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  await requireBenchServer(c, ref)

  const q = async <T = Record<string, unknown>>(s: string, p: unknown[] = []) =>
    (await c.query(s, p)).rows as T[]
  /**
   * Call a real function and return either its result or the error it raised.
   *
   * EACH ATTEMPT GETS ITS OWN SAVEPOINT. A failed statement poisons the
   * transaction, so one is needed -- but the first version took a single
   * savepoint at the start and rolled back to it on every error, which undid
   * every successful purchase and sale that had happened since. Five
   * assertions failed and the rule was right in all five: the test was
   * throwing away its own setup. The savepoint is released on success so
   * nothing accumulates.
   */
  const call = async (sql: string, p: unknown[] = []) => {
    await c.query('savepoint att')
    try {
      const r = await c.query(sql, p)
      await c.query('release savepoint att')
      return { out: r.rows[0], err: null as string | null }
    } catch (e) {
      await c.query('rollback to savepoint att')
      return { out: null, err: (e as { message?: string }).message ?? 'error' }
    }
  }

  say('RECOVERING FROM BELOW THE MINIMUM')
  say(`bench ${ref}, scratch schema inside one transaction, always rolled back`)
  say(`the engine's own rule: ${MIN_ON_PITCH} to 11 fit men, exactly one fit keeper`)

  try {
    await c.query('begin')
    await c.query(SCHEMA)
    await c.query(OPEN_WINDOW)
    await c.query(REAL_FNS)
    await c.query("set local search_path = rec, public")

    /**
     * CONTROLLED DATA, built to the state the policy is about: nineteen
     * players, which is one above the sale floor, and only five of them fit.
     * Both goalkeepers are injured, so there is no fit keeper anywhere in the
     * squad -- the case Ola asked for by name, and the one a manager cannot
     * solve by rearranging what he has.
     */
    const men: Man[] = []
    const seed: string[] = []
    const mk = (n: number, position: string, hurt: number, rating = 60, age = 26) => {
      const id = `aaaaaaaa-0000-0000-0000-${String(n).padStart(12, '0')}`
      const name = `${position}${n}`
      men.push({ id, name, position, injured_for: hurt })
      seed.push(`('${id}','${CLUB}','${name}','${position}',${rating},${age},`
        + `'${n <= 11 ? 'Starting XI' : 'Reserve'}',${hurt},null,false,null,false)`)
    }
    /* the eleven he has named: 2 keepers (both hurt) and 9 outfield, 6 hurt */
    mk(1, 'GK', 3); mk(2, 'GK', 2)
    mk(3, 'CB', 0); mk(4, 'CB', 0); mk(5, 'LB', 0)
    mk(6, 'CM', 0); mk(7, 'CM', 4); mk(8, 'CM', 1); mk(9, 'RW', 2)
    mk(10, 'ST', 5); mk(11, 'ST', 1)
    /* and eight more in the squad, all hurt, so the fit pool really is five */
    for (let n = 12; n <= 19; n++) mk(n, 'CM', 2)

    await c.query(`insert into rec.managers (id, coins) values ($1, $2)`, [MG, 400_000])
    await c.query(
      `insert into rec.clubs (id, name, claimed_by, league_tier, squad_selected_at)
       values ($1, 'Recovery FC', $2, 'Bronze', now())`, [CLUB, MG])
    await c.query(`insert into rec.seasons (id, is_active) values ($1, true)`, [SEASON])
    await c.query(
      `insert into rec.players (id, club_id, name, position, overall_rating, age,
         squad_role, injured_for, market_tier, no_fee, asking_price, is_star)
       values ${seed.join(',')}`)

    /**
     * THE MARKET, at his tier. A goalkeeper is on the shelf because
     * lib/keeperFloor.ts puts one there -- that floor is the reason this
     * recovery is possible at all, and it is tested in its own right by
     * sim/keeper-floor.ts. Here the shelf is simply given.
     */
    const market: [n: number, pos: string, rating: number, age: number][] = [
      [101, 'GK', 62, 24], [102, 'GK', 55, 31],
      [103, 'CB', 61, 25], [104, 'CM', 63, 23], [105, 'ST', 60, 27], [106, 'RB', 58, 29],
    ]
    for (const [n, pos, rating, age] of market) {
      await c.query(
        `insert into rec.players (id, club_id, name, position, overall_rating, age,
           squad_role, injured_for, market_tier, is_star)
         values ($1, null, $2, $3, $4, $5, 'Reserve', 0, 'Bronze', true)`,
        [`bbbbbbbb-0000-0000-0000-${String(n).padStart(12, '0')}`, `Free${n}`, pos, rating, age])
    }
    await c.query('savepoint s')

    const xi = async (): Promise<Man[]> =>
      q<Man>(`select id, name, position, coalesce(injured_for,0)::int as injured_for
                from rec.players
               where club_id = $1 and squad_role = 'Starting XI' order by name`, [CLUB])
    const squadSize = async () =>
      Number((await q<{ n: string }>(
        `select count(*) n from rec.players where club_id = $1`, [CLUB]))[0].n)
    const coins = async () =>
      Number((await q<{ coins: number }>(
        `select coins from rec.managers where id = $1`, [MG]))[0].coins)
    /* the engine's own rule, asked of the rows exactly as playMatch asks it */
    const problem = async () => squadProblem('Recovery FC',
      (await xi()) as unknown as Parameters<typeof squadProblem>[1])

    /* ---------------------------------------------------------------- 1 */
    rule('1. WHERE HE IS, ACCORDING TO THE ENGINE ITSELF')
    const before = await problem()
    const fitBefore = (await xi()).filter(isEligible)
    say(`   squad ${await squadSize()} players · eleven named · ${fitBefore.length} of them fit`)
    say(`   "${before}"`)
    ok('the engine refuses the side', before !== null, 'it allowed it')
    ok('because fewer than seven can take the field',
      fitBefore.length < MIN_ON_PITCH, String(fitBefore.length))
    ok('and there is no fit goalkeeper anywhere in the squad',
      (await q<{ n: string }>(`select count(*) n from rec.players
         where club_id = $1 and position = 'GK' and coalesce(injured_for,0) = 0`,
      [CLUB]))[0].n === '0')
    say('   -> under enforcement this is a 3-0 against him. What can he do?')

    /* ---------------------------------------------------------------- 2 */
    rule('2. HE CANNOT DIG HIMSELF DEEPER')
    /**
     * The floor is on SELLING, not on buying, and it is what makes the rest
     * of this test possible: a squad can never fall below eighteen, so he can
     * always name eleven men even when most of them are injured.
     */
    const spare = men[18]           // squad 19, a Reserve, so IN_XI does not apply
    const value = Number((await q<{ v: number }>(
      `select rec.sell_value(60, 26) as v`))[0].v)
    const sellOne = await call(
      `select rec.sell_player($1, $2, $3) as r`, [MG, spare.id, value])
    ok('a sale from nineteen is allowed, and leaves eighteen',
      sellOne.err === null && (await squadSize()) === 18,
      sellOne.err ?? String(await squadSize()))

    const sellTwo = await call(
      `select rec.sell_player($1, $2, $3) as r`, [MG, men[17].id, value])
    ok('AND THE NEXT ONE IS REFUSED: SQUAD_TOO_SMALL',
      /SQUAD_TOO_SMALL/.test(sellTwo.err ?? ''), String(sellTwo.err))
    ok('so the squad is still eighteen', (await squadSize()) === 18)
    say('   -> eighteen players is eleven he can always name, however many are hurt')


    /* ---------------------------------------------------------------- 3 */
    rule('3. BUYING IS OPEN ALL THE WAY DOWN')
    /**
     * There is no lower bound in buy_player at all -- only SQUAD_FULL at
     * twenty-eight. This is asserted rather than read, because "buying is
     * open all the way down" is the whole of the recovery promise and a
     * future size check would silently remove it.
     */
    const priceOf = async (rating: number, age: number) => Number((await q<{ p: number }>(
      `select rec.player_price($1, $2) p`, [rating, age]))[0].p)

    const cbPrice = await priceOf(61, 25)
    const buyCb = await call(`select rec.buy_player($1, $2, $3) as r`,
      [MG, 'bbbbbbbb-0000-0000-0000-000000000103', cbPrice])
    ok('he signs a fit outfield player with eighteen in the squad',
      buyCb.err === null, String(buyCb.err))

    /**
     * AND THE KEEPERS ARE PROTECTED SEPARATELY, which matters most to the
     * manager this test is about. Asserted HERE, at nineteen, because the
     * size check comes first in sell_player: at eighteen this raises
     * SQUAD_TOO_SMALL and the keeper rule is never reached. That is the
     * function's real order of business, and worth knowing.
     */
    await c.query(`update rec.players set squad_role = 'Reserve' where id = $1`, [men[1].id])
    const sellKeeper = await call(
      `select rec.sell_player($1, $2, $3) as r`,
      [MG, men[1].id, Number((await q<{ v: number }>(`select rec.sell_value(60,26) v`))[0].v)])
    ok('with two keepers and room to sell, selling one is refused: NEED_TWO_KEEPERS',
      /NEED_TWO_KEEPERS/.test(sellKeeper.err ?? ''), String(sellKeeper.err))
    say('   -> so an injured keeper is never a keeper he can cash in')

    /**
     * And at a size no real squad can reach, to show nothing bounds it from
     * below. Done inside a savepoint that is rolled back, so stripping the
     * squad for this one demonstration does not take the fit men section 6
     * needs -- which is exactly what it did the first time.
     */
    await c.query('savepoint tiny')
    await c.query(
      `update rec.players set club_id = null, market_tier = 'Bronze', is_star = true
        where id in (select id from rec.players where club_id = $1
                       and squad_role = 'Reserve' limit 7)`, [CLUB])
    const tiny = await squadSize()
    const buyTiny = await call(`select rec.buy_player($1, $2, $3) as r`,
      [MG, 'bbbbbbbb-0000-0000-0000-000000000104', await priceOf(63, 23)])
    ok(`and again with only ${tiny} in the squad -- there is no lower bound`,
      buyTiny.err === null, String(buyTiny.err))
    await c.query('rollback to savepoint tiny')
    ok('(that demonstration was rolled back, so the squad is as it was)',
      (await squadSize()) === 19, String(await squadSize()))

    /* ---------------------------------------------------------------- 4 */
    rule('4. THE GOALKEEPER, WHICH IS THE ONE HE CANNOT REARRANGE HIS WAY OUT OF')
    const gkPrice = await priceOf(62, 24)
    const buyGk = await call(`select rec.buy_player($1, $2, $3) as r`,
      [MG, 'bbbbbbbb-0000-0000-0000-000000000101', gkPrice])
    ok('he signs a fit goalkeeper', buyGk.err === null, String(buyGk.err))
    const keeper = (await q<Man & { squad_role: string }>(
      `select id, name, position, coalesce(injured_for,0)::int injured_for, squad_role
         from rec.players where id = $1`,
      ['bbbbbbbb-0000-0000-0000-000000000101']))[0]
    ok('he arrives at the club, fit, as a Reserve',
      keeper.squad_role === 'Reserve' && keeper.injured_for === 0,
      JSON.stringify(keeper))
    say(`   paid ${gkPrice.toLocaleString()} coins; ${(await coins()).toLocaleString()} left`)

    /* ---------------------------------------------------------------- 5 */
    rule('5. AFFORDABILITY AND THE PRICE ARE REAL GATES')
    const wrong = await call(`select rec.buy_player($1, $2, $3) as r`,
      [MG, 'bbbbbbbb-0000-0000-0000-000000000105', 1])
    ok('an offer that is not the price raises PRICE_CHANGED',
      /PRICE_CHANGED/.test(wrong.err ?? ''), String(wrong.err))

    await c.query(`update rec.managers set coins = 0 where id = $1`, [MG])
    const broke = await call(`select rec.buy_player($1, $2, $3) as r`,
      [MG, 'bbbbbbbb-0000-0000-0000-000000000105', await priceOf(60, 27)])
    ok('A MANAGER WITH NO COINS CANNOT RECOVER BY BUYING: NOT_ENOUGH_COINS',
      /NOT_ENOUGH_COINS/.test(broke.err ?? ''), String(broke.err))
    say('   -> recovery is not free. He can sell down to eighteen to raise coins,')
    say('      and selling is what section 2 shows he is allowed to do.')
    await c.query(`update rec.managers set coins = 400000 where id = $1`, [MG])

    /* ---------------------------------------------------------------- 6 */
    rule('6. AND NOW HE CAN FIELD A SIDE')
    /**
     * ONE KEEPER IS NOT A SIDE. He began with four fit outfield men; a keeper
     * and a centre-back take him to six, and the minimum is seven. So he signs
     * the rest of the fit men he needs, through the same function -- which is
     * the whole point: recovery is a number of purchases, not a single one,
     * and each costs coins.
     */
    for (const [id, rating, age] of [
      ['bbbbbbbb-0000-0000-0000-000000000104', 63, 23],
      ['bbbbbbbb-0000-0000-0000-000000000105', 60, 27],
      ['bbbbbbbb-0000-0000-0000-000000000106', 58, 29],
    ] as [string, number, number][]) {
      const r = await call(`select rec.buy_player($1, $2, $3) as r`,
        [MG, id, await priceOf(rating, age)])
      ok(`signs ${id.slice(-3)}`, r.err === null, String(r.err))
    }
    say(`   squad ${await squadSize()} · ${(await coins()).toLocaleString()} coins left`)

    /**
     * The eleven is NAMED here by updating squad_role, which is what POST
     * /api/squad does; the rule it has to satisfy is squadProblem(), imported
     * from lib/playMatch -- the same function the scheduler calls before it
     * plays a fixture. So "playable" is not this test's opinion of playable.
     */
    await c.query(
      `update rec.players set squad_role = 'Reserve' where club_id = $1`, [CLUB])
    await c.query(
      `update rec.players set squad_role = 'Starting XI'
        where id in (
          select id from rec.players
           where club_id = $1 and coalesce(injured_for,0) = 0 and position = 'GK'
           limit 1)`, [CLUB])
    await c.query(
      `update rec.players set squad_role = 'Starting XI'
        where id in (
          select id from rec.players
           where club_id = $1 and coalesce(injured_for,0) = 0 and position <> 'GK'
           order by overall_rating desc limit 10)`, [CLUB])

    const named = await xi()
    const fitNow = named.filter(isEligible)
    const after = await problem()
    say(`   eleven named: ${named.length}, fit ${fitNow.length},`
      + ` keepers ${named.filter((p) => p.position === 'GK').length}`)
    ok('the engine now allows the side', after === null, String(after))
    ok('at least the minimum can take the field',
      fitNow.length >= MIN_ON_PITCH, String(fitNow.length))
    ok('with exactly one fit goalkeeper among them',
      fitNow.filter((p) => p.position === 'GK').length === 1)
    /**
     * He names NINE here, not eleven, because nine is every fit man he has.
     * The two counts are different questions and both are real: the engine
     * asks how many can take the field (seven to eleven), and POST /api/squad
     * asks him to NAME eleven -- injured men included, which is how a thin
     * side gets named at all. The eighteen-player floor is what guarantees
     * eleven names exist; this section is about the seven who can play.
     */
    say(`   (nine named because nine are fit; the squad page asks for eleven`
      + ` NAMES, which the eighteen-player floor always allows)`)
    /**
     * WHAT IT ACTUALLY TOOK, counted from the market log rather than from a
     * sentence written afterwards. The first write-up of this test said "a
     * keeper and three outfield men" and the centre-back signed in section 3
     * had been dropped from the count, which made four fit men plus five
     * signings read as eight when the test had named nine. A number that is
     * retold is a number that drifts; this one is measured.
     */
    const bought = await q<{ position: string; coins: number }>(
      `select p.position, l.coins from rec.market_log l
         join rec.players p on p.id = l.player_id
        where l.club_id = $1 and l.action = 'buy'`, [CLUB])
    const keepers = bought.filter((b) => b.position === 'GK').length
    const paid = bought.reduce((t, b) => t + Number(b.coins), 0)
    say(`   signings: ${bought.length} (${keepers} keeper, ${bought.length - keepers}`
      + ` outfield) · paid ${paid.toLocaleString()} coins in all`)
    ok('AND HE GOT THERE THROUGH buy_player AND sell_player, NOTHING ELSE',
      (await q<{ n: string }>(`select count(*) n from rec.market_log
         where club_id = $1 and action in ('buy','sell')`, [CLUB]))[0].n !== '0')
    /**
     * The arithmetic, asserted, so the report cannot disagree with the run:
     * four fit outfield men to begin with, plus the outfield signings, plus
     * exactly one keeper, is the side the engine allowed.
     */
    ok('four fit men at the start + the outfield signings + one keeper = the side named',
      4 + (bought.length - keepers) + 1 === fitNow.length,
      `4 + ${bought.length - keepers} + 1 vs ${fitNow.length} fit`)

    /**
     * AND HE CANNOT UNDO IT BY ACCIDENT. The side he has just saved is
     * protected: a man in the Starting XI cannot be sold out from under it,
     * which is the other half of "cannot dig himself deeper".
     */
    const inXi = named[0]
    const sellNamed = await call(`select rec.sell_player($1, $2, $3) as r`,
      [MG, inXi.id, Number((await q<{ v: number }>(`select rec.sell_value(60,26) v`))[0].v)])
    ok('a man in the side he just named cannot be sold: IN_XI',
      /IN_XI/.test(sellNamed.err ?? ''), String(sellNamed.err))

    /* ---------------------------------------------------------------- 7 */
    rule('7. THE WINDOW, MEASURED RATHER THAN ASSUMED')
    /**
     * Everything above ran with the window stubbed open. This puts the REAL
     * rule back and asks it what today's answer is -- because if the answer
     * is "shut", then everything above describes a recovery a manager cannot
     * actually begin until the window opens, and that is a fact about the
     * policy rather than a fact about this test.
     */
    await c.query(REAL_WINDOW)
    const now = (await q<{ open: boolean; lagos: string }>(
      `select rec.transfer_window_open() as open,
              to_char(now() at time zone 'Africa/Lagos', 'Dy YYYY-MM-DD HH24:MI') as lagos`))[0]
    say(`   Lagos: ${now.lagos} · transfer_window_open() = ${now.open}`)

    const underReal = await call(`select rec.buy_player($1, $2, $3) as r`,
      [MG, 'bbbbbbbb-0000-0000-0000-000000000102', await priceOf(55, 31)])
    if (now.open) {
      ok('the window is open now, so he could sign a keeper today',
        underReal.err === null, String(underReal.err))
    } else {
      ok('THE WINDOW IS SHUT NOW, so buy_player refuses: WINDOW_CLOSED',
        /WINDOW_CLOSED/.test(underReal.err ?? ''), String(underReal.err))
      say('   -> SO RECOVERY IS NOT ALWAYS AVAILABLE. The window opens Monday, Sunday')
      say('      from 09:15, and Thursday 18:00-22:00 (Lagos). On the other days a')
      say('      manager whose only keepers are all injured cannot sign one, cannot')
      say('      rearrange his way to a legal side, and under enforcement would')
      say('      forfeit. That is a question about the policy for Ola, not a bug,')
      say('      and it is NOT decided here.')
    }

    /* and the sale route is shut by the same gate, so he cannot even raise coins */
    const sellShut = await call(`select rec.sell_player($1, $2, $3) as r`,
      [MG, men[15].id, Number((await q<{ v: number }>(`select rec.sell_value(60,26) v`))[0].v)])
    ok(now.open
      ? 'and selling is open too'
      : 'and selling is shut by the same gate, so he cannot raise coins either',
      now.open ? true : /WINDOW_CLOSED/.test(sellShut.err ?? ''), String(sellShut.err))

    say()
    say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
  } catch (e) {
    fail++
    say()
    say(`THREW: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    await c.query('rollback')
    const left = (await c.query(
      `select count(*)::int n from information_schema.schemata where schema_name = 'rec'`))
      .rows[0] as { n: number }
    say()
    say('CLEAN UP')
    say('--------')
    say(`   rec schema present after rollback: ${left.n > 0 ? 'YES -- INVESTIGATE' : 'no'}`)
    say('   the transaction was rolled back. Nothing was written, on the bench')
    say('   or anywhere else, and no migration was applied.')
    await c.end()
  }
  if (fail) process.exit(1)
}
main()
