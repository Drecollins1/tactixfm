-- 113_ACTIVATE.sql -- SWITCH WAGES ON. This is not the release.
--
-- WHO RUNS IT: Ola, on a SEPARATE APPROVAL, on a separate day, after a full
-- display-only season. IT WRITES, AND IT IS THE FIRST THING IN 113 THAT
-- TAKES A COIN FROM ANYBODY.
--
-- ===========================================================================
-- WHAT INSTALLING 113 DID NOT DO
-- ===========================================================================
--
-- Applying 113_players_are_paid_wages.sql and deploying the app starts the
-- approved display-only season and NOTHING ELSE:
--
--   * every qualifying league match records its bill, mode 'preview'
--   * every manager can see what his squad would cost, per match and per
--     player, and gets a statement after each match showing the bill, the
--     income and his real closing balance
--   * NO wage is deducted, no arrears accrue, no ledger row is written, no
--     hardship episode opens, and no club is refused a purchase
--   * NO launch grant is paid and NO inbox message is sent
--
-- THIS FILE IS THE OTHER HALF. In one transaction it pays the approved
-- launch grant -- the greater of 100,000 and six matches' wages -- to every
-- managed club, sends each of them the one inbox message that explains it,
-- and writes the activation row, after which every match that KICKS OFF is
-- a charge.
--
-- MATCHES ALREADY IN PLAY ARE SAFE. A statement's mode is fixed by the
-- kickoff that produced it, so anything already under way settles as a
-- preview however long it takes to finish.
--
-- ===========================================================================
-- THERE IS NO PAUSE TO INSPECT ANYTHING, SO NOTHING RELIES ON ONE
-- ===========================================================================
--
-- An earlier version of this file printed a grid and then committed in the
-- same execution, with a comment telling the operator to read the grid
-- before committing. He cannot: the editor runs the script and commits, and
-- a transaction left open across two runs is not a thing the editor
-- supports. That instruction was fiction.
--
-- So this file is three parts and no fiction:
--
--   1. PREFLIGHT, which RAISES. Every condition -- readiness, the release
--      window, grant integrity, the phrase -- is checked before anything is
--      written, by the same functions 113_DISPLAY_SEASON_CHECK.sql prints.
--   2. THE WORK, in one transaction.
--   3. ASSERTIONS, which also RAISE. The things that must be true after it
--      -- no coin taken, a grant and a message for every managed club, the
--      activation row written once -- are checked by code, inside the same
--      transaction, so a violation ABORTS and nothing commits. Nobody has to
--      read anything in time.
--
-- Then 113_VERIFY_ACTIVATED.sql, read-only, afterwards, for the record.
--
-- ===========================================================================
-- BEFORE YOU RUN IT
-- ===========================================================================
--
--   1. 113_DISPLAY_SEASON_CHECK.sql must read >>> READY YES. That is the
--      same verdict this file refuses on, so if it says YES this will run
--      and if it says NO this will tell you the same thing.
--   2. Ola's explicit approval to begin charging. The display-only season
--      being over is a fact; starting to charge is a decision.
--
-- ===========================================================================
-- AND THE ACKNOWLEDGEMENT IS A LINE IN THIS FILE, NOT A SEPARATE RUN
-- ===========================================================================
--
-- An earlier version told you to run a set_config in one editor execution
-- and this script in another. That assumed the two executions share a
-- database session, which nothing guarantees: a pooler can hand the second
-- one a different connection and the setting would simply not be there, or
-- -- worse -- would still be there from an hour ago on a connection that
-- happened to come back round.
--
-- So the marker is A TEMPORARY TABLE CREATED `ON COMMIT DROP`, which is the
-- only thing in Postgres that is strictly transaction-local: it exists from
-- the statement that makes it until this transaction ends, and then it is
-- gone whether that end is a commit or a rollback. A set_config would not
-- have done -- current_setting cannot tell a transaction-local value from a
-- session-level one somebody left behind an hour ago, so a stale marker on a
-- recycled pooler connection would have armed this file by itself.
--
-- To run this file you must UNCOMMENT THE LINE BELOW. Deleting two dashes is
-- a deliberate act on the script you are about to run, it has to happen in
-- the same execution, and it cannot leak into anything else.
--
-- IT IS AN OPERATIONAL SAFEGUARD AND NOT AN APPROVAL. It stops a paste from
-- charging thirty-six managers. Ola's approval is a separate thing that
-- happens in words, before anybody opens this file.

begin;

-- UNCOMMENT THE NEXT LINE TO ARM THIS FILE.
-- create temp table if not exists tactix_begin_wages on commit drop as select 'yes, begin charging wages'::text as acknowledgement;

-- ---------------------------------------------------------------------------
-- 1. PREFLIGHT -- every condition, before anything is written
-- ---------------------------------------------------------------------------

do $do$
declare
  v_said  text := '';
  v_block text;
begin
  if to_regclass('pg_temp.tactix_begin_wages') is not null then
    execute 'select acknowledgement from tactix_begin_wages limit 1'
      into v_said;
  end if;

  if to_regclass('public.wage_system') is null then
    raise exception '113_ACTIVATE: 113 is not installed here.';
  end if;

  /* THE SAME VERDICT THE READ-ONLY CHECK PRINTS. Not a second opinion:
     wage_activation_blocker() is one function, and both files read it. */
  v_block := public.wage_activation_blocker();
  if v_block is not null then
    raise exception E'113_ACTIVATE: not ready.\n%\n\n'
      'Run 113_DISPLAY_SEASON_CHECK.sql for the whole picture.', v_block;
  end if;

  if coalesce(v_said, '') <> 'yes, begin charging wages' then
    raise exception
      '113_ACTIVATE: refused, and nothing has been written. Everything else '
      'is ready, but this pays the launch grant to every managed club, sends '
      'every manager an inbox message, and makes every match that kicks off '
      'from now on cost real coins. To arm it, UNCOMMENT the create temp '
      'table line near the top of this file -- it is ON COMMIT DROP, so it '
      'belongs to this execution and cannot be left behind by another -- and '
      'run the file again.';
  end if;

  raise notice '113_ACTIVATE: every condition met. Proceeding.';
end $do$;

-- ---------------------------------------------------------------------------
-- 2. THE WORK -- one call, one transaction
-- ---------------------------------------------------------------------------

select public.activate_wages('approved by Ola, after the display-only season')
  as what_it_did;

-- ---------------------------------------------------------------------------
-- 3. ASSERTIONS -- checked by code, inside the same transaction
--
-- A violation here raises, which aborts, which means NONE of section 2
-- committed. That is the inspection the earlier version pretended to offer.
-- ---------------------------------------------------------------------------

do $do$
declare
  v_clubs  integer;
  v_grants integer;
  v_msgs   integer;
  v_taken  bigint;
  v_charge integer;
  v_act    wage_activation%rowtype;
begin
  select count(*) into v_clubs from clubs c
    join managers m on m.id = c.claimed_by
   where c.claimed_by is not null;
  select count(*) into v_grants from wage_grants;
  select count(*) into v_msgs from notifications where kind = 'wage_grant';
  select coalesce(sum(wages_paid), 0) + coalesce(sum(unpaid_added), 0)
    into v_taken from match_finances;
  select count(*) into v_charge from match_finances where mode = 'charge';
  select * into v_act from wage_activation;

  if v_act.activated_at is null then
    raise exception '113_ACTIVATE: no activation row was written.';
  end if;
  if (select count(*) from wage_activation) <> 1 then
    raise exception '113_ACTIVATE: % activation rows, expected one.',
      (select count(*) from wage_activation);
  end if;
  if v_grants <> v_clubs then
    raise exception
      '113_ACTIVATE: % managed clubs and % grant rows. Every managed club '
      'must get exactly one.', v_clubs, v_grants;
  end if;
  if v_msgs <> v_clubs then
    raise exception
      '113_ACTIVATE: % managed clubs and % inbox messages.', v_clubs, v_msgs;
  end if;
  if v_act.clubs_granted <> v_clubs then
    raise exception
      '113_ACTIVATE: the activation row says % clubs and there are %.',
      v_act.clubs_granted, v_clubs;
  end if;
  if v_taken <> 0 then
    raise exception
      '113_ACTIVATE: % coins of wages have been charged or left unpaid. '
      'Switching on must take nothing.', v_taken;
  end if;
  if v_charge <> 0 then
    raise exception
      '113_ACTIVATE: % statements are marked charge. Every match that had '
      'already kicked off must stay a preview.', v_charge;
  end if;
  if exists (select 1 from wage_grants g
              where g.amount <> greatest(100000, g.bill_per_match * 6)) then
    raise exception
      '113_ACTIVATE: a grant is not the greater of 100,000 and six matches.';
  end if;
  if exists (select 1 from wage_grants g
              where not exists (select 1 from managers m
                                 where m.id = g.manager_id)) then
    raise exception '113_ACTIVATE: a grant names a manager who does not exist.';
  end if;

  raise notice
    '113_ACTIVATE: % clubs granted, % coins, % messages, 0 coins taken. '
    'Committing.', v_clubs, v_act.coins_granted, v_msgs;
end $do$;

commit;

-- ---------------------------------------------------------------------------
-- 4. AND NOW READ IT
--
-- Read-only, and it is the same grid 113_VERIFY_ACTIVATED.sql prints, so
-- running that afterwards costs nothing and proves the same thing from a
-- fresh session.
-- ---------------------------------------------------------------------------

select 'wages on since (WAT)' as item,
       to_char(activated_at at time zone 'Africa/Lagos',
               'Dy DD Mon HH24:MI:SS') as value
  from public.wage_activation
union all
select 'the rate', base_rate::text from public.wage_activation
union all
select 'the formula recorded', formula_tag from public.wage_activation
union all
select 'clubs granted', clubs_granted::text from public.wage_activation
union all
select 'coins granted', coins_granted::text from public.wage_activation
union all
select 'inbox messages sent', count(*)::text from notifications
 where kind = 'wage_grant'
union all
select 'coins taken so far', coalesce(sum(wages_paid), 0)::text
  from public.match_finances
union all
select 'smallest grant', coalesce(min(amount), 0)::text from public.wage_grants
union all
select 'largest grant', coalesce(max(amount), 0)::text from public.wage_grants
union all
select 'bound by the 100,000 floor', count(*)::text
  from public.wage_grants where bound_by = 'floor'
union all
select 'bound by six matches', count(*)::text
  from public.wage_grants where bound_by = 'six_matches';
