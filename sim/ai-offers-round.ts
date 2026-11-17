/**
 * Tactix FM — what migration 108's trigger does to a real ai_offers_round.
 *
 *   npx --yes tsx sim/ai-offers-round.ts
 *
 * PostgreSQL 18.6 in this process (PGlite). No connection to Supabase.
 *
 * THE FUNCTION IS THE LIVE ONE, not a stand-in: sim/live-ai-offers-round.sql,
 * captured from the production inventory on 11 November 2026 and compared
 * against the live definition on 17 November -- byte for byte identical,
 * 2,048 characters over 56 lines. 108 is executed as the file ships, with
 * 058's inbox triggers installed, so the counts below are what the real loop
 * does today when it meets a protected player.
 *
 * The first check guards that claim: if the capture file is ever edited, its
 * fingerprint moves and this harness says so, rather than quietly measuring
 * something that is no longer the live body.
 *
 * WHAT IS BEING ASKED. 108's before-insert trigger returns null for an
 * UNMANAGED buyer, which drops that row. In this body the `limit p_max` is on
 * the CANDIDATE select and `v_made` is incremented after every insert
 * statement, so a dropped row still takes a candidate slot and is still
 * counted. Three things need separating:
 *
 *   does it raise, or abort the round?      -- that would be a defect
 *   are unrelated approaches still made?    -- that is the guarantee
 *   is anything left behind for the blocked
 *     approach: a row, a notice, a transfer? -- that is the other guarantee
 *   is the returned `made` right?           -- measured, not assumed
 *
 * transfer_window_open() and player_price() are stubs. Everything else --
 * the candidate query, the 20-hour rule, the squad floor, the fee -- is the
 * captured body.
 */

import { PGlite } from '@electric-sql/pglite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HERE = join(import.meta.dirname ?? __dirname, '..')
const migration = (f: string) => readFileSync(join(HERE, 'supabase', 'migrations', f), 'utf8')
const simFile = (f: string) => readFileSync(join(HERE, 'sim', f), 'utf8')

const HUMAN = '11111111-1111-4111-8111-111111111111'
const AI_ONE = '22222222-2222-4222-8222-222222222222'
const BOSS = '33333333-3333-4333-8333-333333333333'
const LEAGUE = '44444444-4444-4444-8444-444444444444'
const pid = (n: number) => `000000${String(n).padStart(2, '0')}-0000-4000-8000-000000000000`.slice(-36)

const SCHEMA = `
create role anon; create role authenticated; create role service_role;

create table managers (id uuid primary key, coins integer not null default 0);
create table clubs (id uuid primary key, name text, claimed_by uuid, league_tier text);
create table league_clubs (league_id uuid, club_id uuid);
create table players (
  id uuid primary key, name text, club_id uuid, position text, squad_role text,
  overall_rating integer default 70, age integer default 25, injured_for integer default 0,
  no_fee boolean default false, market_tier text, retired_at timestamptz);
create table matches (id uuid primary key, home_club_id uuid, away_club_id uuid, status text);
create table offers (
  id uuid primary key default gen_random_uuid(), player_id uuid, swap_player_id uuid,
  from_club_id uuid, to_club_id uuid, fee integer, counter_fee integer,
  rounds integer not null default 0, status text not null default 'pending', message text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  decided_at timestamptz);
create table transfers (
  id uuid primary key default gen_random_uuid(), player_id uuid,
  from_club_id uuid, to_club_id uuid, price integer, transfer_type text,
  status text, created_at timestamptz default now(), swap_with uuid);
create table notifications (
  id uuid primary key default gen_random_uuid(), club_id uuid not null,
  kind text not null, title text not null, body text not null, href text,
  subject_id uuid, read_at timestamptz, created_at timestamptz not null default now());
create unique index notifications_once
  on notifications (club_id, kind, subject_id) where subject_id is not null;

create table test_flags (window_open boolean not null default true);
insert into test_flags default values;

create or replace function public.transfer_window_open() returns boolean
language sql stable as $w$ select window_open from test_flags limit 1 $w$;

create or replace function public.player_price(p_rating integer, p_age integer)
returns integer language sql immutable as $p$ select p_rating * 1000 $p$;
`

/**
 * A human club of 22, of whom exactly THREE can be approached: everyone else
 * is in the Starting XI, injured, or a free signing. So `limit p_max` with
 * p_max = 3 selects all three and the candidate set is known rather than
 * drawn at random.
 */
const SEED = `
delete from notifications; delete from offers; delete from transfers;
delete from players; delete from league_clubs; delete from clubs; delete from managers;
delete from shortlists;
update test_flags set window_open = true;
insert into managers (id, coins) values ('${BOSS}', 500000);
insert into clubs (id, name, claimed_by, league_tier) values
  ('${HUMAN}', 'Human FC', '${BOSS}', 'Elite'),
  ('${AI_ONE}', 'Machine Town', null, 'Elite');
insert into league_clubs (league_id, club_id) values
  ('${LEAGUE}', '${HUMAN}'), ('${LEAGUE}', '${AI_ONE}');

`

/** the squad, written out so each man's eligibility is visible */
function squad(): string {
  const rows: string[] = []
  for (let i = 0; i < 11; i++) {
    rows.push(`('${pid(i + 1)}', 'XI${i}', '${HUMAN}', 'CM', 'Starting XI', 70, 0, false)`)
  }
  // the three who can be approached
  rows.push(`('${pid(20)}', 'OPEN A', '${HUMAN}', 'CB', 'Bench', 74, 0, false)`)
  rows.push(`('${pid(21)}', 'OPEN B', '${HUMAN}', 'ST', 'Bench', 73, 0, false)`)
  rows.push(`('${pid(22)}', 'OPEN C', '${HUMAN}', 'LM', 'Reserve', 72, 0, false)`)
  // and eight who cannot: injured or free signings, so the squad is 22 but
  // the candidate pool is exactly three
  for (let i = 0; i < 4; i++) {
    rows.push(`('${pid(30 + i)}', 'HURT${i}', '${HUMAN}', 'CB', 'Reserve', 65, 3, false)`)
  }
  for (let i = 0; i < 4; i++) {
    rows.push(`('${pid(40 + i)}', 'FREE${i}', '${HUMAN}', 'CM', 'Reserve', 64, 0, true)`)
  }
  return `insert into players (id, name, club_id, position, squad_role, overall_rating, injured_for, no_fee)
          values ${rows.join(',\n')};`
}

const A = pid(20), B = pid(21), C = pid(22)

let fail = 0
const checks: string[] = []
const ok = (name: string, cond: boolean, got = '') => {
  checks.push(`    ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}
const title = (s: string) => checks.push('', `  ${s}`)
const note = (s: string) => checks.push(`      ${s}`)

;(async () => {
  const db = await PGlite.create()
  await db.exec(SCHEMA)
  await db.exec(migration('058_offers_in_the_inbox.sql'))
  await db.exec(migration('108_a_man_can_be_kept_and_a_man_can_be_watched.sql'))
  await db.exec(simFile('live-ai-offers-round.sql'))

  const q = async <T = Record<string, unknown>>(sql: string) => (await db.query(sql)).rows as T[]
  const one = async <T = Record<string, unknown>>(sql: string) => (await q<T>(sql))[0]
  const num = async (sql: string) => Number((await one<{ n: number }>(sql)).n)

  const reset = async (marked: string[]) => {
    await db.exec(SEED)
    await db.exec(squad())
    if (marked.length > 0) {
      await db.exec(
        `update players set not_for_sale = true where id in (${marked.map((m) => `'${m}'`).join(', ')});`)
    }
  }

  const round = async (max = 3) => {
    let raised: string | null = null
    let made: number | null = null
    let why: string | null = null
    try {
      const r = await one<{ made: number; why: string | null }>(
        `select (ai_offers_round(${max}) ->> 'made')::int made, ai_offers_round(${max}) ->> 'why' why`)
      made = Number(r.made)
      why = r.why
    } catch (e) {
      raised = (e instanceof Error ? e.message : String(e)).trim()
    }
    return { raised, made, why }
  }

  /**
   * ai_offers_round is called twice in that select, which would double every
   * insert. So it is called once, into a temp, for every real measurement.
   */
  const runOnce = async (max = 3) => {
    try {
      const r = await one<{ j: string }>(`select ai_offers_round(${max})::text j`)
      const j = JSON.parse(String(r.j)) as { ok: boolean; made: number; why?: string }
      return { raised: null as string | null, ...j }
    } catch (e) {
      return { raised: (e instanceof Error ? e.message : String(e)).trim(), ok: false, made: -1 }
    }
  }
  void round

  const counts = async () => ({
    offers: await num(`select count(*)::int n from offers`),
    forA: await num(`select count(*)::int n from offers where player_id = '${A}'`),
    notices: await num(`select count(*)::int n from notifications where kind = 'offer_received'`),
    transfers: await num(`select count(*)::int n from transfers`),
  })

  // ----------------------------------- 0. is this still the compared body?
  title('the capture is the body that was compared against production')
  {
    const text = simFile('live-ai-offers-round.sql')
    const s = text.indexOf('CREATE OR REPLACE FUNCTION public.ai_offers_round')
    const e = text.indexOf('$function$', text.indexOf('$function$', s) + 10) + '$function$'.length
    const def = text.slice(s, e).split('\r\n').join('\n')
    const sum = createHash('md5').update(def, 'utf8').digest('hex')
    const lines = def.split('\n').length
    ok('2,048 characters over 56 lines', def.length === 2048 && lines === 56,
      def.length + ' chars, ' + lines + ' lines')
    ok('md5 83c629f5850f6ee3fb2c6d7581e60693, as compared on 17 November',
      sum === '83c629f5850f6ee3fb2c6d7581e60693', sum)
    note('a different answer here means the capture has been edited, and the')
    note('comparison with production must be made again before these counts')
    note('can be said to describe what is running.')
  }

  // ------------------------------------------------- 1. nobody protected
  title('the control: three candidates, none of them marked')
  await reset([])
  {
    const r = await runOnce(3)
    const c = await counts()
    ok('it did not raise', r.raised === null, r.raised ?? '')
    ok('three approaches made', c.offers === 3, String(c.offers))
    ok('three notices to the human club', c.notices === 3, String(c.notices))
    ok('and it reports made = 3', r.made === 3, String(r.made))
  }

  // ------------------------------------------------------- 2. one marked
  title('MIXED: three candidates, ONE of them not for sale')
  await reset([A])
  {
    const r = await runOnce(3)
    const c = await counts()
    ok('it did not raise', r.raised === null, r.raised ?? '')
    ok('the round was not aborted', r.ok === true)
    ok('TWO approaches were actually inserted', c.offers === 2, String(c.offers))
    ok('neither of them is the protected man', c.forA === 0, String(c.forA))
    ok('two notices, not three', c.notices === 2, String(c.notices))
    ok('nothing pending for the blocked approach',
      await num(`select count(*)::int n from offers where player_id = '${A}' and status = 'pending'`) === 0)
    ok('no notification for it', await num(
      `select count(*)::int n from notifications where body like '%OPEN A%'`) === 0)
    ok('and no transfer could follow from it', c.transfers === 0, String(c.transfers))
    ok('but the RETURNED COUNT still says three', r.made === 3, String(r.made))
    note(`inserted ${c.offers}, notified ${c.notices}, returned made = ${r.made}`)
  }

  // --------------------------------------------------- 3. all protected
  title('ALL PROTECTED: every candidate marked')
  await reset([A, B, C])
  {
    const r = await runOnce(3)
    const c = await counts()
    ok('it did not raise', r.raised === null, r.raised ?? '')
    ok('the round still returns ok', r.ok === true)
    ok('no approach was inserted', c.offers === 0, String(c.offers))
    ok('no notice was written', c.notices === 0, String(c.notices))
    ok('no transfer', c.transfers === 0, String(c.transfers))
    ok('the returned count says three', r.made === 3, String(r.made))
    note(`inserted ${c.offers}, notified ${c.notices}, returned made = ${r.made}`)
  }

  // ---------------------------------------- 4. what the next tick sees
  title('the next tick, after a round that inserted nothing')
  {
    const r = await runOnce(3)
    const c = await counts()
    ok('it runs again without complaint', r.raised === null, r.raised ?? '')
    ok('still nothing inserted', c.offers === 0, String(c.offers))
    ok('and the count says three again', r.made === 3, String(r.made))
    note('a dropped row writes no offer, so the 20-hour rule -- which keys on a')
    note('SELLER having been approached -- never fires. Nothing is suppressed,')
    note('and nothing accumulates: the same three are simply re-drawn.')
  }

  title('the next tick, after a round that DID insert')
  await reset([])
  {
    await runOnce(3)
    const first = await counts()
    const r = await runOnce(3)
    const after = await counts()
    ok('the first round made three', first.offers === 3, String(first.offers))
    ok('the second adds none, by the 20-hour rule', after.offers === 3, String(after.offers))
    ok('and reports made = 0', r.made === 0, String(r.made))
    note('so the overstatement is confined to rounds this trigger touched:')
    note('an ordinary empty round still reports 0.')
  }

  // --------------------------------------- 5. the one real caller's p_max
  title('as the caller actually runs it: p_max = 2, one of the two marked')
  await reset([A])
  {
    const r = await runOnce(2)
    const c = await counts()
    ok('no exception', r.raised === null, r.raised ?? '')
    ok('at most one approach is lost', c.offers >= 1, String(c.offers))
    ok('nothing for the marked man', c.forA === 0, String(c.forA))
    note(`inserted ${c.offers}, notified ${c.notices}, returned made = ${r.made}`)
  }

  await db.close()
  console.log('108\'s trigger against the live ai_offers_round (captured 11 Nov,')
  console.log('compared against production 17 Nov: identical).')
  console.log('PostgreSQL in this process. Nothing touches Supabase.')
  for (const line of checks) console.log(line)
  console.log('')
  console.log(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
