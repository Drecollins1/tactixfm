-- sim/wages-old-27749a1.sql
--
-- THE THREE FUNCTIONS AS THEY STOOD AT COMMIT 27749a1, cut out of that
-- commit's migration by scratchpad/cutold.js. They are here so the
-- regression cases can PROVE the faults the second review found rather than
-- assert them: sim/wages.ts installs these inside a savepoint, shows the
-- wrong answer, rolls back, and then shows the right one.
--
-- NOTHING APPLIES THIS. It is test material, it is never part of a release,
-- and it must not be edited to agree with the current code -- the whole
-- point of it is that it does not.
-- ---- wage_fix_match as it was: the mode decided by the SCHEDULED time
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
  v_mode    text;
  v_n       integer := 0;
  s         record;
begin
  select * into v_m from matches where id = p_match;
  if not found or v_m.league_id is null then return 0; end if;

  select activated_at into v_from from wage_activation;
  v_mode := case when v_from is not null
                  and coalesce(p_at, v_m.match_date) >= v_from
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
           v_m.match_date, v_mode, c.claimed_by,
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

-- ---- wage_settle_match as it was: reconstructing a missing statement,
-- charging clubs.claimed_by, and deriving the opening balance from an
-- income that finish_matches had already paid in a lump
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

    select * into st from match_finances
     where match_id = p_match and club_id = side.club_id;

    -- ---- NO STATEMENT: which silence is this?
    if st.id is null then
      -- a computer club never had one and never should
      if v_club.claimed_by is null then continue; end if;

      -- a fixture that kicked off before the trigger existed. Expected,
      -- permanent, nothing owed, nothing to say.
      if v_m.match_date < v_inst then continue; end if;

      -- anything later should have one. Repair, then record either way --
      -- the approved requirement is that this case is never passed over.
      perform public.wage_fix_match(p_match);
      select * into st from match_finances
       where match_id = p_match and club_id = side.club_id;

      insert into wage_anomaly (match_id, club_id, club_name, kind, detail)
      values (p_match, side.club_id, v_club.name,
              case when st.id is null then 'statement_missing'
                                      else 'statement_repaired' end,
              'settlement found no wage statement for a league match that '
              || 'kicked off at ' || v_m.match_date
              || '; 113 was installed at ' || v_inst);
      raise warning
        '113: no wage statement for match % club % (kicked off %, installed %)',
        p_match, side.club_id, v_m.match_date, v_inst;

      if st.id is null then continue; end if;
    end if;

    if st.settled_at is not null then continue; end if;

    /**
     * THE CLUB HAS NO MANAGER ANY MORE. The statement is real -- somebody was
     * there when the whistle blew -- but there is no purse to take it from
     * and, by 021's decision, no coins left at the club either. It is closed
     * as a record with no money in it rather than left dangling for ever:
     * balance_before null is what says "there was no purse".
     */
    if v_club.claimed_by is null then
      update match_finances
         set settled_at = now(), result = v_result, income = 0,
             wages_paid = 0, relief_applied = 0, debt_repaid = 0,
             unpaid_added = 0
       where id = st.id and settled_at is null;
      v_n := v_n + 1;
      continue;
    end if;

    select coalesce(coins, 0) into v_coins from managers
     where id = v_club.claimed_by;
    v_before := v_coins - v_income;      -- the income is already in there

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
              v_rest, 0, v_rest, v_club.claimed_by,
              'After wages against ' || st.opponent_name)
      on conflict (source_kind, source_id) do nothing;

      for r in
        select * from public.wage_outstanding(side.club_id, v_club.claimed_by)
         where statement_id <> st.id
      loop
        exit when v_rest - v_repaid <= 0;
        v_take := least(v_rest - v_repaid, r.outstanding);
        if v_take > 0 then
          insert into wage_ledger (club_id, club_name, statement_id, amount,
                                   kind, source_kind, source_id, source_note,
                                   actor_manager_id)
          values (side.club_id, v_club.name, r.statement_id, v_take, 'repaid',
                  'match_income', v_key, 'Repaid from match income',
                  v_club.claimed_by)
          on conflict (source_kind, source_id, statement_id) do nothing;
          v_repaid := v_repaid + v_take;
        end if;
      end loop;

      update wage_credits
         set to_debt = v_repaid, to_purse = v_rest - v_repaid
       where source_kind = 'match_income' and source_id = v_key;
    end if;

    v_after := v_rest - v_repaid;

    update managers set coins = v_after where id = v_club.claimed_by;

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

-- ---- finish_matches as it was: the batched coins CTE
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

  -- 3. STANDINGS AND INCOME -- production's chain, over the claimed rows.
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
           (coalesce(sum(ga) filter (where forfeit is distinct from 'both'), 0))::int as ga_total,
           -- coins follow football, not an awarded result
           (count(*) filter (where forfeit is null and gf > ga))::int as cw,
           (count(*) filter (where forfeit is null and gf = ga))::int as cd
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
  ),
  coins as (
    -- PRODUCTION'S RATE, AND NOTHING HAS BEEN ADDED TO IT. 3,000 a win and
    -- 1,000 a draw, multiplied by league tier. This is what pays a manager
    -- before activation and after it; wage_settle_match only ever subtracts.
    update managers mg
       set coins = coalesce(mg.coins, 0) + round((3000 * t.cw + 1000 * t.cd) * case lg.tier when 'Silver' then 2.5 when 'Gold' then 5.5 when 'Platinum' then 11.25 when 'Elite' then 22.5 else 1 end)::int
      from totals t
      join clubs c on c.id = t.club_id join leagues lg on lg.id = t.league_id
     where c.claimed_by = mg.id
    returning 1
  )
  -- the two data-modifying CTEs above run to completion whether or not this
  -- reads their rows; the count is only here because a WITH needs a query to
  -- hang off, and plpgsql needs somewhere to put it.
  select count(*) into v_cnt from done;

  -- 4. ONE STATEMENT AT A TIME, in kickoff order.
  foreach v_id in array v_ids loop
    perform public.wage_settle_match(v_id);
  end loop;

  return coalesce(array_length(v_ids, 1), 0);
end;
$function$;

-- ---- wage_spend_block as it was: the ceiling rather than the delta
create or replace function public.wage_spend_block(p_club uuid,
                                                   p_bill_delta integer,
                                                   p_capital boolean default false)
returns text
language plpgsql
stable
set search_path to 'public'
as $function$
declare
  v_now     integer;
  v_ceiling integer;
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

  -- ---- IN ARREARS, NOT PROTECTED: capital open, payroll closed.
  if p_capital then return null; end if;
  if coalesce(p_bill_delta, 0) <= 0 then return null; end if;

  /**
   * "PAYROLL-INCREASING" IS MEASURED AGAINST THE OBLIGATION THE CLUB ALREADY
   * CARRIES, not against this instant's calculated bill, and this is the one
   * reading I had to choose rather than find written down.
   *
   * A pure delta test makes two of the approved permissions unreachable.
   * "Permit legal sales, lending, wage-reducing swaps, atomic academy
   * replacements" -- but a manager who sells a man (permitted) and then
   * promotes a cheaper prospect has made a reducing swap in two steps, and a
   * delta test blocks the second step even though the club ends below where
   * it started. There is no single RPC for an academy replacement, so two
   * steps is the only way it can be done at all.
   *
   * So the ceiling is the greater of the last recorded bill and the bill
   * calculated right now, and a move is refused only if it would push the
   * payroll ABOVE that. It is strictly more permissive than a delta test and
   * it can never let a club in arrears owe more per match than it already
   * owed. A manager who has not sold anything sees exactly the delta test,
   * because then the two figures are the same.
   */
  v_now     := public.wage_bill_of(p_club, public.wage_club_tier(p_club));
  v_ceiling := greatest(public.wage_threshold_bill(p_club), v_now);

  if v_now + p_bill_delta > v_ceiling then return 'WAGE_ARREARS_NO_PAYROLL'; end if;
  return null;
end;
$function$;
