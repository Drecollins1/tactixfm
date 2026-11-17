/**
 * Tactix FM — put migration 108 on the BENCH, and take it off again.
 *
 *   npx --yes tsx sim/apply-108.ts          install, then prove it re-runs
 *   npx --yes tsx sim/apply-108.ts --undo   remove every object it created
 *
 * WHY IT EXISTS. The screens have to be walked through signed in, on a phone
 * width, against a real database -- a fixture page cannot show what the
 * squad screen does when a mark ends two bids. This installs the migration
 * where that is safe to do, and takes it off afterwards so the bench is left
 * as it was found.
 *
 * NEVER PRODUCTION. benchOnly checks the address before the client is built
 * and asks the open connection who answered before anything is written.
 * There is no argument, flag or environment variable here that can name the
 * live database.
 *
 * --undo drops exactly what 108 creates and nothing else. It is written out
 * rather than generated so that it can be read: the column, the table, the
 * four triggers and the six functions.
 */

import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  const k = line.slice(0, at).trim()
  if (!process.env[k]) process.env[k] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}

const HERE = join(import.meta.dirname ?? __dirname, '..')
const FILE = '108_a_man_can_be_kept_and_a_man_can_be_watched.sql'

/**
 * THE BENCH'S `offers` TABLE IS OLDER THAN THE GAME'S.
 *
 * It was copied for rollover work and never caught up with 042, so it has
 * no swap_player_id, counter_fee, rounds, message or decided_at -- all of
 * which production has had since October. 108 reads two of them, so the
 * bench is brought up to the shape 042 left before the migration goes on,
 * and put back afterwards.
 *
 * This is a BENCH REPAIR, not part of 108: production needs none of it, and
 * the migration file says nothing about these columns.
 */
const CATCHUP = `
alter table public.offers add column if not exists swap_player_id uuid;
alter table public.offers add column if not exists counter_fee integer;
alter table public.offers add column if not exists rounds integer not null default 0;
alter table public.offers add column if not exists message text;
alter table public.offers add column if not exists decided_at timestamptz;
`

const CATCHUP_UNDO = `
alter table public.offers drop column if exists swap_player_id;
alter table public.offers drop column if exists counter_fee;
alter table public.offers drop column if exists rounds;
alter table public.offers drop column if exists message;
alter table public.offers drop column if exists decided_at;
`

const UNDO = `
drop trigger if exists shortlist_news on public.players;
drop trigger if exists players_not_for_sale_guard on public.players;
drop trigger if exists offers_not_for_sale on public.offers;
drop trigger if exists clubs_manager_changed on public.clubs;
drop function if exists public.shortlist_news();
drop function if exists public.players_not_for_sale_guard();
drop function if exists public.offers_not_for_sale();
drop function if exists public.clubs_manager_changed();
drop function if exists public.shortlist_set(uuid, uuid, boolean);
drop function if exists public.set_not_for_sale(uuid, uuid, boolean);
drop function if exists public.bids_at_risk(uuid);
drop function if exists public.player_state(uuid);
drop table if exists public.shortlists;
alter table public.players drop column if exists not_for_sale;
`

const census = async (db: Client) => {
  const { rows } = await db.query(`
    select (select count(*) from information_schema.columns
             where table_schema = 'public' and table_name = 'players'
               and column_name = 'not_for_sale')::int as col,
           (select count(*) from information_schema.tables
             where table_schema = 'public' and table_name = 'shortlists')::int as tbl,
           (select count(*) from pg_trigger t join pg_class k on k.oid = t.tgrelid
             where not t.tgisinternal and t.tgname in ('players_not_for_sale_guard',
               'offers_not_for_sale', 'shortlist_news', 'clubs_manager_changed'))::int as trg,
           (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('shortlist_set', 'set_not_for_sale',
               'bids_at_risk', 'player_state', 'shortlist_news', 'players_not_for_sale_guard',
               'offers_not_for_sale', 'clubs_manager_changed'))::int as fns,
           (select count(*) from players where not_for_sale is true)::int as marked`)
  return rows[0] as { col: number; tbl: number; trg: number; fns: number; marked: number }
}

;(async () => {
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const db = new Client({ connectionString: conn })
  await db.connect()
  await requireBenchServer(db, ref)

  const undo = process.argv.includes('--undo')
  try {
    if (undo) {
      const before = await census(db)
      console.log('before:', JSON.stringify(before))
      await db.query(UNDO)
      /**
       * The catch-up columns go too, but only while no row is using them:
       * the bench had none when this ran, and a row that appeared since is
       * somebody else's work, not this harness's to throw away.
       */
      const { rows: used } = await db.query(
        `select count(*)::int n from offers
          where swap_player_id is not null or counter_fee is not null
             or message is not null or decided_at is not null`)
      if (Number((used[0] as { n: number }).n) === 0) {
        await db.query(CATCHUP_UNDO)
        console.log('the 042-shape columns this harness added are gone too')
      } else {
        console.log('LEAVING the 042-shape columns: rows are using them now')
      }
      const { rows } = await db.query(`
        select (select count(*) from information_schema.columns
                 where table_schema='public' and table_name='players'
                   and column_name='not_for_sale')::int as col,
               (select count(*) from information_schema.tables
                 where table_schema='public' and table_name='shortlists')::int as tbl,
               (select count(*) from pg_trigger t join pg_class k on k.oid=t.tgrelid
                 where not t.tgisinternal and t.tgname in ('players_not_for_sale_guard',
                   'offers_not_for_sale','shortlist_news','clubs_manager_changed'))::int as trg,
               (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                 where n.nspname='public' and p.proname in ('shortlist_set','set_not_for_sale',
                   'bids_at_risk','player_state','shortlist_news','players_not_for_sale_guard',
                   'offers_not_for_sale','clubs_manager_changed'))::int as fns`)
      const after = rows[0] as { col: number; tbl: number; trg: number; fns: number }
      console.log('after: ', JSON.stringify(after))
      const clean = after.col === 0 && after.tbl === 0 && after.trg === 0 && after.fns === 0
      console.log(clean ? 'The bench is as it was.' : 'SOMETHING IS LEFT BEHIND.')
      process.exitCode = clean ? 0 : 1
    } else {
      const { rows: had } = await db.query(
        `select count(*)::int n from information_schema.columns
          where table_schema = 'public' and table_name = 'offers'
            and column_name in ('swap_player_id','counter_fee','rounds','message','decided_at')`)
      console.log(`the bench's offers table has ${(had[0] as { n: number }).n} of 042's five columns`)
      await db.query(CATCHUP)
      console.log('brought up to the shape 042 left (bench repair, not part of 108)')

      const sql = readFileSync(join(HERE, 'supabase', 'migrations', FILE), 'utf8')
      await db.query(sql)
      console.log('108 applied.')
      await db.query(sql)
      console.log('and it runs a second time without complaint (re-runnable).')
      console.log('now:', JSON.stringify(await census(db)))
    }
  } finally {
    await db.end()
  }
})().catch((e) => {
  console.error('FAILED:', e instanceof Error ? e.message : String(e))
  process.exit(1)
})
