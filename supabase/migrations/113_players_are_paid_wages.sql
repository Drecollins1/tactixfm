-- 113_players_are_paid_wages.sql
--
-- A SQUAD IS A PAYROLL. After every league match the club pays its players,
-- and a manager who cannot pay owes the difference.
--
-- WHY (Ola, 23 November 2026). Every expense in the game until now has been
-- one-off: a player, a stand, a training level. Nothing recurs, so a squad
-- costs nothing to hold and there is no reason to prefer twenty men to
-- twenty-eight. Wages are the first standing cost.
--
-- THE SPECIFICATION this file implements is WAGES-SPECIFICATION.md, approved
-- 23 November 2026. Where a comment here says "approved", that is what it
-- refers to. The nine policy decisions and the five hardship rules are all
-- decided; none of them is re-opened in this file.
--
-- WHAT IS NOT IN THIS FILE, DELIBERATELY
--
--   NO ACTIVATION. Installing 113 charges nobody. `wage_activation` is empty
--   until activate_wages() is called, and every charge site reads it first:
--   no row, no statement, no charge. That is the approved display-only
--   season -- the screens ship, the bills are shown, and the deductions
--   begin a full season later by one function call rather than by a deploy.
--
--   NO GRANT PAYMENT. activate_wages() pays the launch grant, and it is not
--   called here.
--
--   NO ANNOUNCEMENT. The ticker notice and the inbox confirmation are the
--   app's, and the inbox row is written by activate_wages().
--
-- THE BASELINE. 113_BASELINE.md records the production bodies this file is
-- written against, captured 23 November at 23:34 UTC. All twelve of 110's
-- splices are live; the ten bodies are fingerprinted; 113_ROLLBACK.sql
-- restores them character for character. The repository is not the rollback.

-- ===========================================================================
-- 0. PREFLIGHT
--
-- Refuse before anything changes if a name is taken by something that is not
-- what this file expects. 108 and 112 refuse the same way and for the same
-- reason: a table or column of a different shape silently changes what every
-- statement below means.
-- ===========================================================================

do $$
declare
  v_type text;
  v_null text;
begin
  if exists (select 1 from information_schema.tables
              where table_schema = 'public' and table_name = 'match_finances') then
    select data_type, is_nullable into v_type, v_null
      from information_schema.columns
     where table_schema = 'public' and table_name = 'match_finances'
       and column_name = 'wage_bill';
    if v_type is distinct from 'integer' then
      raise exception
        'match_finances already exists and its wage_bill is % -- not what 113 '
        'expects. Nothing changed.', coalesce(v_type, 'missing');
    end if;
  end if;

  if exists (select 1 from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname = 'wage_settle_credit') then
    raise notice '113: wage_settle_credit already exists; it will be replaced';
  end if;
end $$;

-- ===========================================================================
-- 1. THE ACTIVATION RECORD
--
-- ONE ROW, FOR EVER. The primary key and the check together make a second
-- activation impossible rather than merely unlikely -- 096's
-- discipline_activation is the house pattern and this is it again.
--
-- base_rate and formula_tag are RECORDED rather than assumed. The approved
-- grant is defined in terms of "the final approved formula", so if the price
-- curve is ever changed the record says what the grant was actually computed
-- with. Nothing reads base_rate at charge time -- wage_of carries the rate --
-- but a season from now the question "what was it then" has an answer.
-- ===========================================================================

create table if not exists public.wage_activation (
  one           boolean primary key default true check (one),
  activated_at  timestamptz not null,
  base_rate     integer     not null,
  formula_tag   text        not null,
  clubs_granted integer     not null,
  coins_granted bigint      not null,
  note          text
);

comment on table public.wage_activation is
  'The moment wages began to be charged (113). One row, written by '
  'activate_wages(), which also pays the launch grant. While this table is '
  'EMPTY no charge is made anywhere: that is the approved display-only '
  'season. Also the guard that makes a second activation impossible.';

-- ===========================================================================
-- 1b. THE SYSTEM RECORD, AND THE DIAGNOSTIC LOG
--
-- NEITHER OF THESE IS A FINANCIAL RECORD and neither carries a policy. They
-- are the two operational facts 113 cannot work without, and they are called
-- out separately so nobody mistakes them for the six approved records.
--
-- wage_system.installed_at IS THE ONLY HONEST WAY TO TELL TWO SILENCES
-- APART. A finished league match with no statement means one of two
-- completely different things:
--
--   * it kicked off BEFORE 113 existed, so the kickoff trigger was not there
--     to write one. Expected, permanent, and nothing is owed.
--   * it kicked off AFTER, and the statement is MISSING. That is a fault,
--     and the approved requirement is explicit that the no-statement
--     fallback must not conceal it.
--
-- Without a recorded install moment both look identical at settlement and
-- the second hides inside the first. With one, settlement repairs what it
-- can and writes down what it cannot.
--
-- withdrawn_at IS SET BY 113_WITHDRAW.sql. The withdrawal keeps every
-- financial record and removes everything that charges or restricts, so a
-- reader a season later needs to know that the rows stop where they stop
-- because wages were withdrawn, not because nothing happened.
-- ===========================================================================

create table if not exists public.wage_system (
  one          boolean primary key default true check (one),
  installed_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  note         text
);

comment on table public.wage_system is
  'When 113 was installed, and whether it has since been withdrawn. Not a '
  'financial record: settlement reads installed_at to tell a match that '
  'predates the kickoff trigger from a statement that is genuinely missing.';

insert into public.wage_system (one, note)
values (true, '113 players are paid wages')
on conflict (one) do nothing;

create table if not exists public.wage_anomaly (
  id         uuid primary key default gen_random_uuid(),
  at         timestamptz not null default now(),
  match_id   uuid,
  club_id    uuid,
  club_name  text,
  kind       text not null,
  detail     text not null
);

comment on table public.wage_anomaly is
  'Things that should not have happened, written down rather than passed '
  'over (113). A missing post-install statement, or a club that changed '
  'hands between kickoff and the whistle. An empty table is the expected '
  'state. ONE THING READS IT: settlement treats a statement_missing row as '
  'the record that it has already paid that match''s income, because there '
  'is no statement to carry settled_at and the alternative was to invent '
  'one. Nothing else depends on it.';

create index if not exists wage_anomaly_at_idx
  on public.wage_anomaly (at desc);

-- ===========================================================================
-- 2. THE STATEMENT
--
-- ONE ROW PER MATCH PER CLUB, and `unique (match_id, club_id)` is the whole
-- of the approved rule that each qualifying match creates its wage obligation
-- exactly once. Not a check in code: a key.
--
-- NO FOREIGN KEY TO matches, clubs OR managers. Every one of those is deleted
-- by a path that already exists --
--
--   * apply_rollover runs `delete from matches where season_id = v_old`
--     (004:145, and again in 073's resumable version). A cascade here would
--     erase the financial history AND, because arrears are derived from these
--     rows, the debt with it.
--   * deleting a login cascades `managers` from auth.users (020) and 021's
--     trigger frees the club. A plain reference would BLOCK that delete; a
--     cascade would erase the record of who owed what; `on delete set null`
--     would quietly decide the manager-departure policy, which is approved
--     and belongs in wage_write_off_regime() where it can be seen.
--
-- So the ids are kept beside COPIED NAMES, which is 048's method for exactly
-- this problem: "the names are copied in at the moment of archiving and the
-- ids are kept alongside them, nullable, for the clubs that do survive". A
-- statement from three seasons ago still reads in full with its fixture gone.
--
-- TWO WRITES, KICKOFF THEN SETTLEMENT. The amount is fixed at kickoff because
-- a player can be sold, a loan can start or end and the manager can change
-- before the match settles, and the approved pop-up may not reconstruct
-- anything from the current squad. The balances can only be read at
-- settlement. `settled_at is null` is the exactly-once guard for the money,
-- independent of the `stats_applied` claim finish_matches already uses.
-- ===========================================================================

create table if not exists public.match_finances (
  -- its own identity, so the ledger can point at it without depending on the
  -- fixture surviving
  id               uuid primary key default gen_random_uuid(),

  match_id         uuid not null,
  club_id          uuid not null,
  club_name        text not null,
  opponent_club_id uuid,
  opponent_name    text not null,
  -- NOT NULL, and it is the approved explicit condition: a friendly can never
  -- have a statement. playMatch writes stats_applied false at kickoff for
  -- friendlies too (lib/playMatch.ts:525), so the settlement CTE does claim
  -- them; today only an inner join keeps coins away. That is incidental and
  -- is not relied on anywhere in 113.
  league_id        uuid not null,
  league_name      text not null,
  season_id        uuid,
  season_number    integer,
  round            integer,
  home             boolean not null,
  kicked_off_at    timestamptz not null,

  -- fixed at kickoff, never re-read
  fixed_at         timestamptz not null default now(),
  /**
   * PREVIEW OR CHARGE, AND IT IS DECIDED BY THE KICKOFF.
   *
   * This one word is the whole of the activation boundary and the whole of
   * the display-only season. A preview statement records the bill, is shown
   * everywhere a real one is, and takes nothing: no coins, no debt, no
   * ledger row, no hardship episode. A charge statement is the obligation.
   *
   * It is written when the match kicks off and never re-read, so a match
   * that started before wages were switched on settles as a preview however
   * long it takes to finish, and a match that started after settles as a
   * charge however late the settlement runs. Neither depends on when the
   * cron, a retry or a repair happened to fire.
   *
   * The default is 'preview' on purpose: the safe answer to "nobody said".
   */
  mode             text not null default 'preview'
                     check (mode in ('preview','charge')),
  payer_manager_id uuid,
  payer_name       text not null,
  squad_count      integer not null,
  wage_bill        integer not null,

  -- written once at settlement
  settled_at       timestamptz,
  result           text check (result in ('win','draw','loss','forfeit')),
  balance_before   integer,
  income           integer,
  wages_paid       integer,
  relief_applied   integer not null default 0,
  debt_repaid      integer not null default 0,
  unpaid_added     integer not null default 0,
  debt_after       integer,
  balance_after    integer,

  dismissed_at     timestamptz,

  unique (match_id, club_id)
);

comment on table public.match_finances is
  'One wage statement per club per league match (113). The settlement record, '
  'the only source the match-finance pop-up reads, and the obligation itself. '
  'Written at kickoff with the amount, once at settlement with the money, and '
  'then immutable except dismissed_at. It has no foreign keys because the '
  'rollover deletes matches and deleting a login cascades managers; names are '
  'copied in so a statement still reads when its fixture is gone.';

create index if not exists match_finances_club_idx
  on public.match_finances (club_id, kicked_off_at desc);
-- the pop-up's query: settled, not yet dismissed, oldest first
create index if not exists match_finances_pending_idx
  on public.match_finances (club_id, kicked_off_at)
  where dismissed_at is null and settled_at is not null;
-- arrears: only statements with something unpaid are ever walked
create index if not exists match_finances_unpaid_idx
  on public.match_finances (club_id, kicked_off_at)
  where unpaid_added > 0;

-- ===========================================================================
-- 3. THE CLAIM
--
-- ONE ROW PER INCOME EVENT, and the primary key is the whole of it.
--
-- WHY A CLAIM AND NOT JUST A UNIQUE KEY ON THE ALLOCATIONS. A key on
-- (source, statement) stops the same pair repeating. It does NOT stop the
-- same credit being allocated to a DIFFERENT statement on a retry: a sale
-- clears statements 3 and 4, statement 5 later goes unpaid, the sale is
-- replayed, and a row for statement 5 is permitted. And a credit that arrives
-- when no debt exists writes no allocation at all, so nothing records that it
-- was ever processed.
--
-- So the credit itself is claimed. to_debt and to_purse are stored because
-- they are the only record of how a credit was split, and the check keeps
-- them honest.
-- ===========================================================================

create table if not exists public.wage_credits (
  source_kind  text not null check (source_kind in
                 ('match_income','player_sale','loan_fee','season_prize',
                  'swap_cash','regime_change','admin')),
  source_id    uuid not null,
  primary key (source_kind, source_id),

  club_id      uuid not null,
  club_name    text not null,
  gross        integer not null check (gross >= 0),
  to_debt      integer not null default 0 check (to_debt >= 0),
  to_purse     integer not null check (to_purse >= 0),
  actor_manager_id uuid,
  source_note  text not null,
  claimed_at   timestamptz not null default now(),

  check (to_debt + to_purse = gross)
);

comment on table public.wage_credits is
  'One row per income event that has been through the wage step (113). The '
  'primary key is the claim: a retried sale, a replayed prize or a second '
  'settlement pass finds the row and does nothing at all -- no gross, no '
  'allocation, no net. A credit that met no debt still gets a row, with '
  'to_debt 0, which is what records it as processed. A regime_change row has '
  'gross 0 and exists only to make the write-off idempotent.';

-- ===========================================================================
-- 4. THE LEDGER
--
-- Charges live on statements; reductions live here. The two directions are in
-- different tables, which is why a credit cannot re-charge a match.
--
-- A WRITE-OFF IS A ROW, NEVER A DELETION. The approved manager-departure rule
-- writes one of these per outstanding statement, so the debt visibly went and
-- the reason is in the row. Nothing about forgiveness is decided by a cascade.
-- ===========================================================================

create table if not exists public.wage_ledger (
  id           uuid primary key default gen_random_uuid(),
  club_id      uuid not null,
  club_name    text not null,
  statement_id uuid not null references public.match_finances(id),
  amount       integer not null check (amount > 0),
  kind         text not null check (kind in ('repaid','written_off')),
  source_kind  text not null,
  source_id    uuid not null,
  source_note  text not null,
  actor_manager_id uuid,
  created_at   timestamptz not null default now(),

  -- an allocation cannot exist without a claim
  foreign key (source_kind, source_id)
    references public.wage_credits (source_kind, source_id),
  -- and the backstop: one credit reduces one statement once
  unique (source_kind, source_id, statement_id)
);

comment on table public.wage_ledger is
  'Every movement of wage debt (113): a repayment from a credit, or an '
  'explicit write-off. It never changes a statement, so a later repayment '
  'cannot rewrite what a pop-up already reported.';

create index if not exists wage_ledger_club_idx
  on public.wage_ledger (club_id, created_at desc);
create index if not exists wage_ledger_statement_idx
  on public.wage_ledger (statement_id);

-- ===========================================================================
-- 5. THE LAUNCH GRANT RECORD
--
-- club_id AS THE PRIMARY KEY is the approved "once per eligible human club,
-- and a manager change must not create another" -- the key is the club, not
-- the person, so a takeover collides.
--
-- The inputs are stored because the approved inbox message must state the
-- calculation. Quoting the row means the message and the credit cannot drift.
-- ===========================================================================

create table if not exists public.wage_grants (
  club_id        uuid primary key,
  club_name      text not null,
  manager_id     uuid,
  manager_name   text not null,
  amount         integer not null,
  squad_count    integer not null,
  bill_per_match integer not null,
  six_matches    integer not null,
  floor_amount   integer not null,
  bound_by       text not null check (bound_by in ('floor','six_matches')),
  credited_at    timestamptz not null default now(),
  notice_id      uuid
);

comment on table public.wage_grants is
  'The one-off wage introduction grant, one row per club (113). Coins live on '
  'the manager, so manager_id records who actually received it -- a club freed '
  'later keeps this row and none of the money, which is 021''s decision and '
  'not a fault.';

-- ===========================================================================
-- 6. HARDSHIP EPISODES
--
-- The approved scheme records episodes and relief and invents no exclusions
-- from them: re-entry is unrestricted and the seasonal total is a reporting
-- figure, not a cap. The partial unique index is the only rule here -- a club
-- has at most one OPEN episode.
-- ===========================================================================

create table if not exists public.wage_protection (
  id            uuid primary key default gen_random_uuid(),
  club_id       uuid not null,
  club_name     text not null,
  manager_id    uuid,
  entered_at    timestamptz not null default now(),
  entered_on    uuid,            -- the statement whose settlement opened it
  left_at       timestamptz,
  left_on       uuid,
  relief_total  integer not null default 0,
  season_number integer
);

comment on table public.wage_protection is
  'Hardship protection episodes (113). One open episode per club, enforced by '
  'the partial unique index. relief_total is a reporting figure: the approved '
  'scheme has no relief cap and unrestricted re-entry.';

create unique index if not exists wage_protection_one_open
  on public.wage_protection (club_id) where left_at is null;
create index if not exists wage_protection_club_idx
  on public.wage_protection (club_id, entered_at desc);

-- ===========================================================================
-- 7. THE HOUSE LOCKDOWN
--
-- On, with no policies, reachable only by the server -- the same shape as
-- 057's notifications and 112's own objects. Nothing here is ever read by a
-- browser: every screen goes through a route running as service_role.
--
-- ALL EIGHT TABLES, the two operational ones included. wage_system and
-- wage_anomaly were added to this migration after this section was written
-- and were left out of it; the bench caught them open to anon with fourteen
-- grants apiece, which is what the default on a new public table is.
-- ===========================================================================

alter table public.wage_activation  enable row level security;
alter table public.match_finances   enable row level security;
alter table public.wage_credits     enable row level security;
alter table public.wage_ledger      enable row level security;
alter table public.wage_grants      enable row level security;
alter table public.wage_protection  enable row level security;
alter table public.wage_system       enable row level security;
alter table public.wage_anomaly      enable row level security;

revoke all on table public.wage_activation  from public, anon, authenticated;
revoke all on table public.match_finances   from public, anon, authenticated;
revoke all on table public.wage_credits     from public, anon, authenticated;
revoke all on table public.wage_ledger      from public, anon, authenticated;
revoke all on table public.wage_grants      from public, anon, authenticated;
revoke all on table public.wage_protection  from public, anon, authenticated;
revoke all on table public.wage_system       from public, anon, authenticated;
revoke all on table public.wage_anomaly      from public, anon, authenticated;

grant select, insert, update, delete on table public.wage_activation  to service_role;
grant select, insert, update, delete on table public.match_finances   to service_role;
grant select, insert, update, delete on table public.wage_credits     to service_role;
grant select, insert, update, delete on table public.wage_ledger      to service_role;
grant select, insert, update, delete on table public.wage_grants      to service_role;
grant select, insert, update, delete on table public.wage_protection  to service_role;
grant select, insert, update, delete on table public.wage_system       to service_role;
grant select, insert, update, delete on table public.wage_anomaly      to service_role;

-- ===========================================================================
-- 8. A SETTLED STATEMENT IS IMMUTABLE
--
-- The approved rule is that a later repayment must not rewrite what a
-- statement's pop-up already reported. A rule nobody can break is better than
-- a rule everybody remembers, so it is a trigger and not a convention.
--
-- dismissed_at is the one column that may move after settlement, because
-- dismissing is the only thing a manager does to a statement.
-- ===========================================================================

create or replace function public.match_finances_immutable()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if old.settled_at is null then
    return new;                       -- still open: the settlement write
  end if;

  if new.mode          is distinct from old.mode
     or new.wage_bill     is distinct from old.wage_bill
     or new.squad_count    is distinct from old.squad_count
     or new.result         is distinct from old.result
     or new.balance_before is distinct from old.balance_before
     or new.income         is distinct from old.income
     or new.wages_paid     is distinct from old.wages_paid
     or new.relief_applied is distinct from old.relief_applied
     or new.debt_repaid    is distinct from old.debt_repaid
     or new.unpaid_added   is distinct from old.unpaid_added
     or new.debt_after     is distinct from old.debt_after
     or new.balance_after  is distinct from old.balance_after
     or new.settled_at     is distinct from old.settled_at
     or new.payer_manager_id is distinct from old.payer_manager_id
  then
    raise exception
      'match_finances % is settled: its figures are what the manager was '
      'shown and may not be changed. Only dismissed_at may move.', old.id;
  end if;

  return new;
end;
$function$;

drop trigger if exists match_finances_immutable on public.match_finances;
create trigger match_finances_immutable
  before update on public.match_finances
  for each row execute function public.match_finances_immutable();

-- ===========================================================================
-- 9. WHAT A PLAYER COSTS
--
-- wage = BASE x tier multiplier x his price / the tier's reference price,
-- rounded to 10.
--
-- BASE 22 IS THE APPROVED RATE. It is a constant here rather than a lookup
-- because a rate that can change without a migration is a rate nobody can
-- reconstruct afterwards; wage_activation.base_rate records what was in force
-- at activation.
--
-- THE TIER IS THE LEAGUE'S, NOT THE OWNER'S. Approved: a borrowed player is
-- priced at the borrower's tier. Because the bill is charged per match and
-- priced at the tier of the league the match is in, that falls out rather
-- than needing a branch -- and it is the same tier the income is multiplied
-- by, so a club's bill and its earnings are always quoted in the same money.
--
-- THE REFERENCE PRICE is the tier's average rating at age 26, so a squad of
-- exactly average men costs BASE x multiplier x squad size. Everything above
-- that is the curve, and the curve is convex: a squad spread across its band
-- costs more than a squad of average men, which is the intended shape.
--
-- AGE IS IN IT because it is in player_price, and the approved decision is
-- that a veteran's wage falls with his resale value: price and wage are one
-- number on screen and reading one tells you the other.
-- ===========================================================================

create or replace function public.wage_base()
returns integer language sql immutable set search_path to 'public'
as $function$ select 22 $function$;

create or replace function public.wage_tier_mult(p_tier text)
returns numeric language sql immutable set search_path to 'public'
as $function$
  select case p_tier
           when 'Silver'   then 2.5
           when 'Gold'     then 5.5
           when 'Platinum' then 11.25
           when 'Elite'    then 22.5
           else 1
         end::numeric
$function$;

/**
 * The tier's reference rating -- the middle of the band lib/playerGenerator.ts
 * draws from (Bronze 50-65, Silver 56-72, Gold 62-78, Platinum 68-84,
 * Elite 74-92).
 */
create or replace function public.wage_tier_avg(p_tier text)
returns integer language sql immutable set search_path to 'public'
as $function$
  select case p_tier
           when 'Silver'   then 63
           when 'Gold'     then 69
           when 'Platinum' then 75
           when 'Elite'    then 82
           else 57
         end::integer
$function$;

create or replace function public.wage_of(p_rating integer, p_age integer,
                                          p_tier text)
returns integer language sql immutable set search_path to 'public'
as $function$
  /**
   * ROUNDED TO THE NEAREST TEN, which is what was in front of Ola when he
   * approved BASE 22 and is therefore what this candidate implements.
   *
   * I CHANGED THIS TO THE WHOLE COIN AND THEN CHANGED IT BACK. The argument
   * for the coin was that rounding to ten disturbs the design's invariance:
   * unrounded, a reference-rated 26-year-old is paid exactly BASE * tier
   * multiplier and his tier's win pays 3,000 * the same multiplier, so one
   * win buys 3000 / (20 * 22) matchdays of a twenty-man bill at every tier,
   * and rounding 22 to 20 at Bronze moves that to 7.50 while Silver's 55
   * rounds up to 60 and moves it to 6.25.
   *
   * THAT MEASUREMENT WAS A SQUAD OF TWENTY IDENTICALLY-RATED PLAYERS, which
   * is the one arrangement where every wage rounds the same way and the
   * errors add instead of cancelling. Over 458 real players the two
   * roundings differ by -0.44% to +0.89% of a club's bill, by two coins a
   * player on average, never more than five, and not even consistently in
   * the same direction. 113_ROUNDING_IMPACT.sql is that query.
   *
   * So the change was small, unapproved and mine. Ola, 24 November:
   * "Keep the approved nearest-ten rounding. Close the alternative proposal
   * as deferred; no pricing change is required." DECIDED, and this rounds
   * to ten. The measurements are kept in WAGES-ROUNDING-FOR-APPROVAL.md and
   * the query that made them is 113_ROUNDING_IMPACT.sql, for whoever
   * reopens the question; the difference either way is one expression here.
   */
  select greatest(0, (round(
           public.wage_base()
           * public.wage_tier_mult(p_tier)
           * public.player_price(p_rating, p_age)::numeric
           / public.player_price(public.wage_tier_avg(p_tier), 26)::numeric
           / 10) * 10)::integer)
$function$;

-- ===========================================================================
-- 10. WHAT A SQUAD COSTS
--
-- THE PAID SQUAD IS WHO IS AT THE CLUB, ACADEMY ASIDE. Approved: the full
-- senior squad on the books -- every role, injured and suspended included,
-- academy players unpaid. `club_id` is where a man plays, so a borrowed
-- player is already counted at the borrower and not at his owner, and nobody
-- is counted twice.
--
-- THIS IS NOT ANY OF THE THREE SQUAD COUNTS 110 LEFT BEHIND, and the
-- difference matters enough to write down:
--
--   playable(c)    own men AT the club          -- the SALE floor (110-10)
--   squad_load(c)  men at the club, borrowed    -- the ACQUISITION ceiling,
--                  included, PLUS own men away     28 (110-11/12/13)
--   this           men at the club, borrowed    -- the PAYROLL
--                  included, academy excluded
-- ===========================================================================

create or replace function public.wage_bill_of(p_club uuid, p_tier text)
returns integer language sql stable set search_path to 'public'
as $function$
  select coalesce(sum(public.wage_of(p.overall_rating, p.age, p_tier)), 0)::integer
    from players p
   where p.club_id = p_club
     and p.academy_club_id is null
$function$;

create or replace function public.wage_squad_count(p_club uuid)
returns integer language sql stable set search_path to 'public'
as $function$
  select count(*)::integer from players
   where club_id = p_club and academy_club_id is null
$function$;

/**
 * The tier a club's wages are quoted in when no particular match is in view:
 * the league it is actually in, falling back to clubs.league_tier for a club
 * between seasons.
 */
create or replace function public.wage_club_tier(p_club uuid)
returns text language sql stable set search_path to 'public'
as $function$
  select coalesce(
    (select lg.tier from league_clubs lc
       join leagues lg on lg.id = lc.league_id
       join seasons s on s.id = lg.season_id
      where lc.club_id = p_club and s.is_active
      limit 1),
    (select league_tier from clubs where id = p_club),
    'Bronze')
$function$;

/**
 * WHAT IS STILL OUTSTANDING, ONE ROW PER STATEMENT, OLDEST FIRST.
 *
 * Three places needed this same query -- the debt total, the allocation of a
 * credit, and the departure write-off -- and three copies of it is three
 * chances for them to disagree about what "outstanding" means. One function.
 *
 * IT IS SCOPED TO A REGIME, and that is approved decision 3 made structural.
 * "The replacement manager does not inherit them" is not left to a trigger
 * having fired: a statement belongs to the manager who was at the club when
 * the match kicked off, and asking for the debt of a club asks about the
 * manager who is there NOW. A club whose manager has gone has no arrears
 * because there is nobody the arrears belong to -- which is also 021's
 * decision, that the coins live on the manager and leave with him.
 *
 * The write-off trigger passes the DEPARTING manager instead, so the audit
 * rows it writes are exactly that regime's statements and no others.
 */
create or replace function public.wage_outstanding(p_club uuid, p_manager uuid)
returns table (statement_id uuid, outstanding integer,
               kicked_off_at timestamptz, match_id uuid)
language sql stable set search_path to 'public'
as $function$
  select f.id, (f.unpaid_added - coalesce(l.moved, 0))::integer,
         f.kicked_off_at, f.match_id
    from match_finances f
    left join (select wl.statement_id, sum(wl.amount) as moved
                 from wage_ledger wl group by wl.statement_id) l
      on l.statement_id = f.id
   where f.club_id = p_club
     and f.payer_manager_id is not distinct from p_manager
     and f.unpaid_added > coalesce(l.moved, 0)
   order by f.kicked_off_at, f.match_id
$function$;

create or replace function public.wage_regime_of(p_club uuid)
returns uuid language sql stable set search_path to 'public'
as $function$ select claimed_by from clubs where id = p_club $function$;

-- ===========================================================================
-- 11. WHAT A CLUB OWES
--
-- DERIVED, NOT STORED. Charges are `unpaid_added` on statements; reductions
-- are rows in the ledger. Thirty-six clubs with at most thirty-eight
-- statements a season is nothing to sum, and a cached total is one more thing
-- that can disagree with the rows it came from.
-- ===========================================================================

create or replace function public.wage_debt_of(p_club uuid)
returns integer language sql stable set search_path to 'public'
as $function$
  select greatest(0, coalesce(sum(o.outstanding), 0))::integer
    from public.wage_outstanding(p_club, public.wage_regime_of(p_club)) o
$function$;

/**
 * THE THRESHOLD BILL -- the figure hardship entry and exit are measured
 * against. The LAST RECORDED bill, not the current squad's calculated one.
 *
 * Three reasons, and they are the approved ones: it is already written down
 * and immutable; it cannot be moved by the very act being authorised, where
 * selling or lending shrinks the calculated bill exactly as a manager uses
 * the relief; and a manager could otherwise lend men out to lower it
 * deliberately.
 *
 * SCOPED TO THE CURRENT REGIME, for the same reason the debt is: a new
 * manager is not measured against his predecessor's payroll.
 *
 * A PREVIEW STATEMENT COUNTS. During the display-only season the bill is
 * recorded and shown but nothing is charged, so there are no arrears and
 * neither entry nor exit can trigger; the figure is read for display, and
 * reading the preview's own bill is the right figure to display.
 *
 * A club with no settled statement cannot be in arrears, so the fallback to
 * the calculated bill is only ever used for display.
 */
create or replace function public.wage_threshold_bill(p_club uuid)
returns integer language sql stable set search_path to 'public'
as $function$
  select coalesce(
    (select f.wage_bill from match_finances f
      where f.club_id = p_club and f.settled_at is not null
        and f.payer_manager_id is not distinct from public.wage_regime_of(p_club)
      order by f.kicked_off_at desc, f.match_id desc limit 1),
    public.wage_bill_of(p_club, public.wage_club_tier(p_club)),
    0)
$function$;

-- ===========================================================================
-- 12. HARDSHIP: WHO IS PROTECTED, AND WHO MAY ENTER
--
-- THE FIVE APPROVED RULES, and the two that live here are entry and exit.
--
--   ENTRY   coins below the next bill, arrears already standing, and no
--           borrowed player at the club.
--   EXIT    arrears zero AND coins at or above three times the next bill.
--
-- BOTH ARE PURELY FINANCIAL, and that is the point of them. A cheaper
-- prospect, a legal sale or an early loan return may cut the bill and still
-- leave the club short of its next bill, so none of them denies or ends
-- protection. Remedies are shown to the manager by the app and never gate
-- anything.
--
-- THE ONE NON-FINANCIAL CONDITION is the borrowed player, and it is approved:
-- relief covers the club's own players' wages, never a loan the manager chose
-- to take on, and he can end it himself because the borrower may return a
-- player early. The screen says so in words and offers the action.
--
-- THE BUFFER IS THREE BILLS. An initial policy choice, to monitor: with no
-- buffer a club leaves protection the moment its arrears clear and is back
-- two defeats later, which is the flap the buffer exists to remove.
-- ===========================================================================

create or replace function public.wage_protected(p_club uuid)
returns boolean language sql stable set search_path to 'public'
as $function$
  select exists (select 1 from wage_protection
                  where club_id = p_club and left_at is null)
$function$;

create or replace function public.wage_has_borrowed(p_club uuid)
returns boolean language sql stable set search_path to 'public'
as $function$
  select exists (select 1 from players
                  where club_id = p_club and owner_club_id is not null)
$function$;

/**
 * Why a club is, or is not, eligible to enter protection -- in words, so the
 * screen and the server agree. Null means eligible.
 */
create or replace function public.wage_entry_block(p_club uuid, p_coins integer)
returns text language plpgsql stable set search_path to 'public'
as $function$
declare
  v_bill integer := public.wage_threshold_bill(p_club);
begin
  if public.wage_has_borrowed(p_club) then return 'BORROWED_PLAYER'; end if;
  if public.wage_debt_of(p_club) <= 0     then return 'NO_ARREARS';      end if;
  if p_coins >= v_bill                    then return 'CAN_PAY';         end if;
  return null;
end;
$function$;

-- ===========================================================================
-- 13. THE CLAIM, AND THE ONLY PLACE COINS MOVE FOR A CREDIT
--
-- Called from INSIDE the function that moves the coins, so the credit, every
-- allocation and the net purse change commit or roll back together. A plpgsql
-- function runs in its caller's transaction; that is the whole of the
-- atomicity and nothing further is needed for it.
--
-- THE CALLER'S OWN `coins = coins + x` LINE IS DELETED, never left beside
-- this one. A full credit from the old line plus a net credit from here is
-- the bug this design exists to avoid.
--
-- THE CLUB ROW IS THE LOCK, taken before the outstanding debt is read and
-- held to commit. Two different credits for the same club therefore
-- serialise, and the second recomputes the debt after the first one's rows
-- exist. The unique key cannot do this job: two credits have different
-- source_ids, so (source_kind, source_id, statement_id) differs for each and
-- both inserts are permitted.
--
-- LOCK ORDER: matches -> clubs -> managers. That is the house order already --
-- loan_lock takes matches then clubs (110:326, 110:332), and every spend
-- takes clubs before managers. Where a caller already holds the club row,
-- this is a free re-lock of a row the transaction has.
--
-- `on conflict do nothing` DROPS THE INSERT SILENTLY, which is exactly why
-- the branch below reads what `returning` gave back rather than assuming the
-- constraint did something.
-- ===========================================================================

create or replace function public.wage_settle_credit(
  p_kind    text,
  p_source  uuid,
  p_club    uuid,
  p_gross   integer,
  p_note    text,
  p_actor   uuid default null)
returns integer                     -- what went to debt; 0 if already claimed
language plpgsql
set search_path to 'public'
as $function$
declare
  v_club    clubs%rowtype;
  v_claim   wage_credits%rowtype;
  v_manager uuid;
  v_left    integer;
  v_take    integer;
  v_alloc   integer := 0;
  r         record;
begin
  if p_gross < 0 then raise exception 'WAGE_NEGATIVE_CREDIT: %', p_gross; end if;

  /**
   * NO ACTIVATION: MONEY BEHAVES EXACTLY AS IT DID BEFORE 113.
   *
   * The caller's own credit line has been spliced out, so this branch has to
   * put it back -- and it puts back the same single plain statement, not a
   * claim, not an allocation, not a lock beyond the row the caller already
   * holds. During the approved display-only season a sale, a loan fee and a
   * prize credit a purse by precisely the arithmetic they did last week,
   * and a retried one double-credits exactly as it would have then, because
   * there is nothing new in the way.
   *
   * Without this the display-only season would have paid sellers nothing.
   */
  if not exists (select 1 from wage_activation) then
    select claimed_by into v_manager from clubs where id = p_club;
    if v_manager is not null and p_gross <> 0 then
      update managers set coins = coalesce(coins, 0) + p_gross
       where id = v_manager;
    end if;
    return 0;
  end if;

  select * into v_club from clubs where id = p_club for update;
  if not found then raise exception 'WAGE_NO_CLUB: %', p_club; end if;
  v_manager := v_club.claimed_by;

  insert into wage_credits (source_kind, source_id, club_id, club_name,
                            gross, to_debt, to_purse, actor_manager_id,
                            source_note)
  values (p_kind, p_source, p_club, v_club.name,
          p_gross, 0, p_gross, coalesce(p_actor, v_manager), p_note)
  on conflict (source_kind, source_id) do nothing
  returning * into v_claim;

  if v_claim.source_id is null then
    -- ALREADY PROCESSED. Nothing happens again: no gross, no allocation, no
    -- net. This is the branch that makes a replayed sale, a resumed rollover
    -- and a second settlement pass harmless.
    return 0;
  end if;

  -- oldest first, under the lock, and this regime's statements only
  v_left := p_gross;
  for r in select * from public.wage_outstanding(p_club, v_manager)
  loop
    exit when v_left <= 0;
    v_take := least(v_left, r.outstanding);
    if v_take > 0 then
      insert into wage_ledger (club_id, club_name, statement_id, amount, kind,
                               source_kind, source_id, source_note,
                               actor_manager_id)
      values (p_club, v_club.name, r.statement_id, v_take, 'repaid',
              p_kind, p_source, p_note, coalesce(p_actor, v_manager));
      v_left  := v_left - v_take;
      v_alloc := v_alloc + v_take;
    end if;
  end loop;

  update wage_credits
     set to_debt = v_alloc, to_purse = p_gross - v_alloc
   where source_kind = p_kind and source_id = p_source;

  -- THE ONLY CREDIT. The caller no longer has one.
  if v_manager is not null and p_gross - v_alloc <> 0 then
    update managers set coins = coalesce(coins, 0) + (p_gross - v_alloc)
     where id = v_manager;
  end if;

  return v_alloc;
end;
$function$;

-- ===========================================================================
-- 14. THE MANAGER-DEPARTURE WRITE-OFF
--
-- APPROVED: on departure that regime's wage arrears are written off
-- explicitly, with an audit record, and the replacement manager does not
-- inherit them.
--
-- EXPLICITLY, AND NOT BY A CASCADE. One ledger row per outstanding statement,
-- kind 'written_off', source_kind 'regime_change', so the debt visibly went
-- and the row says why. The claim row keyed on the club makes a second pass
-- harmless.
--
-- AND IT CLOSES ANY OPEN HARDSHIP EPISODE, because with the arrears gone the
-- club is no longer eligible and the successor starts clean.
--
-- Called from 021's free_club_of_deleted_manager trigger, which already runs
-- after a manager row is deleted. 113 does not change that trigger's
-- behaviour toward the club -- stadium, naming and claimed_by are untouched.
-- ===========================================================================

create or replace function public.wage_write_off_regime(p_club uuid,
                                                        p_manager uuid)
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_name  text;
  v_total integer := 0;
  v_key   uuid;
  r       record;
begin
  if not exists (select 1 from wage_activation) then return 0; end if;

  select name into v_name from clubs where id = p_club;
  if v_name is null then v_name := '(deleted club)'; end if;

  -- one claim per club per departing manager, so a repeat does nothing
  v_key := md5(coalesce(p_club::text, '') || ':' ||
               coalesce(p_manager::text, 'none'))::uuid;

  insert into wage_credits (source_kind, source_id, club_id, club_name,
                            gross, to_debt, to_purse, actor_manager_id,
                            source_note)
  values ('regime_change', v_key, p_club, v_name, 0, 0, 0, p_manager,
          'Wage arrears written off when the club became unclaimed')
  on conflict (source_kind, source_id) do nothing;

  if not found then return 0; end if;

  -- THE DEPARTING MANAGER'S OWN STATEMENTS, not whatever the club happens to
  -- carry: if two regimes have left arrears behind, this writes off one of
  -- them and names it.
  for r in select * from public.wage_outstanding(p_club, p_manager)
  loop
    insert into wage_ledger (club_id, club_name, statement_id, amount, kind,
                             source_kind, source_id, source_note,
                             actor_manager_id)
    values (p_club, v_name, r.statement_id, r.outstanding, 'written_off',
            'regime_change', v_key,
            'Written off: the club became unclaimed', p_manager);
    v_total := v_total + r.outstanding;
  end loop;

  update wage_protection
     set left_at = now(),
         left_on = null
   where club_id = p_club and left_at is null;

  return v_total;
end;
$function$;

-- ===========================================================================
-- 15. THE SPENDING GATE
--
-- APPROVED, and it is two regimes with the stricter winning:
--
--   IN ARREARS, NOT PROTECTED -- payroll-increasing moves are blocked.
--     Wage-reducing and wage-neutral moves are permitted, subject to the
--     existing transfer rules. Capital spending is permitted, with no
--     reserve.
--   PROTECTED -- buying, borrowing, standalone promotion, non-reducing swaps
--     and capital spending are all blocked.
--
-- THE TEST IS THE BILL DELTA, NEVER THE PRICE. That is why a free signing is
-- blocked: no coins, but a wage every match. A coin-based test would let it
-- through, which is the case that proves what the rule is about.
--
-- AND A LOAN RETURN IS NEVER BLOCKED -- scheduled, or early at the borrower's
-- instance -- even when it raises the parent's payroll and even while he
-- owes. A return is not an acquisition, and blocking it would strand a player
-- at a club that no longer owns him. Nothing in 113 is read by loan_close or
-- by the season-end return, which is how that is guaranteed rather than
-- promised.
--
-- Returns null when the move may proceed, or the error code to raise.
-- ===========================================================================

create or replace function public.wage_spend_block(p_club uuid,
                                                   p_bill_delta integer,
                                                   p_capital boolean default false)
returns text
language plpgsql
stable
set search_path to 'public'
as $function$
begin
  if not exists (select 1 from wage_activation) then return null; end if;

  -- ---- PROTECTED: the approved rule, strictly. Capital blocked outright;
  -- a move must CUT the bill, not merely hold it. "Standalone promotion" is
  -- blocked by this and nothing else: promoting a prospect on its own is a
  -- delta above zero.
  if public.wage_protected(p_club) then
    if p_capital then return 'WAGE_PROTECTED_NO_CAPITAL'; end if;
    if coalesce(p_bill_delta, 0) >= 0 then return 'WAGE_PROTECTED_NO_PAYROLL'; end if;
    return null;
  end if;

  -- ---- NOT IN ARREARS: nothing is restricted. Approved and explicit --
  -- capital spending outside protection carries no reserve requirement.
  if public.wage_debt_of(p_club) <= 0 then return null; end if;

  /**
   * IN ARREARS, NOT PROTECTED: capital open, payroll closed. THE APPROVED
   * RULE, AND A PLAIN DELTA TEST.
   *
   * An earlier version measured against the greater of the last recorded
   * bill and the bill calculated now, which let a payroll climb back up
   * after a sale. That is more permissive than "block payroll-increasing
   * moves", it was mine rather than approved, and the reason I reached for
   * it -- that the approved atomic academy replacement had no call to make
   * it with -- is fixed where it belonged, in academy_replace.
   */
  if p_capital then return null; end if;
  if coalesce(p_bill_delta, 0) > 0 then return 'WAGE_ARREARS_NO_PAYROLL'; end if;
  return null;
end;
$function$;

/**
 * THE GATE AS ONE LINE, because every caller is a splice into somebody
 * else's function and a splice that adds a declaration is two splices.
 *
 * It raises the code wage_spend_block returns, which is what the API already
 * does with every other refusal from these functions -- SQUAD_FULL,
 * NOT_ENOUGH_COINS, WINDOW_CLOSED -- so the route needs no new shape.
 */
create or replace function public.wage_gate(p_club uuid,
                                            p_bill_delta integer,
                                            p_capital boolean default false)
returns void language plpgsql set search_path to 'public'
as $function$
declare v text := public.wage_spend_block(p_club, p_bill_delta, p_capital);
begin
  if v is not null then raise exception '%', v; end if;
end;
$function$;

/**
 * What one player would add to a club's bill, at that club's own tier. The
 * gates all ask the same question and this is it in one place -- including
 * the approved rule that a borrowed man is priced at the BORROWER's tier,
 * which falls out of passing the borrowing club.
 */
create or replace function public.wage_delta_of(p_club uuid, p_player uuid)
returns integer language sql stable set search_path to 'public'
as $function$
  select coalesce((select public.wage_of(p.overall_rating, p.age,
                                         public.wage_club_tier(p_club))
                     from players p where p.id = p_player), 0)
$function$;

-- ===========================================================================
-- 16. PERMISSIONS ON EVERYTHING 113 ADDS
--
-- The house lockdown for functions: nothing to public, anon or authenticated;
-- execute to service_role for the ones a route calls, and nothing for the
-- ones only a trigger uses.
--
-- NOT TOUCHED, AND REPORTED RATHER THAN CHANGED: player_price and sell_value
-- -- both overloads of each -- carry `=X/postgres`, which is EXECUTE granted
-- to PUBLIC, plus anon and authenticated. That is an EXISTING permission,
-- captured on 23 November and recorded in 113_BASELINE.md. They are immutable
-- arithmetic with no data access. 113 reads player_price and does not alter
-- its grants: another release's rule about PUBLIC grants is not applied to
-- unrelated functions here.
-- ===========================================================================

revoke all on function public.wage_base()                      from public, anon, authenticated;
revoke all on function public.wage_tier_mult(text)             from public, anon, authenticated;
revoke all on function public.wage_tier_avg(text)              from public, anon, authenticated;
revoke all on function public.wage_of(integer, integer, text)   from public, anon, authenticated;
revoke all on function public.wage_bill_of(uuid, text)          from public, anon, authenticated;
revoke all on function public.wage_squad_count(uuid)            from public, anon, authenticated;
revoke all on function public.wage_club_tier(uuid)              from public, anon, authenticated;
revoke all on function public.wage_debt_of(uuid)                from public, anon, authenticated;
revoke all on function public.wage_threshold_bill(uuid)         from public, anon, authenticated;
revoke all on function public.wage_protected(uuid)              from public, anon, authenticated;
revoke all on function public.wage_has_borrowed(uuid)           from public, anon, authenticated;
revoke all on function public.wage_entry_block(uuid, integer)   from public, anon, authenticated;
revoke all on function public.wage_settle_credit(text, uuid, uuid, integer, text, uuid)
  from public, anon, authenticated;
revoke all on function public.wage_write_off_regime(uuid, uuid) from public, anon, authenticated;
revoke all on function public.wage_spend_block(uuid, integer, boolean)
  from public, anon, authenticated;
revoke all on function public.match_finances_immutable()        from public, anon, authenticated;

grant execute on function public.wage_base()                    to service_role;
grant execute on function public.wage_tier_mult(text)           to service_role;
grant execute on function public.wage_tier_avg(text)            to service_role;
grant execute on function public.wage_of(integer, integer, text) to service_role;
grant execute on function public.wage_bill_of(uuid, text)        to service_role;
grant execute on function public.wage_squad_count(uuid)          to service_role;
grant execute on function public.wage_club_tier(uuid)            to service_role;
grant execute on function public.wage_debt_of(uuid)              to service_role;
grant execute on function public.wage_threshold_bill(uuid)       to service_role;
grant execute on function public.wage_protected(uuid)            to service_role;
grant execute on function public.wage_has_borrowed(uuid)         to service_role;
grant execute on function public.wage_entry_block(uuid, integer) to service_role;
grant execute on function public.wage_settle_credit(text, uuid, uuid, integer, text, uuid)
  to service_role;
grant execute on function public.wage_write_off_regime(uuid, uuid) to service_role;
grant execute on function public.wage_spend_block(uuid, integer, boolean)
  to service_role;

-- ===========================================================================
-- 17. THE RELIEVABLE PART OF A BILL
--
-- Hardship relief covers the club's OWN players' wages, never a borrowed
-- man's, so the statement records both totals at kickoff. Entry forbids a
-- borrowed player and borrowing is blocked while protected, so in practice
-- own_bill equals wage_bill on every protected statement -- but the column
-- means the relief arithmetic does not depend on that being true.
-- ===========================================================================

alter table public.match_finances
  add column if not exists own_bill integer not null default 0;

comment on column public.match_finances.own_bill is
  'The part of wage_bill that is the club''s own players (113). Hardship '
  'relief is capped against this, never against a borrowed man''s wages.';

create or replace function public.wage_own_bill_of(p_club uuid, p_tier text)
returns integer language sql stable set search_path to 'public'
as $function$
  select coalesce(sum(public.wage_of(p.overall_rating, p.age, p_tier)), 0)::integer
    from players p
   where p.club_id = p_club
     and p.academy_club_id is null
     and p.owner_club_id is null
$function$;

-- ===========================================================================
-- 18. FIXING THE AMOUNT
--
-- WRITTEN BY A TRIGGER, not by editing playMatch. 057 settled this argument
-- for the whole codebase: a trigger on the table catches every path into it
-- -- the route, a catch-up pass, a hand-written update in the SQL editor --
-- so no future caller can forget. And it means 113 changes no TypeScript on
-- the kickoff path at all.
--
-- `league_id is not null` IS THE APPROVED EXPLICIT CONDITION. A friendly
-- never gets a statement and therefore can never be charged, whatever
-- stats_applied happens to say.
--
-- IT RUNS FROM THE DAY 113 IS APPLIED, NOT FROM ACTIVATION, and that is the
-- display-only season. The approved rule is a full season in which every
-- bill is SHOWN and nothing is deducted, and a statement that does not exist
-- cannot be shown. So every qualifying match gets its statement from day
-- one; what changes at activation is the one word in `mode`.
--
--   mode = 'preview'  the bill is recorded, displayed and charged to nobody.
--                     Settlement writes the figures and the real closing
--                     balance, moves no coins and creates no debt.
--   mode = 'charge'   the obligation is real.
--
-- THE MODE IS DECIDED FROM THE KICKOFF TIME, not from the moment this
-- function happens to run, and that is the activation boundary made into
-- data. A match that kicked off before activation is a preview even if the
-- row is written late by a repair, even if it settles days afterwards. A
-- match that kicked off after activation is a charge. Nothing about this
-- depends on when the whistle, the cron or the repair ran.
--
-- THE MOMENT IS THE ACTUAL KICKOFF, NOT THE SCHEDULED ONE. match_date is
-- when the fixture was meant to start; matches.started_at is when it did,
-- written by playMatch in the same update that sets status to live
-- (lib/playMatch.ts:526), which is the update this trigger fires on. A
-- delayed kickoff that crosses activation must be classified by the whistle
-- it actually began with and not by a time in a fixture list, so everything
-- here reads coalesce(p_at, started_at, match_date) -- the mode, and
-- kicked_off_at itself, which is also what the arrears are ordered by.
--
-- p_at IS THE ONE EXCEPTION, AND resolve_forfeit IS WHY. A forfeited fixture
-- never kicked off, so there is no kickoff to decide its mode by: the
-- obligation is fixed at the moment somebody resolves it, which is the only
-- moment that fixture has, and the approved rule is that league forfeits are
-- charged. It passes now(). Every other caller leaves p_at null and is
-- decided by its own kickoff.
--
-- ON CONFLICT DO NOTHING makes a retried kickoff harmless, and means a
-- repair can never rewrite a mode that is already recorded.
-- ===========================================================================

create or replace function public.wage_fix_match(p_match uuid,
                                                p_at timestamptz default null)
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_m       matches%rowtype;
  v_tier    text;
  v_league  text;
  v_season  integer;
  v_from    timestamptz;
  v_at      timestamptz;
  v_mode    text;
  v_n       integer := 0;
  s         record;
begin
  select * into v_m from matches where id = p_match;
  if not found or v_m.league_id is null then return 0; end if;

  v_at := coalesce(p_at, v_m.started_at, v_m.match_date);
  select activated_at into v_from from wage_activation;
  v_mode := case when v_from is not null and v_at >= v_from
                 then 'charge' else 'preview' end;

  select lg.tier, lg.name into v_tier, v_league
    from leagues lg where lg.id = v_m.league_id;
  select s2.season_number into v_season
    from seasons s2 where s2.id = v_m.season_id;

  for s in
    select v_m.home_club_id as club_id, v_m.away_club_id as foe, true  as home
    union all
    select v_m.away_club_id,            v_m.home_club_id,       false
  loop
    insert into match_finances (
      match_id, club_id, club_name, opponent_club_id, opponent_name,
      league_id, league_name, season_id, season_number, round, home,
      kicked_off_at, mode, payer_manager_id, payer_name,
      squad_count, wage_bill, own_bill)
    select p_match, c.id, c.name, f.id, f.name,
           v_m.league_id, coalesce(v_league, '(league)'),
           v_m.season_id, v_season, v_m.round, s.home,
           v_at, v_mode, c.claimed_by,
           coalesce(mg.username, '(computer)'),
           public.wage_squad_count(c.id),
           public.wage_bill_of(c.id, v_tier),
           public.wage_own_bill_of(c.id, v_tier)
      from clubs c
      join clubs f on f.id = s.foe
      left join managers mg on mg.id = c.claimed_by
     where c.id = s.club_id
       and c.claimed_by is not null      -- a computer club has no purse and
                                         -- no wage bill, the same reason it
                                         -- earns no income
    on conflict (match_id, club_id) do nothing;

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

create or replace function public.matches_wage_fix()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  if new.status = 'live' and new.league_id is not null then
    perform public.wage_fix_match(new.id);
  end if;
  return new;
end;
$function$;

drop trigger if exists matches_wage_fix on public.matches;
create trigger matches_wage_fix
  after update of status on public.matches
  for each row
  when (new.status = 'live' and old.status is distinct from 'live')
  execute function public.matches_wage_fix();

-- ===========================================================================
-- 19. ENTERING AND LEAVING PROTECTION
--
-- Run once per settled statement, after the money. The approved conditions,
-- and nothing else:
--
--   ENTER  coins below the next bill, arrears standing, no borrowed player
--   LEAVE  arrears zero AND coins at or above three times the next bill
--
-- NOTHING ELSE ENDS IT. Not a remedy appearing, not a rollover, not a
-- seasonal total. Re-entry is unrestricted, so a club that falls back
-- qualifies again at the next settlement.
--
-- THE BUFFER IS THREE BILLS, an initial policy choice to monitor: with no
-- buffer a club leaves the moment its arrears clear and is back two defeats
-- later, which is the flap the buffer exists to remove.
-- ===========================================================================

create or replace function public.wage_buffer_bills()
returns integer language sql immutable set search_path to 'public'
as $function$ select 3 $function$;

create or replace function public.wage_protection_step(p_club uuid,
                                                       p_coins integer,
                                                       p_statement uuid,
                                                       p_relief integer)
returns text
language plpgsql
set search_path to 'public'
as $function$
declare
  v_open   wage_protection%rowtype;
  v_bill   integer := public.wage_threshold_bill(p_club);
  v_debt   integer := public.wage_debt_of(p_club);
  v_club   clubs%rowtype;
  v_season integer;
begin
  select * into v_open from wage_protection
   where club_id = p_club and left_at is null;

  if v_open.id is not null then
    update wage_protection
       set relief_total = relief_total + greatest(0, coalesce(p_relief, 0))
     where id = v_open.id;

    if v_debt = 0 and p_coins >= public.wage_buffer_bills() * v_bill then
      update wage_protection
         set left_at = now(), left_on = p_statement
       where id = v_open.id;
      return 'left';
    end if;
    return 'stays';
  end if;

  if public.wage_entry_block(p_club, p_coins) is not null then
    return 'not eligible';
  end if;

  select * into v_club from clubs where id = p_club;
  select s.season_number into v_season from seasons s
   where s.is_active order by s.start_date desc limit 1;

  insert into wage_protection (club_id, club_name, manager_id, entered_on,
                               season_number)
  values (p_club, v_club.name, v_club.claimed_by, p_statement, v_season)
  on conflict do nothing;

  return 'entered';
end;
$function$;

-- ===========================================================================
-- 20. SETTLING ONE MATCH
--
-- IT OWNS THE INCOME AS WELL AS THE WAGES, and the second review is why.
--
-- The first attempt left income in finish_matches' batched `coins` CTE: one
-- lump per club for the whole batch, paid before any statement was settled.
-- That is correct money and FALSE STATEMENTS. A club with 10,000 coins that
-- wins two matches worth 3,000 each has the lump credited first, so both
-- statements derive their opening balance from 16,000 and read
-- 13,000 -> 16,000. The true chain is 10,000 -> 13,000 -> 16,000, and a
-- manager reading the second statement would find a balance he never had.
--
-- So income is credited here, per side, immediately before that side's wages
-- are taken, and finish_matches walks the batch in kickoff order. Every
-- statement's opening balance is then the purse as it actually stood when
-- that match finished.
--
-- INCOME IS PAID TO EVERY SIDE WITH A MANAGER, whether or not a statement
-- exists and whatever state it is in. It is the first thing this function
-- does for a side and nothing below can skip it. A fault in the wage code
-- can fail to CHARGE; it cannot fail to pay a manager for winning a football
-- match.
--
-- THE STATEMENT'S PAYER IS WHO PAYS, not whoever happens to hold the club
-- now. A takeover between kickoff and settlement used to charge the
-- replacement for his predecessor's bill, because this read
-- clubs.claimed_by. The obligation belongs to the regime that incurred it;
-- where the regime has changed the statement is settled, the obligation is
-- recorded in full and WRITTEN OFF against the departed manager, which is
-- approved rule 3 applied at the one moment it can still be seen.
--
-- A MISSING STATEMENT IS NEVER RECONSTRUCTED. The first attempt called
-- wage_fix_match, which reads the CURRENT squad, current ownership and
-- current manager -- so a transfer, a loan return or a takeover between
-- kickoff and settlement would have produced a charge for a squad that never
-- played, and an anomaly row does not make an invented number true. There is
-- no complete kickoff snapshot to recover from, so there is no recovery: the
-- anomaly is recorded, the obligation is left unresolved, and the income is
-- paid in full.
--
-- THE FOUR CASES, and none of them is silent:
--
--   a statement, mode 'charge'   the full settlement: relief, payment, debt,
--                                repayment, protection step -- against the
--                                payer the statement names.
--   a statement, mode 'preview'  the figures and the REAL closing balance.
--                                No coins, no debt, no ledger row, no
--                                episode. This is the display-only season.
--   no statement, kicked off before wage_system.installed_at
--                                expected and permanent -- the kickoff
--                                trigger did not exist. Nothing is owed.
--   no statement, kicked off after
--                                a fault. The income is paid, the anomaly is
--                                written down with a warning, and nothing is
--                                charged to anybody.
--
-- THE EXACTLY-ONCE GUARD IS THE CLUB LOCK PLUS `settled_at is null`. The
-- club row is taken FOR UPDATE before the statement is read, so two
-- concurrent settlements of the same match serialise there and the second
-- reads a statement that is already settled. The income is claimed by the
-- same lock and the same `settled_at`: a side whose statement is already
-- settled is skipped before the credit.
-- ===========================================================================

create or replace function public.wage_settle_match(p_match uuid)
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_m        matches%rowtype;
  v_tier     text;
  v_mult     numeric;
  v_inst     timestamptz;
  v_n        integer := 0;
  st         match_finances%rowtype;
  v_club     clubs%rowtype;
  v_payer    uuid;
  v_gf       integer;
  v_ga       integer;
  v_result   text;
  v_income   integer;
  v_charge   integer;
  v_relief   integer;
  v_coins    integer;
  v_before   integer;
  v_paid     integer;
  v_unpaid   integer;
  v_rest     integer;
  v_repaid   integer;
  v_take     integer;
  v_after    integer;
  v_debt     integer;
  v_key      uuid;
  side       record;
  r          record;
begin
  select * into v_m from matches where id = p_match;
  if not found or v_m.league_id is null then return 0; end if;

  select lg.tier into v_tier from leagues lg where lg.id = v_m.league_id;
  v_mult := public.wage_tier_mult(v_tier);
  select installed_at into v_inst from wage_system;

  for side in
    select v_m.home_club_id as club_id, true  as home
    union all
    select v_m.away_club_id,            false
  loop
    select * into v_club from clubs where id = side.club_id for update;
    if not found then continue; end if;

    select * into st from match_finances
     where match_id = p_match and club_id = side.club_id;

    -- already settled: the income went with it the first time
    if st.id is not null and st.settled_at is not null then continue; end if;

    /**
     * AND THE SAME GUARD FOR A MATCH WITH NO STATEMENT.
     *
     * settled_at cannot claim a row that does not exist, so without this a
     * second pass over a match whose statement is missing would pay the
     * income a SECOND time. The anomaly row is that claim: it is written
     * once, below, and this reads it.
     *
     * It is the one thing that reads wage_anomaly, and it is why that table
     * is not purely diagnostic. The alternative was to invent a statement in
     * order to have something to mark, which is the fabrication this branch
     * exists to refuse.
     */
    if st.id is null and exists (
      select 1 from wage_anomaly
       where match_id = p_match and club_id = side.club_id
         and kind = 'statement_missing')
    then continue; end if;

    /**
     * THE RESULT AND THE INCOME, WITH finish_matches' OWN EXPRESSION.
     *
     * The awarded score where there is one (101's `coalesce(awarded_home,
     * home_score)`), and coins only where `forfeit is null` -- which is why a
     * forfeit reads income 0 here and why resolve_forfeit, which pays none,
     * needs no special case.
     */
    if side.home then
      v_gf := coalesce(v_m.awarded_home, v_m.home_score);
      v_ga := coalesce(v_m.awarded_away, v_m.away_score);
    else
      v_gf := coalesce(v_m.awarded_away, v_m.away_score);
      v_ga := coalesce(v_m.awarded_home, v_m.home_score);
    end if;

    if v_m.forfeit is not null then
      v_result := 'forfeit'; v_income := 0;
    elsif coalesce(v_gf, 0) > coalesce(v_ga, 0) then
      v_result := 'win';  v_income := round(3000 * v_mult)::integer;
    elsif coalesce(v_gf, 0) = coalesce(v_ga, 0) then
      v_result := 'draw'; v_income := round(1000 * v_mult)::integer;
    else
      v_result := 'loss'; v_income := 0;
    end if;

    -- ---- THE INCOME, FIRST, AND TO WHOEVER HOLDS THE CLUB NOW.
    -- A computer club has no purse, which is why it earns nothing: that is
    -- 101's rule, unchanged.
    if v_club.claimed_by is not null then
      select coalesce(coins, 0) into v_before from managers
       where id = v_club.claimed_by;
      if v_income <> 0 then
        update managers set coins = coalesce(coins, 0) + v_income
         where id = v_club.claimed_by;
      end if;
      v_coins := v_before + v_income;
    else
      v_before := null; v_coins := null;
    end if;

    -- ---- NO STATEMENT: which silence is this?
    if st.id is null then
      if v_club.claimed_by is null then continue; end if;   -- a computer club

      -- a fixture that kicked off before the trigger existed. Expected,
      -- permanent, nothing owed, nothing to say.
      if coalesce(v_m.started_at, v_m.match_date) < v_inst then
        v_n := v_n + 1; continue;
      end if;

      /**
       * ANYTHING LATER SHOULD HAVE ONE, AND THIS CANNOT PUT IT RIGHT.
       *
       * The bill was a fact about the squad at kickoff: who was on the books,
       * who was borrowed, who the manager was. None of that is recoverable
       * now -- a sale, a loan return or a takeover since would all produce a
       * different number, and a wrong charge with an anomaly beside it is
       * worse than no charge, because it takes real coins.
       *
       * So: the income is already paid, the fault is written down, and the
       * obligation is left unresolved for a person to decide about.
       */
      insert into wage_anomaly (match_id, club_id, club_name, kind, detail)
      values (p_match, side.club_id, v_club.name, 'statement_missing',
              'no wage statement for a league match that kicked off at '
              || coalesce(v_m.started_at, v_m.match_date)
              || '; 113 was installed at ' || v_inst
              || '. The income was paid in full and NOTHING was charged: the '
              || 'kickoff squad cannot be reconstructed, so no obligation was '
              || 'invented. This match is unresolved.');
      raise warning
        '113: no wage statement for match % club % (kicked off %, installed '
        '%) -- income paid, nothing charged, obligation unresolved',
        p_match, side.club_id, coalesce(v_m.started_at, v_m.match_date), v_inst;
      v_n := v_n + 1;
      continue;
    end if;

    v_payer := st.payer_manager_id;

    /**
     * THE PAYER HAS GONE, OR SOMEBODY ELSE HOLDS THE CLUB NOW.
     *
     * Either way the obligation belongs to a regime that is over, and
     * approved rule 3 is explicit: it is written off, with an audit record,
     * and the replacement does not inherit it. The statement is settled so it
     * stops dangling, the bill is recorded in full as what was owed, and a
     * written_off ledger row takes it straight back out again -- so the books
     * show what was incurred and what was forgiven rather than quietly
     * showing nothing.
     *
     * AND NONE OF THAT HAPPENS TO A PREVIEW. This branch used to run before
     * the preview branch and apply to both, so a club that changed hands
     * during the display-only season recorded a bill that was never owed and
     * then forgave it -- fictional debt and fictional forgiveness, in the one
     * season whose whole promise is that neither exists. A preview statement
     * is closed with zeros whoever holds the club: no unpaid_added, no claim,
     * no ledger row. The audit record is written either way, because a club
     * changing hands mid-match is worth knowing about whatever the mode, and
     * the income is paid to whoever holds the club now, as it always was.
     *
     * balance_before and balance_after stay null: there was no purse of the
     * payer's to read.
     */
    if v_payer is null or v_payer is distinct from v_club.claimed_by then
      update match_finances
         set settled_at = now(), result = v_result, income = 0,
             wages_paid = 0, relief_applied = 0, debt_repaid = 0,
             unpaid_added = case when st.mode = 'charge' then st.wage_bill
                                 else 0 end,
             debt_after = 0
       where id = st.id and settled_at is null;

      if st.mode = 'charge' and st.wage_bill > 0 then
        v_key := md5(st.id::text || ':regime')::uuid;
        insert into wage_credits (source_kind, source_id, club_id, club_name,
                                  gross, to_debt, to_purse, actor_manager_id,
                                  source_note)
        values ('regime_change', v_key, side.club_id, v_club.name, 0, 0, 0,
                v_payer, 'The manager who incurred this bill had gone by the '
                || 'final whistle')
        on conflict (source_kind, source_id) do nothing;

        insert into wage_ledger (club_id, club_name, statement_id, amount,
                                 kind, source_kind, source_id, source_note,
                                 actor_manager_id)
        values (side.club_id, v_club.name, st.id, st.wage_bill, 'written_off',
                'regime_change', v_key,
                'Written off: the club changed hands before the whistle',
                v_payer)
        on conflict (source_kind, source_id, statement_id) do nothing;
      end if;

      insert into wage_anomaly (match_id, club_id, club_name, kind, detail)
      values (p_match, side.club_id, v_club.name, 'regime_changed',
              'the statement names manager ' || coalesce(v_payer::text, 'nobody')
              || ' and the club is now held by '
              || coalesce(v_club.claimed_by::text, 'nobody')
              || '. ' || case when st.mode = 'charge'
                   then 'The bill of ' || st.wage_bill
                        || ' was recorded and written off; nobody was charged.'
                   else 'It was a preview, so the bill of ' || st.wage_bill
                        || ' was never owed: nothing was recorded as unpaid '
                        || 'and nothing was written off.' end
              || case when v_club.claimed_by is null then ''
                   else ' The match income went to the manager holding the '
                        || 'club now, as it always does.' end);
      v_n := v_n + 1;
      continue;
    end if;

    -- ---- PREVIEW: the whole point of the display-only season
    if st.mode = 'preview' then
      v_debt := public.wage_debt_of(side.club_id);
      update match_finances
         set settled_at     = now(),
             result         = v_result,
             balance_before = v_before,
             income         = v_income,
             wages_paid     = 0,
             relief_applied = 0,
             debt_repaid    = 0,
             unpaid_added   = 0,
             debt_after     = v_debt,
             balance_after  = v_coins     -- the ACTUAL closing balance
       where id = st.id and settled_at is null;
      v_n := v_n + 1;
      continue;
    end if;

    -- ---- CHARGE
    /**
     * RELIEF IS CAPPED AT THE MATCH'S INCOME, and only for the club's OWN
     * players (approved rule 2). A borrowed man's wage is never relieved:
     * the manager chose to take him on, and he can send him back.
     */
    if public.wage_protected(side.club_id) then
      v_charge := least(st.own_bill, v_income) + (st.wage_bill - st.own_bill);
    else
      v_charge := st.wage_bill;
    end if;
    v_relief := st.wage_bill - v_charge;

    v_paid   := greatest(0, least(v_coins, v_charge));
    v_unpaid := v_charge - v_paid;
    v_rest   := v_coins - v_paid;

    -- ---- what is left over goes at the arrears, oldest first
    v_repaid := 0;
    v_key    := st.id;
    if v_rest > 0 and public.wage_debt_of(side.club_id) > 0 then
      insert into wage_credits (source_kind, source_id, club_id, club_name,
                                gross, to_debt, to_purse, actor_manager_id,
                                source_note)
      values ('match_income', v_key, side.club_id, v_club.name,
              v_rest, 0, v_rest, v_payer,
              'After wages against ' || st.opponent_name)
      on conflict (source_kind, source_id) do nothing;

      for r in
        select * from public.wage_outstanding(side.club_id, v_payer)
         where statement_id <> st.id
      loop
        exit when v_rest - v_repaid <= 0;
        v_take := least(v_rest - v_repaid, r.outstanding);
        if v_take > 0 then
          insert into wage_ledger (club_id, club_name, statement_id, amount,
                                   kind, source_kind, source_id, source_note,
                                   actor_manager_id)
          values (side.club_id, v_club.name, r.statement_id, v_take, 'repaid',
                  'match_income', v_key, 'Repaid from match income', v_payer)
          on conflict (source_kind, source_id, statement_id) do nothing;
          v_repaid := v_repaid + v_take;
        end if;
      end loop;

      update wage_credits
         set to_debt = v_repaid, to_purse = v_rest - v_repaid
       where source_kind = 'match_income' and source_id = v_key;
    end if;

    v_after := v_rest - v_repaid;

    update managers set coins = v_after where id = v_payer;

    update match_finances
       set settled_at     = now(),
           result         = v_result,
           balance_before = v_before,
           income         = v_income,
           wages_paid     = v_paid,
           relief_applied = v_relief,
           debt_repaid    = v_repaid,
           unpaid_added   = v_unpaid,
           debt_after     = public.wage_debt_of(side.club_id) + v_unpaid,
           balance_after  = v_after
     where id = st.id and settled_at is null;

    if v_paid + v_relief + v_unpaid <> st.wage_bill then
      raise exception
        'WAGE_INVARIANT: statement % paid % + relief % + unpaid % <> bill %',
        st.id, v_paid, v_relief, v_unpaid, st.wage_bill;
    end if;
    if v_after <> v_before + v_income - v_paid - v_repaid then
      raise exception
        'WAGE_INVARIANT: statement % balance % <> % + % - % - %',
        st.id, v_after, v_before, v_income, v_paid, v_repaid;
    end if;

    perform public.wage_protection_step(side.club_id, v_after, st.id, v_relief);

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

-- ===========================================================================
-- 21. CHARGE SITE ONE: THE WHISTLE
--
-- THE STANDINGS ARE STILL BATCHED. The CTE chain below is production's own,
-- character for character, over the matches this call claimed.
--
-- THE INCOME IS NOT, AND THAT IS THE REVIEW'S THIRD FINDING. A batched lump
-- is correct money and false statements: a club that wins two matches in one
-- pass had both credits applied before either statement was settled, so both
-- read the same opening balance and the second showed a figure the manager
-- never had. Income now goes with the match it was earned in, inside
-- wage_settle_match, immediately before that match's wages -- so a batch of
-- two reads 10,000 -> 13,000 and then 13,000 -> 16,000, which is what
-- happened.
--
-- THE ARITHMETIC IS UNCHANGED AND LIVES IN ONE PLACE. 3,000 a win, 1,000 a
-- draw, times the league multiplier, awarded scores read with coalesce and
-- forfeits paying nothing -- the same expression, moved rather than
-- rewritten, and now written down once instead of twice.
--
-- THE SHAPE, AND WHY. Settlement has to take each club row FOR UPDATE -- it
-- reads the squad's bill and writes the purse -- and doing that AFTER a CTE
-- had written `managers` would leave this function holding a managers row and
-- wanting a clubs row while sell_player holds that clubs row and wants that
-- managers row. That is a deadlock, and the same class of fault 110-21 had to
-- repair in respond_offer. So:
--
--   1. claim the matches, exactly as before, in one atomic update
--   2. lock every club involved, in id order
--   3. the standings, the old CTE chain, from the claimed matches
--   4. settle each match in kickoff order -- income, then wages
--
-- The order is matches -> clubs -> league_clubs -> managers, which agrees
-- with loan_lock (matches -> clubs) and with every spend path (clubs ->
-- managers). Nothing is inverted anywhere.
--
-- Step 3 reads the claimed rows back from `matches` instead of taking them
-- from the claiming statement's RETURNING. Same rows, same columns, and we
-- hold the claim, so no other session can be settling them.
--
-- THE SETTLEMENT LOOP RUNS IN BOTH REGIMES. Before activation it writes the
-- preview figures and takes nothing; after activation it charges. There is no
-- branch on activation in this function at all: the only thing that behaves
-- differently is the one word recorded on each statement when its match
-- kicked off.
-- ===========================================================================

create or replace function public.finish_matches()
returns integer
language plpgsql
set search_path to 'public'
as $function$
declare
  v_ids uuid[];
  v_id  uuid;
  v_cnt integer;
begin
  -- 1. THE CLAIM, unchanged: one atomic update, the same five conditions.
  with done as (
    update matches
       set status = 'completed', stats_applied = true
     where status = 'live'
       and stats_applied = false
       and fatigue_applied = true
       and (full_time_at is null or full_time_at <= now())
    returning id, match_date
  )
  select array_agg(d.id order by d.match_date, d.id) into v_ids from done d;

  if v_ids is null then return 0; end if;

  -- 2. EVERY CLUB INVOLVED, IN ID ORDER, before a single coin moves.
  perform 1 from clubs
   where id in (select m.home_club_id from matches m where m.id = any(v_ids)
                union
                select m.away_club_id from matches m where m.id = any(v_ids))
   order by id
     for update;

  -- 3. THE STANDINGS -- production's chain, over the claimed rows.
  with done as (
    select * from matches where id = any(v_ids)
  ),
  sides as (
    -- THE TABLE READS THE AWARDED SCORE where there is one. coalesce, not a
    -- branch: awarded_home is null on every ordinary match, so this is the
    -- played score for all of them and the arithmetic below is untouched.
    select league_id, home_club_id as club_id,
           coalesce(awarded_home, home_score) as gf,
           coalesce(awarded_away, away_score) as ga,
           forfeit
      from done
    union all
    select league_id, away_club_id,
           coalesce(awarded_away, away_score),
           coalesce(awarded_home, home_score),
           forfeit
      from done
  ),
  totals as (
    select league_id, club_id,
           (count(*))::int as p,
           (count(*) filter (where forfeit is distinct from 'both' and gf > ga))::int as w,
           (count(*) filter (where forfeit is distinct from 'both' and gf = ga))::int as d,
           (count(*) filter (where forfeit is distinct from 'both' and gf < ga))::int as l,
           (count(*) filter (where forfeit = 'both'))::int as ff,
           (coalesce(sum(gf) filter (where forfeit is distinct from 'both'), 0))::int as gf_total,
           (coalesce(sum(ga) filter (where forfeit is distinct from 'both'), 0))::int as ga_total
      from sides
     group by league_id, club_id
  ),
  applied as (
    update league_clubs lc
       set played        = coalesce(lc.played, 0) + t.p,
           won           = coalesce(lc.won, 0) + t.w,
           drawn         = coalesce(lc.drawn, 0) + t.d,
           lost          = coalesce(lc.lost, 0) + t.l,
           forfeited     = coalesce(lc.forfeited, 0) + t.ff,
           goals_for     = coalesce(lc.goals_for, 0) + t.gf_total,
           goals_against = coalesce(lc.goals_against, 0) + t.ga_total,
           points        = coalesce(lc.points, 0) + 3 * t.w + t.d
      from totals t
     where lc.league_id = t.league_id
       and lc.club_id = t.club_id
    returning 1
  )
  -- the data-modifying CTE above runs to completion whether or not this
  -- reads its rows; the count is only here because a WITH needs a query to
  -- hang off, and plpgsql needs somewhere to put it.
  select count(*) into v_cnt from done;

  -- 4. ONE MATCH AT A TIME, in kickoff order: its income, then its wages.
  foreach v_id in array v_ids loop
    perform public.wage_settle_match(v_id);
  end loop;

  return coalesce(array_length(v_ids, 1), 0);
end;
$function$;

revoke all on function public.finish_matches() from public, anon, authenticated;
grant execute on function public.finish_matches() to service_role;

-- ===========================================================================
-- 22. CHARGE SITE TWO: A FIXTURE NOBODY PLAYED
--
-- APPROVED: league forfeits are charged. The men were on the books that day.
--
-- IT NEEDS ITS OWN SITE because resolve_forfeit (085) completes a match
-- straight from 'scheduled' or 'pending' and sets stats_applied true in the
-- same update, so finish_matches never sees the fixture and never will. One
-- condition could not have reached this.
--
-- THE BILL IS FIXED HERE, AT THE MOMENT IT IS RESOLVED, because there was no
-- kickoff to fix it at. That is the same principle -- the amount is settled
-- before anything else can move the squad -- applied to the only moment this
-- fixture has.
--
-- NO INCOME, because the forfeit path has never paid any and 101's rule is
-- that coins follow football. wage_settle_match reads matches.forfeit and
-- returns income 0 for exactly this reason.
--
-- SPLICED, not replaced: the body is 085's and 113 changes nothing in it.
-- ===========================================================================

-- ---------------------------------------------------------------- the helpers
--
-- 110 brought these, used them, and DROPPED THEM at the end (110:1367-1368),
-- so 113 brings its own and drops them the same way. They are not part of the
-- game's surface and must not outlive the migration that needs them.
--
-- one_def refuses to guess which function is meant. splice_once refuses to
-- change a body whose anchor is missing or doubled, and looks for its marker
-- AS A WHOLE COMMENT rather than as a substring -- 110 records what happened
-- when it did otherwise: a longer marker containing a shorter one made the
-- next splice believe it had already run, and the lock it should have
-- installed was simply absent.

create or replace function public.one_def(p_name text)
returns text language plpgsql as $function$
declare v text; n integer;
begin
  select count(*) into n from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  if n <> 1 then
    raise exception '113: expected exactly one public.%, found %', p_name, n;
  end if;
  select pg_get_functiondef(p.oid) into v from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public' and p.proname = p_name;
  return v;
end;
$function$;

create or replace function public.splice_once(
  p_name text, p_find text, p_replace text, p_marker text
)
returns text language plpgsql as $function$
declare v text; n integer; m text;
begin
  /**
   * CARRIAGE RETURNS ARE STRIPPED FIRST, and that is not cosmetic.
   *
   * A body installed through the SQL editor keeps the editor's CRLF line
   * endings, so a multi-line anchor written with bare newlines matches
   * nothing at all -- the first attempt at this splice reported "found 0"
   * against a body that plainly contained the text. 111's verification hit
   * the same thing from the other side and compares md5 over
   * replace(prosrc, chr(13), '') for the same reason.
   *
   * So the definition is normalised to LF before the anchor is looked for,
   * and the normalised text is what gets installed. The spliced bodies are
   * therefore LF-only afterwards, whatever they were before. 113_ROLLBACK
   * restores the captured production text verbatim, CRs and all, so nothing
   * about this is one-way.
   *
   * AND THE ANCHOR IS NORMALISED TOO, which the first version of this
   * function failed to do -- it stripped CRs from one side of the comparison
   * only. That is not a theoretical gap. The file on disk is LF, but the
   * SUBMITTED text is whatever the client sends, and the Supabase SQL editor
   * sends CRLF: a two-line anchor then arrives carrying a carriage return
   * while the body it is matched against has had its own stripped, and the
   * splice reports "found 0" against a body that plainly contains it.
   *
   *   25 November 2026, production: 113_DRY_RUN.sql aborted at this very
   *   splice -- 113-1, into resolve_forfeit -- while that body's md5 over
   *   LF-normalised text matched the capture exactly. Every bench run had
   *   passed, because every bench run submits the file's own LF bytes
   *   through node-postgres and never through the editor.
   *
   * Normalising both sides keeps the match EXACT in every other respect:
   * nothing is trimmed, folded, collapsed or made insensitive to case or
   * whitespace. A carriage return is the only character treated as
   * insignificant, on both sides equally, and a wrong anchor still refuses.
   */
  v := replace(public.one_def(p_name), chr(13), '');
  p_find    := replace(p_find,    chr(13), '');
  p_replace := replace(p_replace, chr(13), '');
  m := '/* ' || p_marker || ' */';
  if position(m in v) > 0 then return p_name || ': already'; end if;
  n := (length(v) - length(replace(v, p_find, ''))) / length(p_find);
  if n <> 1 then
    raise exception '113: expected "%" exactly once in %, found %',
      p_find, p_name, n;
  end if;
  execute replace(v, p_find, p_replace);
  return p_name || ': spliced';
end;
$function$;

do $do$
declare r text;
begin
  r := public.splice_once('resolve_forfeit',
    '  return jsonb_build_object(
    ''claimed'', true,',
    '  /* 113-1 */ perform public.wage_fix_match(p_match, now());
  perform public.wage_settle_match(p_match);

  return jsonb_build_object(
    ''claimed'', true,',
    '113-1');
  raise notice '%', r;
end $do$;

-- ===========================================================================
-- 24. THE OTHER FOUR CREDIT PATHS
--
-- Every one of these replaces a caller's own `coins = coins + x` with the
-- claim. The rule the design turns on is that the old line is DELETED, never
-- left beside the new one.
--
-- WHAT IDENTIFIES EACH CREDIT, which is what makes it once-only:
--
--   a sale        the market_log row it writes. The insert is moved ABOVE the
--                 credit so its id exists to be claimed with, and v_coins is
--                 re-read afterwards because the function returns it.
--   a loan fee    loans.id. The transfers row 111 writes at 111:298 records
--                 the move; the loan row is the thing that happened once.
--   a transfer    offers.id, which is p_offer. Only one of the two directions
--                 can run for a given offer, so one key covers both.
--   a prize       the season and the manager together. apply_ageing already
--                 cannot pay twice -- the `aged_at` claim at 031:110 raises
--                 ALREADY_AGED first -- so this is a second, independent
--                 guard, not the only one.
--
-- RESPOND_OFFER IS NOT TOUCHED. It moves no coins at all; complete_offer does
-- all of it. So 110-21 and 110-21a -- the composed lock repair that takes
-- loan_lock before the offer row -- are left exactly as they are, which was
-- the one thing that absolutely had to be true of this change.
-- ===========================================================================

do $do$
declare r text;
begin
  -- ---- A SALE. The declaration first: a body that mentions v_log before it
  -- is declared will not compile, so the order of these two is not a style
  -- choice.
  r := public.splice_once('sell_player',
    '  v_coins   integer;
begin',
    '  v_coins   integer;
  v_log     uuid;        /* 113-2a */
begin',
    '113-2a');
  raise notice '%', r;

  r := public.splice_once('sell_player',
    '  update managers set coins = coalesce(coins, 0) + v_value
   where id = p_manager
  returning coins into v_coins;

  update players
     set club_id = null, market_tier = v_club.league_tier, squad_role = ''Reserve'',
         plays = null, push = 0, training_focus = false
   where id = v_player.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name, v_player.overall_rating, ''sell'', v_value);',
    '  /* 113-2 */
  update players
     set club_id = null, market_tier = v_club.league_tier, squad_role = ''Reserve'',
         plays = null, push = 0, training_focus = false
   where id = v_player.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating, action, coins)
  values (p_manager, v_club.id, v_player.id, v_player.name, v_player.overall_rating, ''sell'', v_value)
  returning id into v_log;

  perform public.wage_settle_credit(''player_sale'', v_log, v_club.id, v_value,
                                    ''Sold '' || v_player.name, p_manager);

  select coalesce(coins, 0) into v_coins from managers where id = p_manager;',
    '113-2');
  raise notice '%', r;

  -- ---- A LOAN FEE, to the lending club.
  r := public.splice_once('loan_accept',
    '    if v_owner.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) + v_l.fee where id = v_owner.claimed_by;
    end if;',
    '    /* 113-3 */ if v_owner.claimed_by is not null then
      perform public.wage_settle_credit(''loan_fee'', p_loan, v_owner.id,
                                        v_l.fee, ''Loan fee for '' || v_p.name,
                                        v_owner.claimed_by);
    end if;',
    '113-3');
  raise notice '%', r;

  -- ---- A TRANSFER FEE. Both directions, and only one of them ever runs.
  r := public.splice_once('complete_offer',
    '    if v_seller.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) + v_fee where id = v_seller.claimed_by;
    end if;',
    '    /* 113-5 */ if v_seller.claimed_by is not null then
      perform public.wage_settle_credit(''swap_cash'', p_offer, v_seller.id,
                                        v_fee, ''Fee for '' || v_p.name,
                                        v_seller.claimed_by);
    end if;',
    '113-5');
  raise notice '%', r;

  r := public.splice_once('complete_offer',
    '    if v_buyer.claimed_by is not null then
      update managers set coins = coalesce(coins, 0) - v_fee where id = v_buyer.claimed_by;
    end if;',
    '    /* 113-6 */ if v_buyer.claimed_by is not null then
      perform public.wage_settle_credit(''swap_cash'', p_offer, v_buyer.id,
                                        -v_fee, ''Cash with '' || v_p.name,
                                        v_buyer.claimed_by);
    end if;',
    '113-6');
  raise notice '%', r;
end $do$;

do $do$
declare r text;
begin
  -- ---- SEASON PRIZES, applied to arrears first (approved decision 8).
  --
  -- AND THE AMBIGUOUS CASE IS REFUSED, which is the approved rule exactly:
  -- "Refuse ambiguous manager-to-club attribution rather than guessing." A
  -- prize is recorded against a MANAGER; arrears are recorded against a
  -- CLUB. Where the manager has exactly one managed club the attribution is
  -- certain. Where he has none or several, this RAISES and the rollover
  -- stops.
  --
  -- An earlier version paid the prize straight to the purse and wrote the
  -- fact down. That is a guess by another name -- it decides that the prize
  -- is not subject to the debt rule -- and it was not approved.
  --
  -- IT CANNOT BE A SURPRISE: 113_RELEASE_DAY and 113_VERIFY_APPLIED both
  -- list every manager who does not hold exactly one club, so the condition
  -- is visible days before a rollover, not at two in the morning.
  --
  -- BUT NONE OF THAT IS TRUE BEFORE ACTIVATION, AND IT MUST NOT BE.
  --
  -- The attribution test ran BEFORE wage_settle_credit was called, so its
  -- own display-only branch -- the one that puts the plain credit back and
  -- changes nothing -- could never be reached. The refusal fired whether or
  -- not wages were on, which means INSTALLING 113 would have changed how
  -- prizes are paid, in a release whose whole promise is that it changes
  -- nothing financial.
  --
  -- Ola's case, exactly: 073 freezes a rollover plan with the prizes in it,
  -- the recipient leaves before apply_ageing runs, and the plan is resumed.
  -- The captured production body does not care -- "update managers m ...
  -- where m.id = x.manager_id" matches no row, v_paid counts it as unpaid,
  -- and the rollover completes. The new path aborted the whole rollover.
  --
  -- SO THE SPLICE BRANCHES ON THE ACTIVATION ROW, once, before the loop:
  --
  --   NOT CHARGING: the captured statement, per recipient, arithmetic and
  --   all -- m.coins + amount, with no coalesce, because the capture has
  --   none. A manager who is not there is simply not paid, because the
  --   UPDATE matches nothing; v_paid counts the rows that did move, which is
  --   what "get diagnostics v_paid = row_count" counted. Attribution is not
  --   needed, so it is not demanded, and a retry double-pays exactly as the
  --   captured body would have -- the same decision wage_settle_credit's own
  --   display-only branch already records for sales and loan fees.
  --
  --   CHARGING: the approved rule, unchanged. One club or it refuses.
  r := public.splice_once('apply_ageing',
    '  v_roles   integer := 0;',
    '  v_roles   integer := 0;
  r_prize   record;        /* 113-11a */
  v_pclub   uuid;
  v_pn      integer;
  v_charge  boolean;',
    '113-11a');
  raise notice '%', r;

  r := public.splice_once('apply_ageing',
    '  update managers m set coins = m.coins + x.amount
    from (select manager_id, sum(amount)::integer as amount
            from jsonb_to_recordset(coalesce(p_plan->''prizes'', ''[]''::jsonb)) as z(manager_id uuid, amount integer)
           group by manager_id) x
   where m.id = x.manager_id;
  get diagnostics v_paid = row_count;',
    '  /* 113-11 */
  v_charge := exists (select 1 from public.wage_activation);
  for r_prize in
    select z.manager_id, sum(z.amount)::integer as amount
      from jsonb_to_recordset(coalesce(p_plan->''prizes'', ''[]''::jsonb))
             as z(manager_id uuid, amount integer)
     where z.manager_id is not null
     group by z.manager_id
  loop
    if not v_charge then
      update managers m set coins = m.coins + r_prize.amount
       where m.id = r_prize.manager_id;
      if found then v_paid := v_paid + 1; end if;
    else
      select count(*), (array_agg(c.id))[1] into v_pn, v_pclub
        from clubs c where c.claimed_by = r_prize.manager_id;

      if v_pn <> 1 then
        raise exception
          ''WAGE_PRIZE_AMBIGUOUS: manager % holds % managed clubs, so this ''
          ''prize cannot be attributed to one club and approved rule 8 ''
          ''refuses to guess. Resolve the attribution and run the rollover ''
          ''again.'',
          r_prize.manager_id, v_pn;
      end if;
      perform public.wage_settle_credit(''season_prize'',
        md5(v_season::text || '':'' || r_prize.manager_id::text)::uuid,
        v_pclub, r_prize.amount, ''Season prize money'', r_prize.manager_id);
      v_paid := v_paid + 1;
    end if;
  end loop;',
    '113-11');
  raise notice '%', r;
end $do$;

-- ===========================================================================
-- 25. THE SPENDING GATE AT THE SERVER-SIDE ENTRY POINTS
--
-- EVERY ONE OF THESE IS THE RPC ITSELF, not a disabled button. The app will
-- grey the buttons as well, because a manager should see why before he
-- clicks -- but the refusal lives here, where a hand-rolled fetch, a stale
-- tab and a replayed request all meet it.
--
-- THE GATE GOES WHERE THE SQUAD LIMIT ALREADY IS. 110 put squad_load checks
-- at exactly the four places a squad can grow (110-11, 110-12, 110-13, and
-- loan_accept's own), which means those four lines are already the complete
-- inventory of "this club is about to take on another player". Each gate sits
-- immediately after one of them, and the pairing is deliberate: whoever adds
-- a fifth acquisition path will put a squad_load check next to it and find
-- these three lines staring at him.
--
-- complete_offer IS GATED ON BOTH SIDES AND WITH THE REAL DELTA, so a swap
-- that cuts a club's bill passes and one that raises it does not. That is
-- where the approved "wage-reducing swap" actually lives: an offer with a
-- swap_player_id is a single atomic exchange.
-- ===========================================================================

do $do$
declare r text;
begin
  r := public.splice_once('buy_player',
    '  v_size := squad_load(v_club.id); /* 110-11 */
  if v_size >= 28 then raise exception ''SQUAD_FULL''; end if;',
    '  v_size := squad_load(v_club.id); /* 110-11 */
  if v_size >= 28 then raise exception ''SQUAD_FULL''; end if;
  /* 113-7 */ perform public.wage_gate(v_club.id,
                public.wage_delta_of(v_club.id, v_player.id));',
    '113-7');
  raise notice '%', r;

  r := public.splice_once('offer_for_star',
    '  v_size := squad_load(v_club.id); /* 110-12 */
  if v_size >= 28 then raise exception ''SQUAD_FULL''; end if;',
    '  v_size := squad_load(v_club.id); /* 110-12 */
  if v_size >= 28 then raise exception ''SQUAD_FULL''; end if;
  /* 113-8 */ perform public.wage_gate(v_club.id,
                public.wage_delta_of(v_club.id, v_player.id));',
    '113-8');
  raise notice '%', r;

  r := public.splice_once('promote_prospect',
    '  v_n := squad_load(v_club.id); /* 110-13 */
  if v_n >= 28 then raise exception ''SQUAD_FULL''; end if;',
    '  v_n := squad_load(v_club.id); /* 110-13 */
  if v_n >= 28 then raise exception ''SQUAD_FULL''; end if;
  /* 113-9 */ perform public.wage_gate(v_club.id,
                public.wage_delta_of(v_club.id, p_player));',
    '113-9');
  raise notice '%', r;

  r := public.splice_once('loan_accept',
    '  if squad_load(v_borrow.id) >= 28 then raise exception ''SQUAD_FULL''; end if;',
    '  if squad_load(v_borrow.id) >= 28 then raise exception ''SQUAD_FULL''; end if;
  /* 113-4 */ perform public.wage_gate(v_borrow.id,
                public.wage_delta_of(v_borrow.id, v_p.id));',
    '113-4');
  raise notice '%', r;

  r := public.splice_once('complete_offer',
    '  -- the balance, either way. It changes hands ONCE.',
    '  /* 113-10 */
  perform public.wage_gate(v_buyer.id,
    public.wage_delta_of(v_buyer.id, v_p.id)
    - case when v_o.swap_player_id is not null
           then public.wage_delta_of(v_buyer.id, v_o.swap_player_id)
           else 0 end);
  perform public.wage_gate(v_seller.id,
    case when v_o.swap_player_id is not null
         then public.wage_delta_of(v_seller.id, v_o.swap_player_id)
         else 0 end
    - public.wage_delta_of(v_seller.id, v_p.id));

  -- the balance, either way. It changes hands ONCE.',
    '113-10');
  raise notice '%', r;
end $do$;

-- ===========================================================================
-- 26. THE MANAGER-DEPARTURE WRITE-OFF, WIRED IN
--
-- 021's TRIGGER IS NOT TOUCHED. Its function was not in the production
-- capture, so 113 has no verbatim text to restore it from and will not
-- rewrite it blind. A second AFTER DELETE trigger of 113's own does the job,
-- and the withdrawal drops that trigger and leaves 021 exactly as it has
-- been since September.
--
-- IT DOES NOT DEPEND ON TRIGGER ORDER EITHER. 021's trigger fires first --
-- alphabetically, free_club_on_manager_delete comes before this one -- and
-- has already set claimed_by to null by the time this runs. So the clubs this
-- looks at are found through the STATEMENTS, by payer_manager_id, which is
-- the regime itself and the only reliable trace left.
--
-- DELETING A LOGIN IS THE ONLY DEPARTURE PATH IN THE APP. Nothing else sets
-- claimed_by to null outside the sim harnesses: 020's cascade from auth.users
-- is how a manager leaves, and this is on the other end of it.
--
-- AND THE WRITE-OFF IS NOT WHAT PROTECTS THE NEXT MANAGER. wage_debt_of is
-- scoped to the club's current manager, so a replacement inherits nothing
-- whether this trigger fired or not. These rows are the audit record the
-- approval asked for: what was forgiven, whose it was, and when.
-- ===========================================================================

create or replace function public.wage_writeoff_on_manager_delete()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare r record;
begin
  for r in
    select distinct club_id from match_finances
     where payer_manager_id = old.id and unpaid_added > 0
  loop
    perform public.wage_write_off_regime(r.club_id, old.id);
  end loop;
  return old;
end;
$function$;

drop trigger if exists wage_writeoff_on_manager_delete on public.managers;
create trigger wage_writeoff_on_manager_delete
  after delete on public.managers
  for each row execute function public.wage_writeoff_on_manager_delete();

-- ===========================================================================
-- 27. THE SWITCH
--
-- ONE TRANSACTION: the grant to every eligible club, one inbox message each,
-- and the activation row last. Either wages begin and every manager has his
-- grant, or nothing happened.
--
-- THE APPROVED GRANT is the greater of 100,000 and six matches' wages, ADDED
-- to the manager's coins rather than replacing them. Computer clubs get
-- nothing -- they have no purse and no bill. Once per CLUB, so a manager who
-- takes over later inherits no second grant, and a manager who joins later
-- gets the normal starting funds and no grant at all.
--
-- THE ACTIVATION ROW IS WRITTEN LAST, and that is what makes the grant free
-- of its own gate: wage_spend_block returns null while the table is empty, so
-- nothing inside this transaction can be refused by a rule it is switching on.
--
-- A MATCH ALREADY IN PLAY IS SAFE. Its statement was written when it kicked
-- off, which was before activated_at, so it is a preview and settles as one
-- however long it takes to finish. That is the approved boundary and it needs
-- no code here at all.
--
-- CALLING IT TWICE DOES NOTHING. The first thing it does is look for the row.
-- ===========================================================================

create or replace function public.activate_wages(p_note text default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_rate   integer := public.wage_base();
  v_floor  integer := 100000;
  v_at     timestamptz := now();
  v_clubs  integer := 0;
  v_coins  bigint  := 0;
  v_bill   integer;
  v_six    integer;
  v_amount integer;
  v_bound  text;
  v_notice uuid;
  r        record;
begin
  if exists (select 1 from wage_activation) then
    return (select jsonb_build_object(
              'already', true, 'activated_at', w.activated_at,
              'base_rate', w.base_rate, 'clubs', w.clubs_granted,
              'coins', w.coins_granted)
              from wage_activation w);
  end if;

  for r in
    select c.id, c.name, c.claimed_by, mg.username
      from clubs c
      join managers mg on mg.id = c.claimed_by
     where c.claimed_by is not null
     order by c.id
       for update of c
  loop
    v_bill := public.wage_bill_of(r.id, public.wage_club_tier(r.id));
    v_six  := v_bill * 6;
    if v_six >= v_floor then v_amount := v_six;  v_bound := 'six_matches';
                        else v_amount := v_floor; v_bound := 'floor'; end if;

    insert into wage_grants (club_id, club_name, manager_id, manager_name,
                             amount, squad_count, bill_per_match, six_matches,
                             floor_amount, bound_by)
    values (r.id, r.name, r.claimed_by, coalesce(r.username, '(manager)'),
            v_amount, public.wage_squad_count(r.id), v_bill, v_six,
            v_floor, v_bound)
    on conflict (club_id) do nothing;
    if not found then continue; end if;

    update managers set coins = coalesce(coins, 0) + v_amount
     where id = r.claimed_by;

    insert into notifications (club_id, kind, title, body, href, subject_id)
    values (r.id, 'wage_grant', 'Players'' wages begin',
            'From today every league match takes your squad''s wages out of '
            || 'your coins. Your bill is ' || to_char(v_bill, 'FM999G999G999')
            || ' a match for ' || public.wage_squad_count(r.id)
            || ' players, and we have added '
            || to_char(v_amount, 'FM999G999G999')
            || ' coins to get you started -- the greater of 100,000 and six '
            || 'matches'' wages.',
            '/guide#wages', r.id)
    on conflict do nothing
    returning id into v_notice;

    update wage_grants set notice_id = v_notice where club_id = r.id;

    v_clubs := v_clubs + 1;
    v_coins := v_coins + v_amount;
  end loop;

  /**
   * EVERY CLAIMED CLUB MUST HAVE A MANAGER, OR THIS DOES NOT RUN.
   *
   * The loop above joins managers, so a club whose claimed_by points at no
   * managers row would be skipped: no grant, no message, no trace. An
   * earlier version recorded that and carried on, which is diagnosis rather
   * than a clean grant run -- the one occasion in the game's life when every
   * managed club is paid at once is not the moment to quietly miss one.
   *
   * It should not be possible: managers cascades from auth.users (020) and
   * 021's trigger frees the club. But "should not be possible" is what 105
   * said about apply_rollover.
   *
   * SO IT REFUSES, AND NAMES THEM. It does not repair the ownership and it
   * does not pay a guessed recipient: both are decisions about somebody's
   * club, and neither belongs inside a function that is paying everybody.
   */
  if public.wage_integrity_blocker() is not null then
    raise exception 'WAGE_GRANT_INTEGRITY: %', public.wage_integrity_blocker();
  end if;

  insert into wage_activation (one, activated_at, base_rate, formula_tag,
                               clubs_granted, coins_granted, note)
  values (true, v_at, v_rate,
          'wage_of = round(BASE * tier_mult * player_price(r,a) / '
          || 'player_price(tier_avg,26) / 10) * 10, to the nearest ten; BASE '
          || v_rate, v_clubs, v_coins, p_note);

  return jsonb_build_object('activated_at', v_at, 'base_rate', v_rate,
                            'clubs', v_clubs, 'coins', v_coins);
end;
$function$;

revoke all on function public.activate_wages(text) from public, anon, authenticated;
grant execute on function public.activate_wages(text) to service_role;

revoke all on function public.wage_gate(uuid, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.wage_gate(uuid, integer, boolean) to service_role;
grant execute on function public.wage_delta_of(uuid, uuid) to service_role;
grant execute on function public.wage_outstanding(uuid, uuid) to service_role;
grant execute on function public.wage_regime_of(uuid) to service_role;
grant execute on function public.wage_fix_match(uuid, timestamptz) to service_role;
revoke all on function public.wage_fix_match(uuid, timestamptz)
  from public, anon, authenticated;

-- ===========================================================================
-- 28. THE HELPERS GO
--
-- 110 dropped its splice helpers at 110:1367-1368 and this drops the same two
-- for the same reason: they read and rewrite arbitrary function bodies, and
-- nothing with that reach should outlive the migration that needed it.
-- ===========================================================================

-- ===========================================================================
-- 30. THE ATOMIC ACADEMY REPLACEMENT
--
-- APPROVED, AND UNTIL NOW UNREACHABLE. "Permit legal sales, lending,
-- wage-reducing swaps, ATOMIC ACADEMY REPLACEMENTS and all required or
-- borrower-initiated loan returns" -- but there was no single call that did
-- one, so a manager had to sell and then promote, and the two-step route
-- fails at exactly the squad size the permission exists for:
--
--   A CLUB AT THE 18-PLAYER FLOOR CANNOT SELL AT ALL. sell_player refuses
--   when playable(club) <= 18 (032:160, counting own players only since
--   110-10). So the manager who most needs to swap an expensive man for a
--   cheap prospect -- the one whose squad is already at the floor -- is the
--   one who cannot take the first step. Documenting a relaxation of the
--   spending rule did not fix that and was not mine to decide.
--
-- ONE TRANSACTION, so the floor is measured on the NET result. One man out
-- and one man in leaves playable() and squad_load() exactly where they were,
-- which is why a club at 18 can do this and cannot do it in two steps.
--
-- THE CHECKS ARE THE ONES THE TWO STEPS WOULD HAVE MADE, applied to the
-- result rather than to the halfway point:
--
--   the floor      playable() must still be at least 18 afterwards
--   the ceiling    squad_load() must still be at most 28 afterwards
--   the keepers    at least two of the club's own keepers afterwards, which
--                  is sell_player's NEED_TWO_KEEPERS counted over the swap
--   the eleven     the outgoing man must not be in the Starting XI, which is
--                  sell_player's IN_XI; a side that goes out with ten is how
--                  Lusaka Warriors ended up unable to kick off (066)
--   not borrowed   a man on loan to this club is not this club's to sell,
--                  which is 110-9
--   the window     it contains a sale, and sales are window-gated. The same
--                  rule every other disposal plays by.
--
-- AND THE WAGE RULE IS THE APPROVED ONE, NOT A NEW ONE. The gate is called
-- with the real delta: while protected it must be NEGATIVE -- a net wage
-- reduction, which is precisely what this exists for -- and while in arrears
-- it must not be positive. A club in neither state may do as it likes.
-- ===========================================================================

create or replace function public.academy_replace(p_manager uuid,
                                                  p_out uuid,
                                                  p_in uuid)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_club    clubs%rowtype;
  v_out     players%rowtype;
  v_in      players%rowtype;
  v_tier    text;
  v_keepers integer;
  v_value   integer;
  v_log     uuid;
  v_season  uuid;
  v_delta   integer;
  v_coins   integer;
begin
  if not transfer_window_open() then raise exception 'WINDOW_CLOSED'; end if;

  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  select * into v_out from players where id = p_out for update;
  if not found or v_out.club_id is distinct from v_club.id then
    raise exception 'NOT_YOURS';
  end if;
  if v_out.academy_club_id is not null then raise exception 'NOT_YOURS'; end if;
  if v_out.owner_club_id is not null then raise exception 'ON_LOAN'; end if;
  if v_out.squad_role = 'Starting XI' then raise exception 'IN_XI'; end if;

  select * into v_in from players where id = p_in for update;
  if not found or v_in.academy_club_id is distinct from v_club.id then
    raise exception 'NOT_IN_YOUR_ACADEMY';
  end if;

  -- ---- the squad, as it will stand afterwards. One out, one in.
  if playable(v_club.id) < 18 then raise exception 'SQUAD_TOO_SMALL'; end if;
  if squad_load(v_club.id) > 28 then raise exception 'SQUAD_FULL'; end if;

  select count(*) into v_keepers from players
   where club_id = v_club.id and owner_club_id is null and position = 'GK';
  v_keepers := v_keepers
    - (case when v_out.position = 'GK' then 1 else 0 end)
    + (case when v_in.position  = 'GK' then 1 else 0 end);
  if v_keepers < 2 then raise exception 'NEED_TWO_KEEPERS'; end if;

  -- ---- the approved wage rule, through the one gate there is
  v_tier  := public.wage_club_tier(v_club.id);
  v_delta := public.wage_of(v_in.overall_rating, v_in.age, v_tier)
           - public.wage_of(v_out.overall_rating, v_out.age, v_tier);
  perform public.wage_gate(v_club.id, v_delta, false);

  -- ---- out, for what he is worth
  v_value := case when v_out.no_fee then 0
                  else sell_value(v_out.overall_rating, v_out.age) end;

  update players
     set club_id = null, market_tier = v_club.league_tier,
         squad_role = 'Reserve', plays = null, push = 0, training_focus = false
   where id = v_out.id;

  insert into market_log (manager_id, club_id, player_id, player_name, rating,
                          action, coins)
  values (p_manager, v_club.id, v_out.id, v_out.name, v_out.overall_rating,
          'sell', v_value)
  returning id into v_log;

  perform public.wage_settle_credit('player_sale', v_log, v_club.id, v_value,
                                    'Replaced ' || v_out.name || ' with '
                                      || v_in.name, p_manager);

  -- ---- and in, on promote_prospect's own terms
  select id into v_season from seasons where is_active
   order by start_date desc limit 1;

  update players
     set club_id                    = v_club.id,
         academy_club_id            = null,
         from_academy               = true,
         academy_promoted_season_id = v_season,
         squad_role                 = 'Reserve',
         no_fee                     = true,
         freshness                  = 100,
         injured_for                = 0,
         apps                       = 0
   where id = v_in.id;

  select coalesce(coins, 0) into v_coins from managers where id = p_manager;

  return jsonb_build_object(
    'ok', true, 'out', v_out.name, 'in', v_in.name, 'value', v_value,
    'coins', v_coins, 'bill_change', v_delta,
    'bill', public.wage_bill_of(v_club.id, v_tier));
end;
$function$;

revoke all on function public.academy_replace(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.academy_replace(uuid, uuid, uuid) to service_role;

-- ===========================================================================
-- 31. THE CAPITAL GATE, AT THE TWO PLACES CAPITAL IS ACTUALLY SPENT
--
-- The gate existed and nothing called it. upgrade_stadium (019) and
-- upgrade_training (033) are the only two paths in the game that spend coins
-- on something that is not a player, and approved rule 5 closes both of them
-- while a club is in hardship protection -- and leaves them OPEN while it is
-- merely in arrears, which is also approved and is why the gate takes a flag
-- rather than a guess.
--
-- SPLICED, NOT REPLACED, and deliberately so: neither body was in the
-- 23 November capture, so 113 has no verbatim production text for them and
-- will not rewrite blind what it cannot restore. One line goes in after the
-- NO_CLUB check; 113_WITHDRAW takes that same line back out again by exact
-- string, leaving whatever else is in those bodies untouched.
-- ===========================================================================

do $do$
declare r text;
begin
  r := public.splice_once('upgrade_stadium',
    '  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception ''NO_CLUB''; end if;',
    '  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception ''NO_CLUB''; end if;
  /* 113-12 */ perform public.wage_gate(v_club.id, 0, true);',
    '113-12');
  raise notice '%', r;

  r := public.splice_once('upgrade_training',
    '  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception ''NO_CLUB''; end if;',
    '  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception ''NO_CLUB''; end if;
  /* 113-13 */ perform public.wage_gate(v_club.id, 0, true);',
    '113-13');
  raise notice '%', r;
end $do$;

-- ===========================================================================
-- 33. ONE DEFINITION OF "READY", AND IT IS THE ONLY ONE
--
-- The read-only verdict and the file that switches wages on used to ask
-- different questions and present the answers as the same thing: one counted
-- preview rows and the other counted all settled statements, one refused an
-- unreadable season length and the other skipped its coverage test when the
-- count came back zero, one looked at relief, repayments, grants, ledger rows
-- and claims while the other looked at two columns. Two definitions of ready
-- is no definition at all.
--
-- SO THERE IS ONE FUNCTION AND EVERYTHING READS IT. wage_readiness() returns
-- a row per condition with a verdict on each; wage_activation_blocker()
-- reduces that to a single text, null when clear.
-- 113_DISPLAY_SEASON_CHECK.sql prints the rows, 113_ACTIVATE.sql raises on
-- the text. They cannot disagree because there is nothing for them to
-- disagree about.
--
-- WHAT A "FULL SEASON SHOWN" ACTUALLY PROVES, and what it does not:
--
--   PER CLUB, FROM THAT CLUB'S OWN FIXTURES. An earlier version took the
--   first managed club's fixture count and applied it to everybody. Bronze
--   League 2 was created mid-season with twelve fixtures in total, so that
--   was wrong on the day it was written.
--
--   EVERY MATCH A CLUB PLAYED HAS A STATEMENT. That is the real evidence
--   that bills were being recorded throughout, rather than for a while.
--
--   SOMEBODY HAS SEEN A WHOLE SEASON. At least one club must have played a
--   full season's worth of matches since the display began. A club that
--   joined later has not, and is reported as newly joined and EXCLUDED --
--   a manager signing up must not postpone everybody else indefinitely.
--
--   AND THE DATABASE CANNOT PROVE THE APP WAS DEPLOYED. A statement in a
--   table is not a bill in front of a manager. So the deploy is RECORDED,
--   by 113_UI_LIVE.sql, as wage_system.ui_live_at, and the season is
--   measured from that moment rather than from the migration. Until somebody
--   records it, readiness says so and refuses.
--
--   MID-SEASON INSTALL AND ROLLOVER need no special case: the window is
--   "since the display began" and the test is a full season's worth of
--   MATCHES, which may span a rollover. Statements survive the rollover --
--   they have no foreign keys -- and season_number on each one makes the
--   spanning visible.
-- ===========================================================================

alter table public.wage_system
  add column if not exists ui_live_at timestamptz;

comment on column public.wage_system.ui_live_at is
  'When the app that SHOWS the bills went live, recorded by 113_UI_LIVE.sql '
  '(113). The display-only season is measured from here, not from '
  'installed_at: a statement in a table is not a bill in front of a manager, '
  'and the database cannot tell the difference by itself.';

/**
 * WHEN THE ROLLOVER MAY FIRST RUN, in SQL, mirroring lib/rolloverGate.ts.
 *
 * NOT seasons.end_date, which is the trap that file exists to close:
 * production's season 13 ends 2026-11-15T23:59Z, which is 00:59 WAT on
 * MONDAY, while the gate it describes is Sunday 22:00 WAT -- three hours
 * earlier and a day away. So the end date is read in WAT and stepped back to
 * that week's Sunday, exactly as rolloverGateMs does.
 */
create or replace function public.wage_rollover_gate(p_end timestamptz)
returns timestamptz language sql immutable set search_path to 'public'
as $function$
  select case when p_end is null then null else
    (date_trunc('day', (p_end at time zone 'Africa/Lagos'))
       - (extract(dow from (p_end at time zone 'Africa/Lagos'))::int
          || ' days')::interval
       + interval '22 hours') at time zone 'Africa/Lagos'
  end
$function$;

/**
 * EVERY LEAGUE FIXTURE A CLUB HAS PLAYED SINCE A GIVEN MOMENT, one row per
 * club per fixture, FROM EVIDENCE THAT SURVIVES THE ROLLOVER.
 *
 * `matches` is not durable: apply_rollover runs `delete from matches where
 * season_id = v_old` (004:145), so a week after a rollover the fixtures a
 * club played have gone and only the statements remain. Comparing surviving
 * statements against a vanished expected set would have read as perfect
 * coverage the day after every rollover.
 *
 * 048 is what makes this answerable: archive_match copies each deleted match
 * into match_archive with the names beside the nullable ids. So the fixture
 * list is the live fixtures UNION the archived ones.
 *
 * DEDUPLICATED BY (match_id, club_id), EXPLICITLY. A plain `union` removes
 * duplicates across every column it selects, kickoff time included, and the
 * two copies of a match do not agree about it: the live row's time is
 * coalesce(started_at, match_date) while 048 copies match_date alone into
 * played_at. A fixture that kicked off late therefore appeared TWICE -- same
 * match, same club, two times -- so one fixture wanted two statements and
 * could never be covered. `distinct on (match_id, club_id)` with the live row
 * ordered first keeps one row per club per fixture, and keeps the better of
 * the two times.
 *
 * AND THE WINDOW IS APPLIED AFTER THE DEDUPLICATION, not inside each arm. A
 * delayed kickoff can put the live row inside the window and the archived
 * copy outside it; filtering first would have let that decide which copy
 * survived.
 *
 * THE TIME IS THE KICKOFF THAT HAPPENED, not the one in the fixture list:
 * coalesce(started_at, match_date), which is exactly what wage_fix_match
 * writes into kicked_off_at. The archive has no started_at -- 048 copies
 * match_date into played_at -- so an archived fixture whose kickoff was
 * delayed across the boundary of the window could fall on the wrong side of
 * it by the length of the delay. Matching is by match id, so that affects
 * only which fixtures are in scope, never which statement answers for which.
 */
create or replace function public.wage_fixtures_since(p_from timestamptz)
returns table (match_id uuid, club_id uuid, kicked_off_at timestamptz)
language sql stable set search_path to 'public'
as $function$
  with seen as (
    select m.id as m_id, c.id as c_id,
           coalesce(m.started_at, m.match_date) as at_, 1 as src
      from matches m
      join clubs c on c.id = m.home_club_id or c.id = m.away_club_id
     where m.league_id is not null
       and m.status = 'completed'
    union all
    select a.id, c.id, a.played_at, 2
      from match_archive a
      join clubs c on c.id = a.home_club_id or c.id = a.away_club_id
     where a.league_id is not null
  ),
  one_per_pair as (
    select distinct on (b.m_id, b.c_id) b.m_id, b.c_id, b.at_
      from seen b
     order by b.m_id, b.c_id, b.src
  )
  select p.m_id, p.c_id, p.at_
    from one_per_pair p
   where p.at_ >= p_from
$function$;

/**
 * AND WHICH OF THOSE FIXTURES A HUMAN WAGE STATEMENT WAS OWED FOR.
 *
 * wage_fix_match writes a statement only for a club whose claimed_by is set
 * AT KICKOFF -- "a computer club has no purse and no wage bill, the same
 * reason it earns no income". Coverage was comparing the fixture list
 * against the clubs managed NOW, which is a different set. A computer club
 * claimed part-way through the display season has league fixtures behind it
 * that nobody managed; the statements for those correctly never existed, and
 * demanding them would have blocked activation for ever, with no amount of
 * waiting able to clear it. Excluding such a club from the cohort test does
 * not help: f_coverage is a separate condition and it was still refusing.
 *
 * THE EVIDENCE IS clubs.setup_completed_at. It is not an ownership history
 * -- there is none in the schema -- but it is reset every time a club
 * changes hands, which is what makes it usable: lib/claimClub.ts clears it
 * along with squad_selected_at and selection_pool when a club is claimed
 * ("whoever takes a club, takes it fresh"), 021's trigger clears it when a
 * manager is deleted, and /api/club-setup sets it when the new manager names
 * the club. So setup_completed_at <= the kickoff means this club was in this
 * manager's hands when that match started, and a statement was owed.
 *
 * AND A STATEMENT THAT EXISTS IS ITSELF THE PROOF that one was owed, because
 * nothing but wage_fix_match writes them and it writes them only for managed
 * clubs. That second arm is what carries a TAKEOVER: the previous manager's
 * statements stay in scope and still have to be settled previews, instead of
 * dropping out of the expected set because the new manager's setup date
 * postdates them. It also carries the gap between a claim and a completed
 * setup, when claimed_by is set and setup_completed_at is not yet.
 *
 * WHAT IT CANNOT ESTABLISH, which wage_readiness reports rather than
 * guesses: a fixture that kicked off before the current manager's setup and
 * has no statement at all. That is either a club which really was a computer
 * club then, or a club which was managed and whose statement is missing, and
 * nothing recorded anywhere distinguishes them. It can only arise for a club
 * set up AFTER the display began, because a cohort club's setup predates the
 * whole window and every fixture of its own is therefore owed by the first
 * arm -- so this scoping cannot weaken coverage for the launch cohort at
 * all.
 */
create or replace function public.wage_expected_statements(p_from timestamptz)
returns table (match_id uuid, club_id uuid, kicked_off_at timestamptz,
               owed boolean)
language sql stable set search_path to 'public'
as $function$
  select f.match_id, f.club_id, f.kicked_off_at,
         (c.setup_completed_at is not null
          and c.setup_completed_at <= f.kicked_off_at)
         or exists (select 1 from match_finances s
                     where s.match_id = f.match_id
                       and s.club_id = f.club_id)
    from public.wage_fixtures_since(p_from) f
    join clubs c on c.id = f.club_id
   where c.claimed_by is not null
$function$;

/**
 * THE RELEASE WINDOW, AS A REFUSAL RATHER THAN A REMARK.
 *
 * The three settled conditions: nothing live or in progress, nothing
 * scheduled in the past and still unplayed, and at least 25 minutes before
 * the next thing happens.
 *
 * AND NO FUTURE FIXTURE IS NOT CLEAR AIR. When the season's matches are all
 * played, the next thing that happens is the ROLLOVER, which deletes every
 * match in the season and pays the prizes. Switching wages on in the minutes
 * before that is the same hazard as switching them on before a kickoff.
 *
 * AND A ROLLOVER CAN ALREADY BE UNDER WAY. 073 made it resumable: the plan
 * is frozen in rollover_plan and the runner picks it up again, so a rollover
 * can be half done with fixtures still scheduled and the active season
 * already advanced. The calendar says nothing about that. The definition of
 * "in progress" here is 073's own, from rollover_health -- a plan row whose
 * season is STILL ACTIVE; a plan for any other season is the leftover of one
 * that finished.
 */
create or replace function public.wage_window_blocker()
returns text language plpgsql stable set search_path to 'public'
as $function$
declare
  v_live integer;
  v_over integer;
  v_plan integer;
  v_next timestamptz;
  v_gate timestamptz;
  v_when timestamptz;
  v_mins numeric;
begin
  select count(*) into v_plan from rollover_plan p
    join seasons s on s.id = p.season_id and s.is_active;
  if v_plan > 0 then
    return 'WINDOW: a rollover is IN PROGRESS -- a frozen plan exists for the '
      || 'active season (rollover_plan, since '
      || coalesce((select to_char(min(built_at) at time zone 'Africa/Lagos',
                                  'Dy DD Mon HH24:MI') from rollover_plan p2
                    join seasons s2 on s2.id = p2.season_id and s2.is_active),
                  '?')
      || ' WAT). Let it finish or clear it before switching wages on.';
  end if;

  select count(*) into v_live from matches
   where status in ('live','in_progress');
  if v_live > 0 then
    return 'WINDOW: ' || v_live || ' match(es) live or in progress';
  end if;

  select count(*) into v_over from matches
   where status = 'scheduled' and match_date < now();
  if v_over > 0 then
    return 'WINDOW: ' || v_over || ' fixture(s) overdue and unplayed';
  end if;

  select min(match_date) into v_next from matches
   where status = 'scheduled' and match_date > now();

  select public.wage_rollover_gate(s.end_date) into v_gate
    from seasons s where s.is_active order by s.start_date desc limit 1;

  if v_next is null and v_gate is null then
    return 'WINDOW: no future fixture and no season to read a rollover gate '
      || 'from, so there is no way to establish quiet air';
  end if;

  /* THE GATE HAVING PASSED IS NOT THE SAME AS A ROLLOVER BEING DUE. The
     bench's active season carries an end_date in the past while fixtures
     are still scheduled, which is deliberate there; a gate behind us with
     matches still to play is a scheduling artefact and the next thing that
     happens is the next kickoff. The rollover is due only when the gate has
     passed AND there is nothing left to play. */
  if v_gate is not null and now() >= v_gate and v_next is null then
    return 'WINDOW: the rollover gate opened at '
      || to_char(v_gate at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI')
      || ' WAT and no fixture remains, so a rollover is due. Roll the season '
      || 'over first.';
  end if;

  /* the next thing that happens is a kickoff or the rollover gate,
     whichever comes first; a gate already behind us is not ahead of us */
  v_when := least(coalesce(v_next, 'infinity'::timestamptz),
                  coalesce(nullif(greatest(v_gate, now()), now()),
                           'infinity'::timestamptz));
  v_mins := floor(extract(epoch from (v_when - now())) / 60);
  if v_mins < 25 then
    return 'WINDOW: only ' || v_mins || ' minute(s) until '
      || case when v_when = v_next then 'the next kickoff'
              else 'the rollover gate' end
      || ', and the window needs 25';
  end if;

  return null;
end;
$function$;

/**
 * A CLUB CLAIMED BY A MANAGER WHO IS NOT THERE.
 *
 * It should not be possible -- managers cascades from auth.users (020) and
 * 021's trigger frees the club -- but the bench has one, and a dangling
 * claimed_by means that club cannot be paid its launch grant. Recording it
 * and carrying on was diagnosis, not a clean grant run.
 *
 * SO IT REFUSES, AND SAYS WHICH. It does not repair the ownership and it
 * does not guess a recipient: both are decisions about somebody's club, and
 * neither belongs in a release script.
 */
create or replace function public.wage_integrity_blocker()
returns text language sql stable set search_path to 'public'
as $function$
  select case when count(*) = 0 then null else
    'INTEGRITY: ' || count(*) || ' club(s) are claimed by a manager with no '
    || 'managers row, so no launch grant can be paid to them: '
    || string_agg(name || ' (' || id || ' claimed by ' || claimed_by || ')',
                  '; ' order by name)
    || '. Free the club or restore the manager before activating; this will '
    || 'not choose for you.'
  end
    from clubs c
   where c.claimed_by is not null
     and not exists (select 1 from managers m where m.id = c.claimed_by)
$function$;

/**
 * EVERY CONDITION, ONE ROW EACH, WITH A VERDICT ON EACH.
 *
 * `ok` false is a blocker. Rows whose code starts with 'note' are never
 * blockers: they are the things a reader needs in order to understand the
 * verdict, including who was excluded from it and why.
 *
 * COVERAGE IS MATCHED FIXTURE BY FIXTURE, BY IDENTITY. An earlier version
 * compared two counts -- completed matches against statement rows -- which
 * two different faults could cancel out: a statement for a fixture that is
 * still being played, or for the wrong club, made up for a completed fixture
 * with no statement at all, and the count came out right. Now every fixture
 * must be answered by a statement carrying ITS match id, THAT club, mode
 * 'preview' and a settled_at. Nothing else counts, and a spare statement
 * cannot stand in for a missing one.
 *
 * THE COHORT IS EVIDENCE, NOT ARITHMETIC. An earlier version called any club
 * with fewer matches than the current season's fixture count a "new joiner"
 * and excused it, which also excused a club that had simply missed matches.
 * The evidence is clubs.setup_completed_at -- set when a manager completes
 * setup and cleared by 021 when a club is freed -- so a club set up before
 * the display began is in the launch cohort and one set up after it is not.
 * EVERY COHORT CLUB must have seen a full season; later joiners are excluded
 * by evidence rather than by a count that happens to be small.
 *
 * AND A CLUB WE CANNOT CLASSIFY IS REPORTED, NOT GUESSED. A managed club
 * with no setup_completed_at could be either, so readiness says so and
 * refuses rather than inventing a classification in whichever direction
 * happens to be convenient.
 *
 * Elapsed time is compared as an interval and only rounded for display,
 * because "7.00 days" that is really 6.996 is a lie told by to_char.
 */
create or replace function public.wage_readiness()
returns table (code text, item text, value text, ok boolean)
language plpgsql stable set search_path to 'public'
as $function$
declare
  v_sys     wage_system%rowtype;
  v_start   timestamptz;
  v_season  interval := interval '7 days';
  v_cohort  integer := 0;
  v_late    integer := 0;
  v_unknown integer := 0;
  v_short   integer := 0;
  v_shorts  text := '';
  v_unk     text := '';
  v_missing integer := 0;
  v_misstxt text := '';
  v_prior   integer := 0;
  v_priortx text := '';
  v_spare   integer := 0;
  v_charged bigint := 0;
  r         record;
begin
  select * into v_sys from wage_system;

  return query select 'a_installed', '113 installed',
    coalesce(to_char(v_sys.installed_at at time zone 'Africa/Lagos',
                     'Dy DD Mon HH24:MI') || ' WAT', 'NOT INSTALLED'),
    v_sys.installed_at is not null;

  return query select 'b_withdrawn', 'withdrawn',
    case when v_sys.withdrawn_at is null then 'no'
         else 'YES, at ' || to_char(v_sys.withdrawn_at at time zone
              'Africa/Lagos', 'Dy DD Mon HH24:MI') || ' WAT' end,
    v_sys.withdrawn_at is null;

  return query select 'c_charging', 'wages already on',
    case when exists (select 1 from wage_activation)
         then 'YES, since ' || (select to_char(activated_at at time zone
              'Africa/Lagos', 'Dy DD Mon HH24:MI') from wage_activation)
         else 'no' end,
    not exists (select 1 from wage_activation);

  -- ---- the display began when the APP went live, not when the schema did
  v_start := v_sys.ui_live_at;
  return query select 'd_ui_live', 'the app showing the bills went live',
    coalesce(to_char(v_start at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI')
             || ' WAT',
             'NOT RECORDED -- run 113_UI_LIVE.sql once the deploy is up'),
    v_start is not null;

  if v_start is null then
    return query select 'e_elapsed', 'display-only season elapsed',
      'cannot measure: the app going live has not been recorded', false;
    return query select 'f_coverage', 'every fixture played has its statement',
      'cannot measure: the app going live has not been recorded', false;
    return query select 'g_full_season', 'the launch cohort has seen a season',
      'cannot measure: the app going live has not been recorded', false;
  else
    return query select 'e_elapsed', 'display-only season elapsed',
      to_char(now() - v_start, 'DD"d" HH24"h" MI"m"') || ' of 7 days',
      (now() - v_start) >= v_season;

    -- ---- FIXTURE BY FIXTURE, BY IDENTITY, AND ONLY WHERE ONE WAS OWED
    select count(*) into v_missing
      from public.wage_expected_statements(v_start) e
     where e.owed
       and not exists (
         select 1 from match_finances s
          where s.match_id = e.match_id and s.club_id = e.club_id
            and s.mode = 'preview' and s.settled_at is not null);

    if v_missing > 0 then
      select string_agg(x.name || ' (' || x.n || ')', '; ' order by x.name)
        into v_misstxt
        from (select c.name, count(*) as n
                from public.wage_expected_statements(v_start) e
                join clubs c on c.id = e.club_id
               where e.owed
                 and not exists (
                   select 1 from match_finances s
                    where s.match_id = e.match_id and s.club_id = e.club_id
                      and s.mode = 'preview' and s.settled_at is not null)
               group by c.name) x;
    end if;

    -- ---- AND WHAT THE EVIDENCE CANNOT SETTLE, SAID OUT LOUD
    select count(*), coalesce(string_agg(distinct x.name, '; '
                                         order by x.name), '')
      into v_prior, v_priortx
      from (select c.name
              from public.wage_expected_statements(v_start) e
              join clubs c on c.id = e.club_id
             where not e.owed) x;

    -- statements in the window with no completed fixture behind them
    select count(*) into v_spare from match_finances s
      join clubs c on c.id = s.club_id and c.claimed_by is not null
     where s.kicked_off_at >= v_start
       and not exists (select 1 from public.wage_fixtures_since(v_start) f
                        where f.match_id = s.match_id
                          and f.club_id = s.club_id);

    return query select 'f_coverage', 'every fixture played has its statement',
      case when v_missing = 0
           then 'yes, every completed league fixture a managed club played '
                || 'WHILE IT WAS MANAGED is answered by a settled preview '
                || 'statement'
           else v_missing || ' fixture(s) with no statement -- ' || v_misstxt end,
      v_missing = 0;

    return query select 'note_prior',
      'fixtures played before the club was taken on',
      case when v_prior = 0 then '0'
           else v_prior || ' -- they kicked off before the current manager''s '
             || 'setup_completed_at and have no statement at all, so on the '
             || 'evidence no human statement was owed for them: ' || v_priortx
             || '. THE LIMIT, stated rather than hidden: a club that really '
             || 'was a computer club then, and a club that was managed and '
             || 'whose statement is missing, look identical here -- nothing '
             || 'records who held a club at a past kickoff. This can only '
             || 'arise for a club set up AFTER the display began; a cohort '
             || 'club''s setup predates the whole window, so every fixture '
             || 'of its own is owed.' end,
      true;

    return query select 'note_spare', 'statements with no completed fixture',
      v_spare || ' -- not a blocker: a statement for a match still being '
        || 'played is ordinary. It is counted here because it CANNOT make up '
        || 'for a missing one, and an earlier version let it.',
      true;

    -- ---- THE LAUNCH COHORT, FROM EVIDENCE
    for r in
      select c.id, c.name, c.setup_completed_at,
             (select count(*) from public.wage_fixtures_since(v_start) f
               where f.club_id = c.id) as played,
             (select count(*) from matches m
                join seasons s on s.id = m.season_id and s.is_active
               where m.league_id is not null
                 and (m.home_club_id = c.id or m.away_club_id = c.id))
               as a_season
        from clubs c where c.claimed_by is not null
       order by c.name
    loop
      if r.setup_completed_at is null then
        v_unknown := v_unknown + 1;
        v_unk := v_unk || case when v_unk = '' then '' else '; ' end || r.name;
      elsif r.setup_completed_at > v_start then
        v_late := v_late + 1;
      else
        v_cohort := v_cohort + 1;
        if r.a_season = 0 or r.played < r.a_season then
          v_short := v_short + 1;
          v_shorts := v_shorts || case when v_shorts = '' then '' else '; ' end
            || r.name || ' played ' || r.played || ' of ' || r.a_season;
        end if;
      end if;
    end loop;

    return query select 'g_full_season', 'the launch cohort has seen a season',
      case when v_cohort = 0
           then 'no club was set up before the display began, so there is no '
                || 'cohort to have seen one'
           when v_short = 0 then 'yes, all ' || v_cohort || ' of them'
           else v_short || ' of ' || v_cohort || ' short -- ' || v_shorts end,
      v_cohort > 0 and v_short = 0;

    return query select 'j_cohort_known', 'every managed club can be placed',
      case when v_unknown = 0 then 'yes'
           else v_unknown || ' club(s) have no setup_completed_at, so whether '
                || 'they were here when the display began cannot be '
                || 'established: ' || v_unk
                || '. This is reported rather than guessed; classify them '
                || 'before activating.' end,
      v_unknown = 0;

    return query select 'note_joiners', 'clubs set up after the display began',
      v_late || ' -- excluded from the cohort test by EVIDENCE, not by '
        || 'having a small number of matches. They still have to satisfy '
        || 'f_coverage for what they did play.',
      true;
  end if;

  -- ---- zero charge, all of it, not two columns of it
  select coalesce(sum(wages_paid), 0) + coalesce(sum(unpaid_added), 0)
       + coalesce(sum(relief_applied), 0) + coalesce(sum(debt_repaid), 0)
    into v_charged from match_finances;

  return query select 'h_zero_charge', 'not one coin charged, relieved or owed',
    'paid ' || (select coalesce(sum(wages_paid), 0) from match_finances)
      || ', unpaid ' || (select coalesce(sum(unpaid_added), 0) from match_finances)
      || ', relieved ' || (select coalesce(sum(relief_applied), 0) from match_finances)
      || ', repaid ' || (select coalesce(sum(debt_repaid), 0) from match_finances)
      || ', charge statements ' || (select count(*) from match_finances
                                     where mode = 'charge')
      || ', ledger ' || (select count(*) from wage_ledger)
      || ', claims ' || (select count(*) from wage_credits)
      || ', grants ' || (select count(*) from wage_grants)
      || ', episodes ' || (select count(*) from wage_protection),
    v_charged = 0
      and not exists (select 1 from match_finances where mode = 'charge')
      and not exists (select 1 from wage_ledger)
      and not exists (select 1 from wage_credits)
      and not exists (select 1 from wage_grants)
      and not exists (select 1 from wage_protection);

  -- ---- and everybody who would be granted can actually be paid
  return query select 'i_integrity', 'every claimed club has a manager',
    coalesce(public.wage_integrity_blocker(), 'yes'),
    public.wage_integrity_blocker() is null;

  return query select 'note_anomalies', 'anomalies recorded',
    (select count(*)::text from wage_anomaly)
      || ' -- not a blocker, but read them before activating',
    true;

  return query select 'note_seasons', 'seasons the statements span',
    coalesce((select count(distinct season_number)::text from match_finances
               where season_number is not null), '0'),
    true;

  return query select 'note_archive', 'fixtures read from the archive',
    coalesce((select count(*)::text from match_archive a
               where a.league_id is not null
                 and a.played_at >= coalesce(v_start, 'infinity'::timestamptz)),
             '0')
      || ' -- the rollover deletes matches, so coverage is checked against '
      || 'the live fixtures UNION 048''s archive',
    true;
end;
$function$;

revoke all on function public.wage_fixtures_since(timestamptz)
  from public, anon, authenticated;
revoke all on function public.wage_expected_statements(timestamptz)
  from public, anon, authenticated;
grant execute on function public.wage_fixtures_since(timestamptz) to service_role;
grant execute on function public.wage_expected_statements(timestamptz)
  to service_role;

/**
 * THE WHOLE VERDICT AS ONE TEXT, null when there is nothing in the way.
 * 113_ACTIVATE.sql raises on it; 113_DISPLAY_SEASON_CHECK.sql prints the
 * rows behind it. The window is included here because activation is the
 * thing it protects.
 */
create or replace function public.wage_activation_blocker()
returns text language sql stable set search_path to 'public'
as $function$
  select nullif(concat_ws(E'\n',
    (select string_agg(code || ': ' || item || ' -- ' || value, E'\n'
                       order by code)
       from public.wage_readiness() where not ok),
    public.wage_window_blocker()), '')
$function$;

revoke all on function public.wage_rollover_gate(timestamptz)
  from public, anon, authenticated;
revoke all on function public.wage_window_blocker()
  from public, anon, authenticated;
revoke all on function public.wage_integrity_blocker()
  from public, anon, authenticated;
revoke all on function public.wage_readiness()
  from public, anon, authenticated;
revoke all on function public.wage_activation_blocker()
  from public, anon, authenticated;
grant execute on function public.wage_rollover_gate(timestamptz) to service_role;
grant execute on function public.wage_window_blocker() to service_role;
grant execute on function public.wage_integrity_blocker() to service_role;
grant execute on function public.wage_readiness() to service_role;
grant execute on function public.wage_activation_blocker() to service_role;

-- ===========================================================================
-- 34. THE HELPERS GO
-- ===========================================================================

drop function if exists public.splice_once(text, text, text, text);
drop function if exists public.one_def(text);

-- ===========================================================================
-- 29. THE LAST OF THE PERMISSIONS, AND POSTGREST
--
-- Five functions were written after section 16 and so missed its lockdown.
-- Gathered here rather than left to be noticed: the bench's own check walks
-- pg_proc rather than a list I remembered, which is how the two open tables
-- were caught.
--
-- AND THE SCHEMA RELOAD. /api/finances calls wage_bill_of, wage_debt_of and
-- the rest through PostgREST's rpc, and PostgREST does not see a function it
-- has not been told about. Without this the screens read nothing until the
-- next deploy restarts it, which would look exactly like the figures being
-- broken.
-- ===========================================================================

revoke all on function public.wage_delta_of(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.wage_outstanding(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.wage_regime_of(uuid)
  from public, anon, authenticated;
revoke all on function public.wage_own_bill_of(uuid, text)
  from public, anon, authenticated;
revoke all on function public.wage_buffer_bills()
  from public, anon, authenticated;
revoke all on function public.wage_protection_step(uuid, integer, uuid, integer)
  from public, anon, authenticated;
revoke all on function public.wage_settle_match(uuid)
  from public, anon, authenticated;
revoke all on function public.wage_writeoff_on_manager_delete()
  from public, anon, authenticated;

grant execute on function public.wage_own_bill_of(uuid, text) to service_role;
grant execute on function public.wage_buffer_bills() to service_role;
grant execute on function public.wage_protection_step(uuid, integer, uuid, integer)
  to service_role;
grant execute on function public.wage_settle_match(uuid) to service_role;

do $do$
declare r record; n integer := 0;
begin
  for r in
    select p.proname, pg_get_function_identity_arguments(p.oid) as args,
           p.proacl::text as acl
      from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public'
       and (p.proname like 'wage\_%' or p.proname = 'activate_wages'
            or p.proname = 'match_finances_immutable')
       and (p.proacl is null
            or p.proacl::text like '%=X/%' and (
                 p.proacl::text like '%anon=%'
              or p.proacl::text like '%authenticated=%'
              or p.proacl::text like '%"=X%'))
  loop
    raise warning '113: %(%) is still reachable: %', r.proname, r.args, r.acl;
    n := n + 1;
  end loop;
  if n > 0 then
    raise exception '113: % wage function(s) are not locked down', n;
  end if;
  raise notice '113: every wage function is service_role only';
end $do$;

notify pgrst, 'reload schema';
