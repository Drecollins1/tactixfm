/**
 * Tactix FM — a match that stopped, all the way through to the table
 * (chat 60)
 *
 *   npx --yes tsx sim/abandoned.ts
 *
 * THE BENCH ONLY. Migrations 085 and 086 are applied to a scratch SCHEMA
 * inside one transaction that is always rolled back, so neither the bench's
 * own tables nor production are touched. Nothing is applied anywhere by
 * running this.
 *
 * Ola, chat 60:
 *
 *   "show examples of the proposed abandonment result when: the
 *    non-offending team is winning 5-0 / winning 2-1 / losing 0-2 / both
 *    teams become unable to continue. Distinguish the score actually played
 *    from any awarded score. Awarded goals must not become player goals or
 *    assists. Statistics and fatigue from played minutes must be applied
 *    once, including after retries."
 *
 * So the four cases are played out on real tables with the real functions,
 * and for each one the output prints the score PLAYED, the score AWARDED,
 * what each club's league row became, and what reached the players. Then
 * every step is run again, twice, to show nothing moves a second time.
 *
 * sim/forfeit.ts is the other half: a fixture that never started. This one
 * is a match with football in it.
 */
import './env'
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { awardedFrom, standingFor, forfeitNote, type ForfeitSide, type Played } from '../lib/forfeit'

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
 * A miniature of the real tables -- the columns the rule actually depends
 * on, and no others, so the test says plainly what it rests on.
 */
const SCHEMA = `
create schema ab;

create table ab.leagues (id uuid primary key, name text, tier text);
create table ab.clubs (id uuid primary key, name text, claimed_by uuid);
create table ab.matches (
  id uuid primary key, league_id uuid, round int, match_date timestamptz,
  home_club_id uuid, away_club_id uuid, home_score int, away_score int,
  status text, commentary jsonb, match_stats jsonb, engine_state jsonb,
  full_time_at timestamptz, paused_until timestamptz, pause_requests jsonb
    default '{}'::jsonb, pause_minute int,
  stats_applied boolean default false, fatigue_applied boolean default false,
  forfeit text check (forfeit is null or forfeit in ('home','away','both')),
  abandoned jsonb, awarded_home int, awarded_away int
);
create table ab.league_clubs (
  league_id uuid, club_id uuid, played int default 0, won int default 0,
  drawn int default 0, lost int default 0, goals_for int default 0,
  goals_against int default 0, points int default 0, forfeited int default 0
);
create table ab.players (
  id uuid primary key, club_id uuid, name text, position text,
  squad_role text, apps int default 0, goals int default 0,
  assists int default 0, clean_sheets int default 0, freshness int default 100,
  injured_for int default 0, stamina int default 60
);
create table ab.managers (id uuid primary key, coins int default 0);
`

/**
 * 086's functions, against the scratch schema. Read out of the migration
 * file itself rather than retyped, so a test cannot pass against a version
 * of the rule that is not the one being shipped.
 */
function fromMigration(file: string, startAt: string, endAt: string): string {
  /**
   * NORMALISED TO LF FIRST. The markers below contain newlines, and a fresh
   * checkout on Windows gets CRLF ones -- so this threw "could not find
   * ...save_advance(" in a new worktree while working perfectly in an older
   * one. Neither the test nor the migration was wrong; the line endings
   * were. (chat 61)
   */
  const src = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const a = src.indexOf(startAt)
  if (a < 0) throw new Error(`could not find "${startAt}" in ${file}`)
  const b = src.indexOf(endAt, a)
  if (b < 0) throw new Error(`could not find "${endAt}" after it in ${file}`)
  return src.slice(a, b)
}

const M86 = 'supabase/migrations/086_a_match_that_stopped.sql'

/** awarded_from, save_advance, finish_matches, apply_match_fatigue -- verbatim. */
const FNS = [
  fromMigration(M86, 'create or replace function public.awarded_from(', '\ncomment on function'),
  fromMigration(M86, 'create or replace function public.save_advance(\n  p_match', '\nrevoke all on function public.save_advance'),
  fromMigration(M86, 'create or replace function public.finish_matches()', '\nrevoke all on function public.finish_matches'),
  fromMigration(M86, 'create or replace function public.apply_match_fatigue(p_match uuid)', '\nrevoke all on function public.apply_match_fatigue'),
]
  .join('\n')
  // the scratch schema, and one stub: pause_now is never reached on an
  // abandonment, which is itself one of the things asserted below
  // search_path first, then the qualified names. Unqualified calls inside
  // the bodies -- awarded_from(), pause_now(), matches%rowtype -- then
  // resolve to the scratch schema on their own, which is the point.
  .replace(/set search_path (to 'public'|= public)/g, "set search_path to 'ab'")
  .replace(/public\./g, 'ab.')

const STUB = `
create or replace function ab.pause_now(p_match uuid, p_minute int, p_seconds int)
returns jsonb language plpgsql set search_path to 'ab' as $x$
begin
  -- if this is ever reached on an abandoned match the test fails loudly
  insert into ab.managers (id, coins) values (gen_random_uuid(), -999999);
  return '{}'::jsonb;
end; $x$;
`

const L = '11111111-1111-1111-1111-111111111111'
const A = 'aaaaaaaa-0000-0000-0000-000000000001'
const B = 'bbbbbbbb-0000-0000-0000-000000000002'
const MG_A = 'cccccccc-0000-0000-0000-00000000000a'
const MG_B = 'cccccccc-0000-0000-0000-00000000000b'

/** Eleven men a side, each with a name a goal can be credited to. */
function squad(club: string, tag: string): string {
  const rows: string[] = []
  for (let i = 0; i < 11; i++) {
    rows.push(
      `('${tag}0000${String(i).padStart(2, '0')}-0000-0000-0000-000000000000'::uuid,`
      + ` '${club}', '${tag}-player-${i}', '${i === 0 ? 'GK' : 'MF'}', 'Starting XI')`,
    )
  }
  return `insert into ab.players (id, club_id, name, position, squad_role) values\n  ${rows.join(',\n  ')};`
}

const SEED = `
insert into ab.leagues (id, name, tier) values ('${L}', 'Gold', 'Gold');
insert into ab.managers (id, coins) values ('${MG_A}', 0), ('${MG_B}', 0);
insert into ab.clubs (id, name, claimed_by) values
  ('${A}', 'Alpha FC', '${MG_A}'), ('${B}', 'Beta FC', '${MG_B}');
insert into ab.league_clubs (league_id, club_id) values ('${L}', '${A}'), ('${L}', '${B}');
${squad(A, 'a1')}
${squad(B, 'b1')}
`

/* ------------------------------------------------------------------ cases */

interface Case {
  name: string
  /** who went below seven */
  side: ForfeitSide
  /** the score when the referee stopped it */
  played: { home: number; away: number }
  minute: number
}

/**
 * Ola's four, written from the point of view he asked for -- "the
 * non-offending team". AWAY is the side that went below the minimum in the
 * first three, so Alpha FC (home) is the club that could carry on.
 */
const CASES: Case[] = [
  { name: 'the non-offending team is winning 5-0', side: 'away', played: { home: 5, away: 0 }, minute: 71 },
  { name: 'the non-offending team is winning 2-1', side: 'away', played: { home: 2, away: 1 }, minute: 63 },
  { name: 'the non-offending team is losing 0-2', side: 'away', played: { home: 0, away: 2 }, minute: 58 },
  { name: 'both teams become unable to continue', side: 'both', played: { home: 1, away: 1 }, minute: 80 },
  /**
   * THE BOUNDARY, which Ola asked for by name. The rule is "a lead of at
   * least three", so these two are the first scores on the right side of
   * it -- and the pair that would move if anybody ever restated the rule
   * as "three clear goals AND a clean sheet", or as a tie-break on goals
   * scored. 4-1 keeps the opponent's goal; 5-2 keeps both of them.
   */
  { name: 'the boundary: winning 4-1, a lead of exactly three', side: 'away', played: { home: 4, away: 1 }, minute: 66 },
  { name: 'the boundary: winning 5-2, a lead of exactly three', side: 'away', played: { home: 5, away: 2 }, minute: 74 },
  // and the first score on the WRONG side of it, so the line is pinned
  // from both directions rather than only from above
  { name: 'just inside the line: winning 3-1, a lead of two', side: 'away', played: { home: 3, away: 1 }, minute: 52 },
]

/**
 * The commentary the engine would have written for that score. It matters
 * because apply_match_fatigue credits goals and assists FROM THE
 * COMMENTARY, which is the whole reason an awarded goal cannot become a
 * player's goal: there is no event behind it.
 */
function commentaryFor(c: Case): string {
  const events: Record<string, unknown>[] = []
  let minute = 5
  const goal = (team: 'home' | 'away', tag: string, i: number) => {
    events.push({
      minute, type: 'goal', team,
      player: `${tag}-player-${i}`, playerId: null,
      assist: `${tag}-player-${i === 1 ? 2 : 1}`, assistId: null,
      text: 'a goal',
    })
    minute += 7
  }
  for (let i = 0; i < c.played.home; i++) goal('home', 'a1', (i % 9) + 1)
  for (let i = 0; i < c.played.away; i++) goal('away', 'b1', (i % 9) + 1)
  if (c.minute > 45) events.push({ minute: 45, type: 'half_time', team: null, text: 'half time' })
  events.sort((x, y) => Number(x.minute) - Number(y.minute))
  return JSON.stringify(events)
}

/* -------------------------------------------------------------------- run */

async function main() {
  const url = process.env.TEST_PG
  /* the scratch schema says WHAT is written; this says WHERE (chat 61).
     The address is checked before the client exists, so a wrong database
     is not even connected to. */
  const ref = requireBenchConnection(url)

  const c = new Client({ connectionString: url })
  await c.connect()
  await requireBenchServer(c, ref)
  say('A MATCH THAT STOPPED   bench, scratch schema, rolled back')

  try {
    await c.query('begin')
    await c.query(SCHEMA)
    await c.query(STUB)
    await c.query(FNS)
    await c.query(SEED)
    await c.query("set local search_path = ab, public")

    /* ------------------------------------------------------------- 0 */
    rule('0. THE AWARD IS ONE RULE, NOT TWO')
    /**
     * lib/forfeit.ts and awarded_from() in 086 both decide what a stopped
     * match is given -- one for the pages, one for the league table. Two
     * copies of a rule drift, so they are compared on every case rather
     * than trusted.
     */
    let agreed = 0
    let compared = 0
    for (const side of ['home', 'away', 'both'] as ForfeitSide[]) {
      for (let h = 0; h <= 7; h++) {
        for (let a = 0; a <= 7; a++) {
          compared++
          const { rows } = await c.query('select ab.awarded_from($1, $2, $3) as x', [side, h, a])
          const sql = rows[0].x as number[]
          const ts = awardedFrom(side, { home: h, away: a })
          if (sql[0] === ts.home && sql[1] === ts.away) agreed++
          else if (agreed + 1 < compared) {
            say(`   differ: ${side} ${h}-${a} -> SQL ${sql.join('-')}, TS ${ts.home}-${ts.away}`)
          }
        }
      }
    }
    say(`   ${agreed} / ${compared} scores agree (3 sides x 0-7 x 0-7)`)
    ok('the SQL and the TypeScript award the same result, every time',
      agreed === compared, `${compared - agreed} differed`)

    /* ------------------------------------------------------------ 0b */
    rule('0b. THE SIMPLER RULE IS THE SAME RULE')
    /**
     * Ola restated it as "preserve the played score if the non-offending
     * side leads by at least three goals". The code used to compare
     * row(goal difference, goals scored) against row(3, 3) -- a tie-break
     * form, which invited the question of what a difference of three with
     * fewer than three scored should do.
     *
     * The answer is that it cannot arise: a lead of three or more with a
     * non-negative goals-against means at least three were scored. So the
     * second clause never decided anything, and the restatement is a
     * simplification. That is asserted here rather than reasoned about,
     * because "it cannot arise" is exactly the kind of claim that is wrong
     * once in a hundred and ninety-two cases.
     */
    const lexicographic = (side: ForfeitSide, h: number, a: number): Played => {
      if (side === 'both') return { home: 0, away: 0 }
      const [mine, theirs] = side === 'home' ? [a, h] : [h, a]
      const stands = mine - theirs > 3 || (mine - theirs === 3 && mine >= 3)
      if (stands) return { home: h, away: a }
      return side === 'home' ? { home: 0, away: 3 } : { home: 3, away: 0 }
    }
    let same = 0
    let both = 0
    for (const side of ['home', 'away', 'both'] as ForfeitSide[]) {
      for (let h = 0; h <= 7; h++) {
        for (let a = 0; a <= 7; a++) {
          both++
          const now = awardedFrom(side, { home: h, away: a })
          const then = lexicographic(side, h, a)
          if (now.home === then.home && now.away === then.away) same++
          else say(`   differ: ${side} ${h}-${a}: lead-only ${now.home}-${now.away},`
            + ` lexicographic ${then.home}-${then.away}`)
        }
      }
    }
    say(`   ${same} / ${both} identical to the form it replaced`)
    ok('"a lead of three" and the old tie-break decide every score alike',
      same === both, `${both - same} differed`)
    say('   -> so the restatement changed the wording and not the behaviour,')
    say('      and the four cases already reviewed still hold as reviewed.')

    /* ------------------------------------------------------------- 1-4 */
    let n = 0
    for (const kase of CASES) {
      n++
      const id = `eeeeeeee-0000-0000-0000-00000000000${n}`
      const awarded = awardedFrom(kase.side, kase.played)
      const stands = awarded.home === kase.played.home && awarded.away === kase.played.away

      rule(`${n}. ${kase.name.toUpperCase()}`)

      // ---- the match, live, with the minutes already played ------------
      await c.query(
        `insert into ab.matches (id, league_id, round, match_date, home_club_id,
            away_club_id, home_score, away_score, status, commentary, engine_state,
            full_time_at)
         values ($1, $2, 1, now() - interval '1 hour', $3, $4, $5, $6, 'live',
                 $7::jsonb,
                 jsonb_build_object('fromMinute', $8::int, 'events', $7::jsonb),
                 now() + interval '7 days')`,
        [id, L, A, B, kase.played.home, kase.played.away, commentaryFor(kase), kase.minute],
      )

      const evCount = JSON.parse(commentaryFor(kase)).length

      // ---- the engine's write-back: the referee stops it ---------------
      // exactly what advanceLive passes, with the abandonment attached
      const abandonment = JSON.stringify({
        minute: kase.minute,
        side: kase.side,
        men: {
          home: kase.side === 'home' || kase.side === 'both' ? 6 : 10,
          away: kase.side === 'away' || kase.side === 'both' ? 6 : 10,
        },
      })
      const stopped = {
        fromMinute: 999,
        events: JSON.parse(commentaryFor(kase)),
        abandoned: JSON.parse(abandonment),
      }

      const wrote = await c.query(
        `select ab.save_advance($1, $2, $3, $4, $5, $6::jsonb, null, $7::jsonb,
                                null, null, 30, $8::jsonb) as ok`,
        [id, kase.minute, evCount, kase.played.home, kase.played.away,
          commentaryFor(kase), JSON.stringify(stopped), abandonment],
      )
      ok('save_advance wrote the abandonment', wrote.rows[0].ok === true)

      let m = (await c.query(
        `select home_score, away_score, forfeit, awarded_home, awarded_away,
                abandoned ->> 'minute' as stopped_at, status, full_time_at <= now() as due
           from ab.matches where id = $1`, [id])).rows[0]

      say('')
      say(`   SCORE PLAYED     ${m.home_score}-${m.away_score}   (what happened on the pitch, in ${m.stopped_at} minutes)`)
      say(`   SCORE AWARDED    ${m.awarded_home}-${m.awarded_away}   ${stands ? '<- the played score STANDS' : '<- the played score was REPLACED'}`)
      say(`   stopped          ${kase.side === 'both' ? 'both clubs' : kase.side === 'home' ? 'Alpha FC (home)' : 'Beta FC (away)'} went below seven`)
      say('')

      ok('the played score is untouched by the award',
        m.home_score === kase.played.home && m.away_score === kase.played.away,
        `${m.home_score}-${m.away_score}`)
      ok('the awarded score is what lib/forfeit.ts says it is',
        m.awarded_home === awarded.home && m.awarded_away === awarded.away,
        `${m.awarded_home}-${m.awarded_away} vs ${awarded.home}-${awarded.away}`)
      ok('the match is still live, so the ordinary ending runs on it',
        m.status === 'live')
      ok('and its full time is now, so the next tick picks it up', m.due === true)
      ok('no half-time break was taken on a match that has just stopped',
        (await c.query('select count(*)::int as n from ab.managers where coins < 0')).rows[0].n === 0)

      // ---- the played minutes: statistics and fatigue -------------------
      const fat = await c.query('select ab.apply_match_fatigue($1) as x', [id])
      ok('the played minutes were applied', fat.rows[0].x.ok === true
        && fat.rows[0].x.alreadyDone !== true)

      // ---- the completion ----------------------------------------------
      const fin = await c.query('select ab.finish_matches() as n')
      ok('the fixture was completed by the ordinary finishing pass',
        fin.rows[0].n === 1, String(fin.rows[0].n))

      const table = async () => (await c.query(
        `select c.name, lc.played, lc.won, lc.drawn, lc.lost, lc.forfeited,
                lc.goals_for, lc.goals_against, lc.points
           from ab.league_clubs lc join ab.clubs c on c.id = lc.club_id
          where lc.league_id = $1 order by c.name`, [L])).rows

      const t = await table()
      say('')
      say('   THE LEAGUE TABLE')
      say('                      P   W   D   L   F  GF  GA  Pts')
      for (const r of t) {
        say(`   ${String(r.name).padEnd(16)}`
          + [r.played, r.won, r.drawn, r.lost, r.forfeited, r.goals_for, r.goals_against, r.points]
            .map((x) => String(x).padStart(3)).join(' '))
      }

      const alpha = t.find((r) => r.name === 'Alpha FC')!
      const beta = t.find((r) => r.name === 'Beta FC')!

      ok('played = won + drawn + lost + forfeited, for both clubs',
        alpha.played === alpha.won + alpha.drawn + alpha.lost + alpha.forfeited
        && beta.played === beta.won + beta.drawn + beta.lost + beta.forfeited)

      if (kase.side === 'both') {
        ok('NEITHER CLUB IS GIVEN A DRAW', alpha.drawn === 0 && beta.drawn === 0,
          `${alpha.drawn} / ${beta.drawn}`)
        ok('nor a point', alpha.points === 0 && beta.points === 0,
          `${alpha.points} / ${beta.points}`)
        ok('nor a goal either way',
          alpha.goals_for === 0 && alpha.goals_against === 0
          && beta.goals_for === 0 && beta.goals_against === 0)
        ok('and it is counted as a forfeit, so the row still adds up',
          alpha.forfeited === 1 && beta.forfeited === 1)
      } else {
        const won = kase.side === 'away' ? alpha : beta
        const lost = kase.side === 'away' ? beta : alpha
        ok('the club that could carry on takes the three points',
          won.points === 3 && won.won === 1, `${won.points} pts`)
        ok('the club that could not takes the loss',
          lost.lost === 1 && lost.points === 0)
        ok('the table was given the AWARDED goals, not the played ones',
          won.goals_for === Math.max(awarded.home, awarded.away)
          && lost.goals_against === Math.max(awarded.home, awarded.away),
          `${won.goals_for} / ${lost.goals_against}`)
      }

      // ---- the players --------------------------------------------------
      const pl = await c.query(
        `select c.name as club, sum(p.goals)::int as goals, sum(p.assists)::int as assists,
                sum(p.apps)::int as apps, sum(p.clean_sheets)::int as sheets
           from ab.players p join ab.clubs c on c.id = p.club_id
          group by c.name order by c.name`)
      say('')
      say('   WHAT REACHED THE PLAYERS')
      for (const r of pl.rows) {
        say(`   ${String(r.club).padEnd(16)} ${r.goals} goals, ${r.assists} assists,`
          + ` ${r.apps} appearances, ${r.sheets} clean sheet${r.sheets === 1 ? '' : 's'}`)
      }

      const homeGoals = pl.rows.find((r) => r.club === 'Alpha FC')!.goals
      const awayGoals = pl.rows.find((r) => r.club === 'Beta FC')!.goals

      ok('PLAYER GOALS MATCH THE SCORE PLAYED, not the score awarded',
        homeGoals === kase.played.home && awayGoals === kase.played.away,
        `${homeGoals}-${awayGoals} vs played ${kase.played.home}-${kase.played.away}`)

      if (!stands) {
        /**
         * THE CLAIM, SIDE BY SIDE. Comparing totals is not enough and
         * case 2 is why: 2-1 played and 3-0 awarded are both three goals,
         * so a totals check passes while the goals have in fact moved
         * from one club to the other. What has to be true is that each
         * club's TABLE goals and its PLAYERS' goals come apart.
         */
        const tableFor = { home: alpha.goals_for as number, away: beta.goals_for as number }
        const creditedFor = { home: homeGoals, away: awayGoals }
        ok('the table and the players disagree, which is the point',
          tableFor.home !== creditedFor.home || tableFor.away !== creditedFor.away,
          `table ${tableFor.home}-${tableFor.away}, credited ${creditedFor.home}-${creditedFor.away}`)
        ok('and the players were credited the score PLAYED, to the goal',
          creditedFor.home === kase.played.home && creditedFor.away === kase.played.away)
        say(`   -> the table has ${tableFor.home}-${tableFor.away}; the players between them`
          + ` scored ${creditedFor.home}-${creditedFor.away}.`)
        say('      There is no event behind an awarded goal, so there is nothing for')
        say('      the credit to attach to. Not a rule -- an absence.')
      }

      ok('the legs that ran were tired',
        (await c.query('select count(*)::int as n from ab.players where freshness < 100')).rows[0].n > 0)
      ok('and every man who started has an appearance',
        pl.rows.every((r) => r.apps === 11))

      const sheets = pl.rows.reduce((s, r) => s + r.sheets, 0)
      if (kase.side === 'both') {
        ok('no clean sheet for a match neither club could finish', sheets === 0,
          String(sheets))
      } else if (kase.played.away === 0 || kase.played.home === 0) {
        const offending = kase.side === 'away' ? 'Beta FC' : 'Alpha FC'
        ok('a clean sheet is never credited to the club that walked away',
          pl.rows.find((r) => r.club === offending)!.sheets === 0)
      }

      // ---- coins --------------------------------------------------------
      const coins = (await c.query('select sum(coins)::int as n from ab.managers')).rows[0].n
      ok('NO MATCH-RESULT COINS: the result was awarded, not earned', coins === 0,
        String(coins))
      say('   -> this is a decision, not a derivation. Ola\'s rule says an')
      say('      unplayed fixture pays no coins; extending it to an awarded')
      say('      result means the club that turned up gets its points and no')
      say('      money. Paying the winner instead is one line in 086.')

      // ---- ONCE ONLY, AFTER RETRIES -------------------------------------
      say('')
      say('   RETRIES')
      const snapshot = async () => JSON.stringify({
        t: await table(),
        p: (await c.query('select id, goals, assists, apps, clean_sheets, freshness,'
          + ' injured_for from ab.players order by id')).rows,
        c: (await c.query('select id, coins from ab.managers order by id')).rows,
        m: (await c.query('select home_score, away_score, awarded_home, awarded_away,'
          + " status, forfeit, abandoned ->> 'minute' as stopped from ab.matches where id = $1",
          [id])).rows,
      })
      const was = await snapshot()

      // the whole path again, twice over, exactly as an overlapping tick
      // or a retried request would run it
      const again: string[] = []
      for (let k = 0; k < 2; k++) {
        const w = await c.query(
          `select ab.save_advance($1, $2, $3, $4, $5, $6::jsonb, null, $7::jsonb,
                                  null, null, 30, $8::jsonb) as ok`,
          [id, kase.minute, evCount, kase.played.home, kase.played.away,
            commentaryFor(kase), JSON.stringify(stopped), abandonment])
        again.push(`save_advance=${w.rows[0].ok}`)
        const f = await c.query('select ab.apply_match_fatigue($1) as x', [id])
        again.push(`fatigue=${f.rows[0].x.alreadyDone ? 'alreadyDone' : 'APPLIED'}`)
        const fm = await c.query('select ab.finish_matches() as n')
        again.push(`finish_matches=${fm.rows[0].n}`)
      }
      say(`   ${again.join('  ')}`)

      const now2 = await snapshot()
      ok('NOTHING MOVED. The table, the players and the purses are identical',
        was === now2)
      ok('save_advance refused both retries', again.filter((x) => x === 'save_advance=false').length === 2)
      ok('the fatigue was not applied a second time',
        again.filter((x) => x === 'fatigue=alreadyDone').length === 2)
      ok('and the fixture was not completed a second time',
        again.filter((x) => x === 'finish_matches=0').length === 2)

      // ---- what the manager is told -------------------------------------
      say('')
      say('   WHAT EACH MANAGER SEES')
      for (const atHome of [true, false]) {
        const club = atHome ? 'Alpha FC' : 'Beta FC'
        const st = standingFor(kase.side, atHome, awarded)
        say(`   ${club.padEnd(10)} ${st.padEnd(8)} ${forfeitNote(kase.side, atHome, kase.played, kase.minute)}`)
      }
      if (kase.side === 'both') {
        ok('neither manager is shown a D',
          standingFor(kase.side, true, awarded) === 'forfeit'
          && standingFor(kase.side, false, awarded) === 'forfeit')
      }

      // clear the table for the next case
      await c.query('update ab.league_clubs set played=0, won=0, drawn=0, lost=0,'
        + ' forfeited=0, goals_for=0, goals_against=0, points=0')
      await c.query('update ab.players set goals=0, assists=0, apps=0,'
        + ' clean_sheets=0, freshness=100, injured_for=0')
      await c.query('update ab.managers set coins=0')
      await c.query('delete from ab.matches where id = $1', [id])
    }

    /* ------------------------------------------------------------- 5 */
    rule('5. AN ORDINARY MATCH IS COMPLETELY UNAFFECTED')
    /**
     * The point of the whole exercise. 086 changes finish_matches and
     * apply_match_fatigue, both of which run on every match in the game.
     * If an ordinary 2-1 came out any differently, the release would be a
     * change to live behaviour dressed up as a feature switch -- which is
     * the mistake sim/switch-off.ts exists because I already made once.
     */
    const ORD = 'ffffffff-0000-0000-0000-000000000001'
    await c.query(
      `insert into ab.matches (id, league_id, round, match_date, home_club_id,
          away_club_id, home_score, away_score, status, commentary, engine_state,
          full_time_at)
       values ($1, $2, 2, now() - interval '2 hours', $3, $4, 2, 1, 'live',
               $5::jsonb, jsonb_build_object('fromMinute', 999, 'events', $5::jsonb),
               now() - interval '1 minute')`,
      [ORD, L, A, B, commentaryFor({ name: '', side: 'away', played: { home: 2, away: 1 }, minute: 90 })],
    )
    await c.query('select ab.apply_match_fatigue($1)', [ORD])
    const ordFin = await c.query('select ab.finish_matches() as n')
    const ord = (await c.query(
      `select c.name, lc.played, lc.won, lc.drawn, lc.lost, lc.forfeited,
              lc.goals_for, lc.goals_against, lc.points
         from ab.league_clubs lc join ab.clubs c on c.id = lc.club_id
        where lc.league_id = $1 order by c.name`, [L])).rows
    const ordM = (await c.query(
      'select forfeit, awarded_home, awarded_away, status from ab.matches where id = $1',
      [ORD])).rows[0]
    const ordCoins = (await c.query('select sum(coins)::int as n from ab.managers')).rows[0].n

    say(`   2-1, played out, completed: ${ordFin.rows[0].n}`)
    say('                      P   W   D   L   F  GF  GA  Pts')
    for (const r of ord) {
      say(`   ${String(r.name).padEnd(16)}`
        + [r.played, r.won, r.drawn, r.lost, r.forfeited, r.goals_for, r.goals_against, r.points]
          .map((x) => String(x).padStart(3)).join(' '))
    }
    ok('no forfeit, no awarded score', ordM.forfeit === null
      && ordM.awarded_home === null && ordM.awarded_away === null)
    ok('the winner takes three points and two goals',
      ord[0].won === 1 && ord[0].points === 3 && ord[0].goals_for === 2)
    ok('the loser takes the loss and the goal it scored',
      ord[1].lost === 1 && ord[1].goals_for === 1)
    ok('forfeited stays at nought for both', ord[0].forfeited === 0 && ord[1].forfeited === 0)
    /**
     * 3,000 for a win at Gold's x5.5, which is 16,500 -- PRODUCTION'S rate,
     * not the 1,500 this line used to expect. The repository's finish_matches
     * pays 1,500 flat and production has not run that for a long time; the
     * difference only came to light when production was recorded on
     * 11 November 2026. (chat 61)
     */
    ok('AND THE COINS ARE STILL PAID: 3,000 for the win at x5.5, 0 for the loss',
      ordCoins === 16500, String(ordCoins))

  } finally {
    await c.query('rollback')
    await c.end()
  }

  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
  say('The transaction was rolled back. Nothing was written, on the bench or anywhere else.')
  if (fail) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
