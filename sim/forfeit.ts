/**
 * Tactix FM — the walkover and the double forfeit (chat 60)
 *
 *   npx --yes tsx sim/forfeit.ts
 *
 * THE BENCH ONLY. Migration 085 is applied to a scratch SCHEMA inside one
 * transaction that is always rolled back, so neither the bench's own tables
 * nor production are touched. Nothing is applied anywhere by running this.
 *
 * WHAT IT HAS TO PROVE
 *
 *   1. one side short  -> 3-0, three points, an ordinary win and loss
 *   2. both sides short -> labelled, zero points, and NOT a draw
 *   3. played = won + drawn + lost + forfeited, still, afterwards
 *   4. nothing else moves: no apps, goals, freshness, injuries or coins
 *   5. ONCE ONLY, including two callers at the same instant on two real
 *      connections -- the scheduler runs every minute and may overlap
 */
import './env'
import { Client } from 'pg'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { readFileSync } from 'node:fs'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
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
 * A miniature of the real tables. The migration's logic is what is under
 * test, not the production schema's hundred columns, and building it here
 * means the test says exactly which columns the rule depends on.
 */
const SCHEMA = `
create schema ff;
set local search_path = ff, public;

create table ff.leagues (id uuid primary key, name text, tier text);
create table ff.clubs (id uuid primary key, name text);
create table ff.seasons (id uuid primary key, season_number int);
create table ff.matches (
  id uuid primary key, season_id uuid, league_id uuid, round int,
  match_date timestamptz, home_club_id uuid, away_club_id uuid,
  home_score int, away_score int, status text, is_friendly boolean default false,
  forfeit text check (forfeit is null or forfeit in ('home','away','both'))
);
create table ff.league_clubs (
  league_id uuid, club_id uuid, played int default 0, won int default 0,
  drawn int default 0, lost int default 0, goals_for int default 0,
  goals_against int default 0, points int default 0, forfeited int default 0
);
create table ff.players (
  id uuid primary key, club_id uuid, apps int default 0, goals int default 0,
  assists int default 0, clean_sheets int default 0, freshness int default 100,
  injured_for int default 0
);
create table ff.managers (id uuid primary key, coins int default 0);
`

/** migration 085's function, against the scratch schema */
const FN = `
create or replace function ff.resolve_forfeit(p_match uuid, p_side text)
returns jsonb language plpgsql set search_path = ff, public as $fn$
declare
  v_match ff.matches%rowtype;
  v_home integer;
  v_away integer;
begin
  if p_side is null or p_side not in ('home','away','both') then
    raise exception 'BAD_SIDE: expected home, away or both';
  end if;
  v_home := case p_side when 'away' then 3 else 0 end;
  v_away := case p_side when 'home' then 3 else 0 end;

  update ff.matches
     set status = 'completed', forfeit = p_side,
         home_score = v_home, away_score = v_away
   where id = p_match and status in ('scheduled','pending')
  returning * into v_match;

  if not found then return jsonb_build_object('claimed', false); end if;

  if p_side = 'both' then
    update ff.league_clubs
       set played = played + 1, forfeited = forfeited + 1
     where league_id = v_match.league_id
       and club_id in (v_match.home_club_id, v_match.away_club_id);
  else
    update ff.league_clubs
       set played = played + 1, lost = lost + 1, goals_against = goals_against + 3
     where league_id = v_match.league_id
       and club_id = case p_side when 'home' then v_match.home_club_id else v_match.away_club_id end;
    update ff.league_clubs
       set played = played + 1, won = won + 1,
           goals_for = goals_for + 3, points = points + 3
     where league_id = v_match.league_id
       and club_id = case p_side when 'home' then v_match.away_club_id else v_match.home_club_id end;
  end if;

  return jsonb_build_object('claimed', true, 'match', v_match.id, 'side', p_side,
                            'home_score', v_home, 'away_score', v_away);
end;
$fn$;
`

const L = '11111111-1111-1111-1111-111111111111'
const S = '22222222-2222-2222-2222-222222222222'
const A = 'aaaaaaaa-0000-0000-0000-000000000001'
const B = 'bbbbbbbb-0000-0000-0000-000000000002'
const M1 = 'dddddddd-0000-0000-0000-000000000001'
const M2 = 'dddddddd-0000-0000-0000-000000000002'
const M3 = 'dddddddd-0000-0000-0000-000000000003'

const seed = `
insert into ff.leagues values ('${L}', 'Test League', 'Bronze');
insert into ff.seasons values ('${S}', 1);
insert into ff.clubs values ('${A}', 'Alpha'), ('${B}', 'Beta');
insert into ff.league_clubs (league_id, club_id) values ('${L}','${A}'), ('${L}','${B}');
insert into ff.matches (id, season_id, league_id, round, match_date, home_club_id, away_club_id, status)
values ('${M1}','${S}','${L}',1, now(), '${A}','${B}','scheduled'),
       ('${M2}','${S}','${L}',2, now(), '${A}','${B}','scheduled'),
       ('${M3}','${S}','${L}',3, now(), '${A}','${B}','scheduled');
insert into ff.players (id, club_id, apps, goals, freshness, injured_for)
values ('eeeeeeee-0000-0000-0000-000000000001','${A}', 7, 2, 64, 0),
       ('eeeeeeee-0000-0000-0000-000000000002','${B}', 9, 4, 71, 2);
insert into ff.managers values ('ffffffff-0000-0000-0000-000000000001', 125000);
`

type Row = {
  club_id: string; played: number; won: number; drawn: number; lost: number
  goals_for: number; goals_against: number; points: number; forfeited: number
}

;(async () => {
  const conn = process.env.TEST_PG
  /**
   * WHICH DATABASE WILL THIS REACH? The address is checked BEFORE the
   * client is built, so a wrong one is never even dialled; the cluster
   * that answers is checked before the first `create schema`. A scratch
   * schema inside a rolled-back transaction says what is written, not
   * where (chat 61).
   */
  const ref = requireBenchConnection(conn)
  const db = new Client({ connectionString: conn })
  await db.connect()
  await requireBenchServer(db, ref)
  say(`FORFEIT RULES   ${new Date().toISOString()}`)
  say(`bench: ${String(process.env.TEST_SUPABASE_URL).replace('https://', '').split('.')[0]}`)
  say('scratch schema inside a rolled-back transaction; nothing is applied')

  const table = async (c: Client = db) =>
    (await c.query<Row>(
      `select club_id, played, won, drawn, lost, goals_for, goals_against, points, forfeited
         from ff.league_clubs order by club_id`)).rows
  const show = (rows: Row[]) => {
    for (const r of rows) {
      say(`      ${(r.club_id === A ? 'Alpha' : 'Beta').padEnd(6)}`
        + ` P${String(r.played).padStart(2)} W${r.won} D${r.drawn} L${r.lost}`
        + ` F${r.forfeited}  ${String(r.goals_for).padStart(2)}-${String(r.goals_against).padEnd(2)}`
        + `  ${String(r.points).padStart(2)}pts`)
    }
  }
  const consistent = (rows: Row[]) =>
    rows.every((r) => r.played === r.won + r.drawn + r.lost + r.forfeited)

  try {
    await db.query('begin')
    await db.query(SCHEMA)
    await db.query(FN)
    await db.query(seed)

    /* ------------------------------------------------- 1. one side short */
    rule('1. ONE SIDE CANNOT FIELD THE MINIMUM')
    const r1 = await db.query<{ r: { claimed: boolean; home_score: number; away_score: number } }>(
      'select ff.resolve_forfeit($1, $2) as r', [M1, 'home'])
    say(`   resolve_forfeit(home) -> ${JSON.stringify(r1.rows[0].r)}`)
    const m1 = (await db.query('select status, forfeit, home_score, away_score from ff.matches where id = $1', [M1])).rows[0]
    say(`   the fixture: ${JSON.stringify(m1)}`)
    ok('it was claimed', r1.rows[0].r.claimed === true)
    ok('the score is 3-0 to the side that turned up',
      m1.home_score === 0 && m1.away_score === 3, `${m1.home_score}-${m1.away_score}`)
    ok('the fixture is completed, not left scheduled', m1.status === 'completed', m1.status)
    ok('and labelled as a forfeit by the home club', m1.forfeit === 'home', String(m1.forfeit))
    const t1 = await table()
    show(t1)
    const alpha1 = t1.find((r) => r.club_id === A)!
    const beta1 = t1.find((r) => r.club_id === B)!
    ok('the opponent takes three points', beta1.points === 3, String(beta1.points))
    ok('and it is an ordinary win', beta1.won === 1 && beta1.lost === 0 && beta1.drawn === 0)
    ok('the defaulting club gets none', alpha1.points === 0, String(alpha1.points))
    ok('and an ordinary loss', alpha1.lost === 1 && alpha1.won === 0 && alpha1.drawn === 0)
    ok('goals are 3 and 0 the right way round',
      beta1.goals_for === 3 && alpha1.goals_against === 3
      && beta1.goals_against === 0 && alpha1.goals_for === 0)
    ok('neither is marked as a double forfeit',
      alpha1.forfeited === 0 && beta1.forfeited === 0)
    ok('played = won + drawn + lost + forfeited', consistent(t1))

    /* ------------------------------------------------- 2. both short */
    rule('2. NEITHER SIDE CAN FIELD THE MINIMUM')
    const r2 = await db.query<{ r: { claimed: boolean } }>(
      'select ff.resolve_forfeit($1, $2) as r', [M2, 'both'])
    say(`   resolve_forfeit(both) -> ${JSON.stringify(r2.rows[0].r)}`)
    const m2 = (await db.query('select status, forfeit, home_score, away_score from ff.matches where id = $1', [M2])).rows[0]
    say(`   the fixture: ${JSON.stringify(m2)}`)
    ok('the fixture resolves rather than staying scheduled', m2.status === 'completed', m2.status)
    ok('it is LABELLED a double forfeit', m2.forfeit === 'both', String(m2.forfeit))
    ok('the stored score is 0-0', m2.home_score === 0 && m2.away_score === 0)
    const t2 = await table()
    show(t2)
    const alpha2 = t2.find((r) => r.club_id === A)!
    const beta2 = t2.find((r) => r.club_id === B)!
    ok('NEITHER club gains a point',
      alpha2.points === alpha1.points && beta2.points === beta1.points,
      `${alpha2.points}/${beta2.points} from ${alpha1.points}/${beta1.points}`)
    ok('it is NOT recorded as a draw -- `drawn` did not move',
      alpha2.drawn === 0 && beta2.drawn === 0, `${alpha2.drawn}/${beta2.drawn}`)
    ok('nor as a win or a loss for anybody',
      alpha2.won === alpha1.won && alpha2.lost === alpha1.lost
      && beta2.won === beta1.won && beta2.lost === beta1.lost)
    ok('both are counted as having played it',
      alpha2.played === alpha1.played + 1 && beta2.played === beta1.played + 1)
    ok('both carry a forfeited mark, which is what makes it visible',
      alpha2.forfeited === 1 && beta2.forfeited === 1)
    ok('no goals were credited either way',
      alpha2.goals_for === alpha1.goals_for && beta2.goals_for === beta1.goals_for
      && alpha2.goals_against === alpha1.goals_against && beta2.goals_against === beta1.goals_against)
    ok('played = won + drawn + lost + forfeited, still', consistent(t2))
    say('   -> a 0-0 with drawn + 1 would have handed both clubs a point and')
    say('      been indistinguishable from a goalless game. This cannot be.')

    /* ------------------------------------------------- 3. nothing else moved */
    rule('3. NO FOOTBALL WAS PLAYED, SO NOTHING ELSE MOVED')
    const pl = (await db.query<{ apps: number; goals: number; freshness: number; injured_for: number }>(
      'select apps, goals, freshness, injured_for from ff.players order by id')).rows
    const coins = (await db.query<{ coins: number }>('select coins from ff.managers')).rows[0]
    say(`   players: ${JSON.stringify(pl)}`)
    say(`   coins:   ${coins.coins}`)
    ok('no appearances were credited', pl[0].apps === 7 && pl[1].apps === 9)
    ok('no goals were credited', pl[0].goals === 2 && pl[1].goals === 4)
    ok('nobody got more tired', pl[0].freshness === 64 && pl[1].freshness === 71)
    ok('no injury was rolled, and an existing one did not tick down',
      pl[0].injured_for === 0 && pl[1].injured_for === 2)
    ok('no match-result coins were paid', coins.coins === 125000)

    /* ------------------------------------------------- 4. once only */
    rule('4. ONCE ONLY, EVEN WITH TWO CALLERS AT THE SAME INSTANT')
    const before = await table()
    const again = await db.query<{ r: { claimed: boolean } }>(
      'select ff.resolve_forfeit($1, $2) as r', [M1, 'home'])
    say(`   calling it a second time on a resolved fixture -> ${JSON.stringify(again.rows[0].r)}`)
    ok('the second call refuses to claim', again.rows[0].r.claimed === false)
    const after = await table()
    ok('and the table did not move', JSON.stringify(before) === JSON.stringify(after))

    const N = 8
    const winners = await Promise.all(
      Array.from({ length: N }, () =>
        db.query<{ r: { claimed: boolean } }>('select ff.resolve_forfeit($1, $2) as r', [M3, 'away'])),
    )
    const claimed = winners.filter((w) => w.rows[0].r.claimed).length
    say(`   ${N} calls on one unresolved fixture -> ${claimed} claimed it`)
    ok('exactly one caller resolves the fixture', claimed === 1, String(claimed))
    const t3 = await table()
    show(t3)
    ok('the table moved exactly once',
      t3.find((r) => r.club_id === A)!.points === alpha2.points + 3,
      `${t3.find((r) => r.club_id === A)!.points} from ${alpha2.points}`)
    ok('played = won + drawn + lost + forfeited, after all of it', consistent(t3))
    say('   (these share one connection, so they serialise -- section 5 is the')
    say('    one that actually proves it)')
  } finally {
    await db.query('rollback')
    const gone = await db.query<{ n: string }>(
      `select count(*)::text as n from information_schema.schemata where schema_name = 'ff'`)
    say()
    say(`   rolled back. scratch schema present: ${gone.rows[0].n === '0' ? 'no' : 'YES -- investigate'}`)
    await db.end()
  }

  /* ============================================================ 5. the race
   *
   * TWO REAL SESSIONS. Everything above ran on one connection inside one
   * transaction, so those calls serialised and prove nothing about two
   * schedulers overlapping. This is the part that does.
   *
   * The scratch schema has to be COMMITTED for a second session to see it,
   * so this one is created for real and dropped in the finally. An UNSAFE
   * version of the function -- select, then update, the obvious way to
   * write it -- runs as the control. Without a control, a passing race says
   * only that the race did not happen to occur.
   *
   * This is the shape of mistake 084 was written to fix, so it gets the
   * same treatment.
   */
  rule('5. TWO REAL SESSIONS, RACING')
  const race = new Client({ connectionString: String(process.env.TEST_PG) })
  await race.connect()
  try {
    await race.query('drop schema if exists ff_race cascade')
    await race.query(SCHEMA.replace(/ff\./g, 'ff_race.').replace('create schema ff;', 'create schema ff_race;')
      .replace('set local search_path = ff, public;', ''))
    await race.query(FN.replace(/ff\./g, 'ff_race.').replace('search_path = ff, public', 'search_path = ff_race, public'))
    // the obvious, wrong way: look first, then write
    await race.query(`
      create or replace function ff_race.resolve_unsafe(p_match uuid, p_side text)
      returns jsonb language plpgsql set search_path = ff_race, public as $fn$
      declare v_match ff_race.matches%rowtype;
      begin
        select * into v_match from ff_race.matches
         where id = p_match and status in ('scheduled','pending');
        if not found then return jsonb_build_object('claimed', false); end if;
        perform pg_sleep(0.25);          -- the window every such check has
        update ff_race.matches set status = 'completed', forfeit = p_side,
               home_score = 0, away_score = 3 where id = p_match;
        update ff_race.league_clubs
           set played = played + 1, won = won + 1,
               goals_for = goals_for + 3, points = points + 3
         where league_id = v_match.league_id and club_id = v_match.away_club_id;
        return jsonb_build_object('claimed', true);
      end; $fn$;`)

    const reseed = async () => {
      await race.query('delete from ff_race.matches; delete from ff_race.league_clubs; '
        + 'delete from ff_race.players; delete from ff_race.managers; '
        + 'delete from ff_race.clubs; delete from ff_race.leagues; delete from ff_race.seasons')
      await race.query(seed.replace(/ff\./g, 'ff_race.'))
    }
    const pointsOf = async (club: string) =>
      Number((await race.query<{ points: number }>(
        'select points from ff_race.league_clubs where club_id = $1', [club])).rows[0].points)

    const two = async (fn: string) => {
      const c1 = new Client({ connectionString: String(process.env.TEST_PG) })
      const c2 = new Client({ connectionString: String(process.env.TEST_PG) })
      await c1.connect(); await c2.connect()
      try {
        const both = await Promise.all([
          c1.query<{ r: { claimed: boolean } }>(`select ff_race.${fn}($1,$2) as r`, [M1, 'home']),
          c2.query<{ r: { claimed: boolean } }>(`select ff_race.${fn}($1,$2) as r`, [M1, 'home']),
        ])
        return both.filter((b) => b.rows[0].r.claimed).length
      } finally { await c1.end(); await c2.end() }
    }

    await reseed()
    const unsafeClaims = await two('resolve_unsafe')
    const unsafePoints = await pointsOf(B)
    say(`   the UNSAFE version (select, then update)`)
    say(`      sessions that claimed it   ${unsafeClaims}`)
    say(`      points awarded to Beta     ${unsafePoints}   (3 would be correct)`)
    ok('the control really is broken -- it pays out twice',
      unsafeClaims === 2 && unsafePoints === 6,
      `${unsafeClaims} claims, ${unsafePoints} points`)
    say('   -> so the race is real, and a passing result below means something')

    await reseed()
    const safeClaims = await two('resolve_forfeit')
    const safePoints = await pointsOf(B)
    say()
    say(`   migration 085's version (one claiming UPDATE)`)
    say(`      sessions that claimed it   ${safeClaims}`)
    say(`      points awarded to Beta     ${safePoints}`)
    ok('exactly one session claims the fixture', safeClaims === 1, String(safeClaims))
    ok('and the three points are awarded exactly once', safePoints === 3, String(safePoints))
    const rows = (await race.query<Row>(
      `select club_id, played, won, drawn, lost, goals_for, goals_against, points, forfeited
         from ff_race.league_clubs order by club_id`)).rows
    show(rows)
    ok('played = won + drawn + lost + forfeited', consistent(rows))
    ok('nobody played the fixture twice', rows.every((r) => r.played === 1))
  } finally {
    await race.query('drop schema if exists ff_race cascade')
    const left = await race.query<{ n: string }>(
      `select count(*)::text as n from information_schema.schemata where schema_name = 'ff_race'`)
    say()
    say(`   cleaned up. ff_race schema present: ${left.rows[0].n === '0' ? 'no' : 'YES -- investigate'}`)
    await race.end()
  }

  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
  say('Nothing was applied to any database.')
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
