-- 071_history_remembers_the_name.sql
--
-- Tactix FM: transfer history keeps the names it was written with.
--
-- Run in the Supabase SQL Editor on 23 October 2026, two days before the
-- season 10 rollover. This file is a RECORD of what is in the database.
--
-- Part 2 reported: 426 from-clubs, 166 to-clubs, 30 swap partners named;
-- 10 older names RECORDED and 4 INFERRED; existing columns unchanged.
-- Verified afterwards by recomputing all 592 club references and all 30
-- partners independently from match_archive and players -- 0 disagreed
-- (sim/verify-071.ts, read-only).
--
-- WHY, AND WHAT THE DEADLINE IS.
--
-- `transfers.from_club_id` and `to_club_id` are ON DELETE SET NULL (036), and
-- `swap_with` is ON DELETE SET NULL on players. No name is stored anywhere. So
-- the moment a club is deleted, every transfer that mentions it stops saying
-- where the player came from and starts reading "Signed from the free-agent
-- pool" -- a sentence that is simply false. The same happens to a swap when
-- the partner is deleted along with his club.
--
-- apply_rollover deletes computer clubs (004 step 5, still current), and
-- /api/rollover runs on a five-minute cron, so this is not a manual event.
-- Season 10 ends 25 October 23:59.
--
-- Measured on 23 October: 530 rows, 592 club references, 30 swap partners.
-- Nothing is dangling yet -- all 85 clubs named in history and all 30 partners
-- are alive -- so a backfill TODAY is lossless. After each rollover some names
-- are gone for good. That is the whole reason for the hurry; the next rollover
-- itself costs little (one club, 7 rows, no manager's player).
--
-- WHY A TRIGGER RATHER THAN EDITING THE WRITERS.
--
-- `transfers` is written by apply_ageing (031), complete_offer (069),
-- recordTransfer in app/api/market/route.ts, and the acceptance path touches
-- ai_offers_round, decide_offer_ai and judge_swap_offer, which are hand-made
-- in the database and NOT in this repository. A BEFORE INSERT trigger covers
-- writers that cannot be read or edited from here. Migration 048 chose a
-- trigger over rewriting apply_rollover for exactly this reason.
--
-- WHY THE BACKFILL READS match_archive AND NOT clubs.name.
--
-- A club id can be RENAMED: lib/claimClub.ts frees a club and clears
-- setup_completed_at, and app/api/club-setup/route.ts then writes a new name
-- onto that same id. Seven clubs in the history have been renamed, and for
-- fourteen club references the archive proves a different name was in use when
-- the row was written. Two of them are BARCA KINGS FC's swaps of 15 October,
-- with a club then called Oshogbo City and called Lagos United today -- while
-- a DIFFERENT club carries the name Oshogbo City now. Backfilling today's name
-- would put a false club in a manager's career history, so the backfill asks
-- match_archive what the club was playing as on the day, which is a record
-- rather than a guess. New rows need none of this: the trigger reads the name
-- while it is still current.
--
-- RECORDED AND INFERRED ARE NOT THE SAME THING, AND THIS FILE SAYS WHICH.
--
-- Of those fourteen, ten rest on a match the club actually played ON OR BEFORE
-- the day of the transfer: the archive says it ran out under that name while
-- the deal was being done, and that is a record. The other four are transfers
-- DATED EARLIER THAN ANY archived match for that club, so the name comes from
-- the earliest archived match that exists, which is AFTER the transfer. That
-- is an INFERENCE -- the club carried that name shortly afterwards, so it
-- probably carried it then. It is the best recoverable history and it is
-- better than today's name, which we know to be wrong for that date; it is not
-- a verified fact, and nothing here pretends it is.
--
-- The pre-flight counts the two separately (lines 9 and 10), the migration
-- reports them separately, and Part 3 prints a `basis` column reading
-- 'recorded' or 'inferred' for every row it changed. On 23 October the split
-- was 10 recorded and 4 inferred; all four inferred are one club's early rows
-- (Flaming F/C, then Owerri Dynamos) plus one buy involving Kano Rovers, and
-- both of BARCA KINGS FC's swaps fall in the recorded ten.
--
-- Nothing stores this distinction in the table. It is in the output and in
-- this comment, as agreed; if a column for it is ever wanted, that is a
-- separate decision.
--
-- NAMES ARE NOT KEYS. A reunion is matched on the club ID while the id
-- survives; the stored name is for display, and for saying who a club that no
-- longer exists was. "Jos City" is today a different club from the "Jos City"
-- of 12 October, which is exactly why.
--
-- WHAT THIS DOES NOT DO.
--
-- `transfers.player_id` is ON DELETE CASCADE (068). When a PLAYER is deleted
-- his transfer rows are deleted with him, and this migration does not change
-- that. It preserves the names of clubs and swap partners on rows that still
-- exist; it does not keep a deleted player's own history alive. That is a
-- separate question, deliberately out of scope here.
--
-- Nothing about player unhappiness, transfer requests or loans is touched.
--
-- Proved before writing, on PostgreSQL in-process, against the real
-- complete_offer from 069: sim/history-repair.ts, 12 checks.


-- ===================================================================
-- PART 1 -- PRE-FLIGHT. Read-only. Run this on its own, first.
--
-- `value` should match `expected_23_oct`. If a figure has moved, the game has
-- simply carried on -- a new transfer, a retirement -- and that is fine; the
-- migration guards itself either way. A figure moving a LOT, or either
-- "already gone" row no longer being 0, means a rollover has happened and
-- some names are already lost.
-- ===================================================================

with seen as (
  select home_club_id as club_id, home_name as name, played_at
    from public.match_archive where home_club_id is not null
  union all
  select away_club_id, away_name, played_at
    from public.match_archive where away_club_id is not null
),
ref as (
  select id, created_at, from_club_id as club_id
    from public.transfers where from_club_id is not null
  union all
  select id, created_at, to_club_id
    from public.transfers where to_club_id is not null
),
resolved as (
  select r.club_id,
         (c.id is null) as club_row_missing,
         c.name as name_today,
         -- 'recorded': the club played under that name on or before this date.
         -- 'inferred': no archived match that early, so the earliest one after
         -- it is used instead. 'today': no archived match at all.
         case
           when exists (select 1 from seen s
                         where s.club_id = r.club_id and s.played_at <= r.created_at)
             then 'recorded'
           when exists (select 1 from seen s where s.club_id = r.club_id)
             then 'inferred'
           else 'today'
         end as basis,
         coalesce(
           (select s.name from seen s
             where s.club_id = r.club_id and s.played_at <= r.created_at
             order by s.played_at desc limit 1),
           (select s.name from seen s
             where s.club_id = r.club_id
             order by s.played_at asc limit 1),
           c.name
         ) as name_then
    from ref r
    left join public.clubs c on c.id = r.club_id
),
report as (
            select 1 as ord,
                   'rows in transfers' as what,
                   (select count(*) from public.transfers) as value,
                   530::bigint as expected_23_oct
  union all select 2, 'from_club_id set',
                   (select count(*) from public.transfers where from_club_id is not null), 426
  union all select 3, 'to_club_id set',
                   (select count(*) from public.transfers where to_club_id is not null), 166
  union all select 4, 'swap_with set',
                   (select count(*) from public.transfers where swap_with is not null), 30
  union all select 5, 'club references in all (from + to)',
                   (select count(*) from resolved), 592
  union all select 6, 'club rows missing (impossible while the FK holds)',
                   (select count(*) from resolved where club_row_missing), 0
  union all select 7, 'swap partners already gone (unrecoverable)',
                   (select count(*) from public.transfers t
                     where t.swap_with is not null
                       and not exists (select 1 from public.players p where p.id = t.swap_with)), 0
  union all select 8, 'references whose club has no name (stay unnamed)',
                   (select count(*) from resolved where not club_row_missing and name_today is null), 0
  union all select 9, 'older name RECORDED (match on or before that date)',
                   (select count(*) from resolved
                     where name_then is distinct from name_today and basis = 'recorded'), 10
  union all select 10, 'older name INFERRED (earliest match is later) -- not verified',
                   (select count(*) from resolved
                     where name_then is distinct from name_today and basis = 'inferred'), 4
)
select ord, what, value, expected_23_oct,
       case when value = expected_23_oct then 'unchanged' else 'MOVED since 23 Oct' end as note
  from report
 order by ord;


-- ===================================================================
-- PART 2 -- THE MIGRATION. One transaction: all of it, or none of it.
--
-- Any guard that fires raises, and the whole transaction rolls back, leaving
-- the database exactly as it is now. Run Part 1 first and read its numbers.
-- ===================================================================

begin;

-- 1 -- the three columns. Nullable and additive, so every existing writer
--      keeps working untouched, named column lists and all.

alter table public.transfers
  add column if not exists from_club_name text,
  add column if not exists to_club_name   text,
  add column if not exists swap_with_name text;

comment on column public.transfers.from_club_name is
  'The club he left, by the name it carried that day. Kept because from_club_id is ON DELETE SET NULL.';
comment on column public.transfers.to_club_name is
  'The club he joined, by the name it carried that day.';
comment on column public.transfers.swap_with_name is
  'The man who went the other way. Kept because swap_with is ON DELETE SET NULL.';

-- 2 -- the trigger. It only reads, assigns and returns: `select into` against
--      a row that is not there yields NULL rather than raising, so this
--      cannot fail a transfer or a rollover. BEFORE INSERT only, so it never
--      rewrites a row that already exists. It fills a column only when that
--      column arrives empty, so a writer that wants to state a name itself
--      still can.

create or replace function public.name_the_transfer()
returns trigger
language plpgsql
set search_path to 'public'
as $fn$
begin
  if new.from_club_name is null and new.from_club_id is not null then
    select name into new.from_club_name from clubs where id = new.from_club_id;
  end if;

  if new.to_club_name is null and new.to_club_id is not null then
    select name into new.to_club_name from clubs where id = new.to_club_id;
  end if;

  if new.swap_with_name is null and new.swap_with is not null then
    select name into new.swap_with_name from players where id = new.swap_with;
  end if;

  return new;
end
$fn$;

drop trigger if exists name_the_transfer on public.transfers;

create trigger name_the_transfer
  before insert on public.transfers
  for each row execute function public.name_the_transfer();

-- 3 -- prove the trigger works here, against this database's own clubs and
--      players, BEFORE anything is committed -- and without writing a single
--      row to `transfers`. The probe inserts into a throwaway copy of the
--      table that no other session can see and that goes away at commit.

do $probe$
declare
  v_club uuid; v_club_name text;
  v_other uuid;
  v_partner uuid; v_partner_name text;
  v_player uuid;
  v_got_club text; v_got_partner text;
begin
  create temporary table probe_transfers
    (like public.transfers including defaults) on commit drop;

  create trigger name_the_transfer
    before insert on probe_transfers
    for each row execute function public.name_the_transfer();

  select id, name into v_club, v_club_name
    from public.clubs where name is not null order by id limit 1;
  select id into v_other
    from public.clubs where id <> v_club order by id limit 1;
  select id, name into v_partner, v_partner_name
    from public.players where name is not null order by id limit 1;
  select id into v_player
    from public.players where id <> v_partner order by id limit 1;

  if v_club is null or v_partner is null then
    raise exception 'ABORTED: no club or no player to probe with';
  end if;

  insert into probe_transfers
    (id, player_id, from_club_id, to_club_id, swap_with, price, transfer_type, created_at)
  values
    (gen_random_uuid(), v_player, v_club, v_other, v_partner, 0, 'probe', now());

  select from_club_name, swap_with_name into v_got_club, v_got_partner
    from probe_transfers limit 1;

  if v_got_club is distinct from v_club_name then
    raise exception 'ABORTED, probe failed: from_club_name came back %, expected %',
      coalesce(v_got_club, 'NULL'), v_club_name;
  end if;

  if v_got_partner is distinct from v_partner_name then
    raise exception 'ABORTED, probe failed: swap_with_name came back %, expected %',
      coalesce(v_got_partner, 'NULL'), v_partner_name;
  end if;

  raise notice 'probe: the trigger filled club "%" and partner "%" on a throwaway table',
    v_got_club, v_got_partner;

  drop table probe_transfers;
end
$probe$;

-- 4 -- the backfill, and the guards around it.
--
--      Every update touches only cells that are NULL, so no existing value
--      can be overwritten; the checksum either side proves that not one
--      pre-existing column changed at all.

do $fill$
declare
  v_before text; v_after text;
  v_from int; v_to int; v_swap int;
  v_left int;
  v_recorded int;
  v_inferred int;
begin
  -- a fingerprint of every column that existed before this migration
  select md5(coalesce(string_agg(
           t.id::text || '|' || coalesce(t.player_id::text, '')
             || '|' || coalesce(t.from_club_id::text, '')
             || '|' || coalesce(t.to_club_id::text, '')
             || '|' || coalesce(t.swap_with::text, '')
             || '|' || coalesce(t.price::text, '')
             || '|' || coalesce(t.transfer_type, '')
             || '|' || coalesce(t.status, '')
             || '|' || coalesce(t.season_id::text, '')
             || '|' || t.created_at::text,
           chr(10) order by t.id), ''))
    into v_before
    from public.transfers t;

  -- How many references will take an older name than the club carries now,
  -- and -- the part that matters -- on what evidence. 'recorded' means the
  -- club played a match under that name on or before the date of the
  -- transfer. 'inferred' means there is no archived match that early, so the
  -- earliest one AFTER it was used: a reasonable reading of the record, not a
  -- verified fact. The two are never added together.
  with seen as (
    select home_club_id as club_id, home_name as name, played_at
      from public.match_archive where home_club_id is not null
    union all
    select away_club_id, away_name, played_at
      from public.match_archive where away_club_id is not null
  ),
  ref as (
    select from_club_id as club_id, created_at
      from public.transfers where from_club_id is not null and from_club_name is null
    union all
    select to_club_id, created_at
      from public.transfers where to_club_id is not null and to_club_name is null
  ),
  judged as (
    select case
             when exists (select 1 from seen s
                           where s.club_id = r.club_id and s.played_at <= r.created_at)
               then 'recorded'
             when exists (select 1 from seen s where s.club_id = r.club_id)
               then 'inferred'
             else 'today'
           end as basis,
           coalesce(
             (select s.name from seen s where s.club_id = r.club_id
               and s.played_at <= r.created_at order by s.played_at desc limit 1),
             (select s.name from seen s where s.club_id = r.club_id
               order by s.played_at asc limit 1),
             c.name) as name_then,
           c.name as name_today
      from ref r
      join public.clubs c on c.id = r.club_id
  )
  select count(*) filter (where basis = 'recorded'),
         count(*) filter (where basis = 'inferred')
    into v_recorded, v_inferred
    from judged
   where name_then is distinct from name_today;

  -- the club he left
  with seen as (
    select home_club_id as club_id, home_name as name, played_at
      from public.match_archive where home_club_id is not null
    union all
    select away_club_id, away_name, played_at
      from public.match_archive where away_club_id is not null
  )
  update public.transfers t
     set from_club_name = coalesce(
           (select s.name from seen s where s.club_id = t.from_club_id
             and s.played_at <= t.created_at order by s.played_at desc limit 1),
           (select s.name from seen s where s.club_id = t.from_club_id
             order by s.played_at asc limit 1),
           (select c.name from public.clubs c where c.id = t.from_club_id))
   where t.from_club_id is not null
     and t.from_club_name is null;
  get diagnostics v_from = row_count;

  -- the club he joined
  with seen as (
    select home_club_id as club_id, home_name as name, played_at
      from public.match_archive where home_club_id is not null
    union all
    select away_club_id, away_name, played_at
      from public.match_archive where away_club_id is not null
  )
  update public.transfers t
     set to_club_name = coalesce(
           (select s.name from seen s where s.club_id = t.to_club_id
             and s.played_at <= t.created_at order by s.played_at desc limit 1),
           (select s.name from seen s where s.club_id = t.to_club_id
             order by s.played_at asc limit 1),
           (select c.name from public.clubs c where c.id = t.to_club_id))
   where t.to_club_id is not null
     and t.to_club_name is null;
  get diagnostics v_to = row_count;

  -- the man who went the other way. Players are generated once and never
  -- renamed -- nothing in the codebase writes players.name after creation --
  -- so players.name IS the name he carried that day.
  update public.transfers t
     set swap_with_name = p.name
    from public.players p
   where p.id = t.swap_with
     and t.swap_with_name is null;
  get diagnostics v_swap = row_count;

  -- GUARD: nothing that could have been named may be left unnamed
  select count(*) into v_left
    from public.transfers t
   where (t.from_club_id is not null and t.from_club_name is null
            and exists (select 1 from public.clubs c
                         where c.id = t.from_club_id and c.name is not null))
      or (t.to_club_id is not null and t.to_club_name is null
            and exists (select 1 from public.clubs c
                         where c.id = t.to_club_id and c.name is not null))
      or (t.swap_with is not null and t.swap_with_name is null
            and exists (select 1 from public.players p
                         where p.id = t.swap_with and p.name is not null));

  if v_left <> 0 then
    raise exception 'ABORTED: % row(s) could have been named and were not', v_left;
  end if;

  -- GUARD: not one pre-existing column may have changed
  select md5(coalesce(string_agg(
           t.id::text || '|' || coalesce(t.player_id::text, '')
             || '|' || coalesce(t.from_club_id::text, '')
             || '|' || coalesce(t.to_club_id::text, '')
             || '|' || coalesce(t.swap_with::text, '')
             || '|' || coalesce(t.price::text, '')
             || '|' || coalesce(t.transfer_type, '')
             || '|' || coalesce(t.status, '')
             || '|' || coalesce(t.season_id::text, '')
             || '|' || t.created_at::text,
           chr(10) order by t.id), ''))
    into v_after
    from public.transfers t;

  if v_after is distinct from v_before then
    raise exception 'ABORTED: an existing column changed. Nothing has been applied.';
  end if;

  raise notice 'named: % from-clubs, % to-clubs, % swap partners', v_from, v_to, v_swap;
  raise notice 'older names taken from the archive: % RECORDED (a match on or before that date)', v_recorded;
  raise notice 'older names taken from the archive: % INFERRED from a later match -- NOT verified', v_inferred;
  raise notice 'existing columns unchanged (fingerprint %)', left(v_before, 12);
  raise notice 'nothing fillable left unnamed. Committing.';
end
$fill$;

commit;


-- ===================================================================
-- PART 3 -- AFTER-CHECK. Read-only. Run once Part 2 has committed.
--
-- Expect `unnamed` = 0 on all three rows, and the second query to list the
-- fourteen references that took a historical name.
-- ===================================================================

            select 'from-clubs' as which,
                   count(*) filter (where from_club_name is not null) as named,
                   count(*) filter (where from_club_id is not null and from_club_name is null) as unnamed
              from public.transfers
  union all select 'to-clubs',
                   count(*) filter (where to_club_name is not null),
                   count(*) filter (where to_club_id is not null and to_club_name is null)
              from public.transfers
  union all select 'swap partners',
                   count(*) filter (where swap_with_name is not null),
                   count(*) filter (where swap_with is not null and swap_with_name is null)
              from public.transfers;

-- The rows where history and the present disagree, which is the whole point --
-- and, for each, what the name rests on.
--
--   basis = 'recorded'  the club played a match under that name on or before
--                       that date. The archive says so.
--   basis = 'inferred'  no archived match that early; the earliest one AFTER
--                       it was used. A reading of the record, NOT verified.
--
-- Expect 10 recorded and 4 inferred, and never read the two as one figure.

with seen as (
  select home_club_id as club_id, home_name as name, played_at
    from public.match_archive where home_club_id is not null
  union all
  select away_club_id, away_name, played_at
    from public.match_archive where away_club_id is not null
),
changed as (
  select created_at, transfer_type, 'left' as side,
         from_club_id as club_id, from_club_name as said_then
    from public.transfers where from_club_id is not null
  union all
  select created_at, transfer_type, 'joined',
         to_club_id, to_club_name
    from public.transfers where to_club_id is not null
)
select x.created_at::date as on_day,
       x.transfer_type,
       x.side,
       x.said_then,
       c.name as called_now,
       case
         when exists (select 1 from seen s
                       where s.club_id = x.club_id and s.played_at <= x.created_at)
           then 'recorded'
         when exists (select 1 from seen s where s.club_id = x.club_id)
           then 'inferred -- NOT verified'
         else 'today''s name'
       end as basis
  from changed x
  join public.clubs c on c.id = x.club_id
 where x.said_then is distinct from c.name
 order by x.created_at, x.side;


-- ===================================================================
-- PART 4 -- ROLLBACK. Not to be run unless something is wrong.
--
-- The trigger and the function come off cleanly: no writer names them, so
-- removing them puts every insert back exactly as it is today.
--
--    drop trigger if exists name_the_transfer on public.transfers;
--    drop function if exists public.name_the_transfer();
--
-- The backfill needs no undo. It only ever filled cells that were NULL, and
-- the checksum guard proves it altered nothing else, so leaving the names in
-- place is harmless even with the trigger gone.
--
-- The columns can go too:
--
--    alter table public.transfers
--      drop column if exists from_club_name,
--      drop column if exists to_club_name,
--      drop column if exists swap_with_name;
--
-- BUT NEVER AFTER A ROLLOVER HAS RUN. Once a club is deleted its id is set to
-- NULL, and these columns are then the only remaining record of who it was.
-- Dropping them destroys that history for good, and no second backfill can
-- recover it. Drop the trigger if you must; think hard before the columns.
-- ===================================================================
