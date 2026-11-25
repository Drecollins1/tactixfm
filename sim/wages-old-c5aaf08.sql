-- sim/wages-old-c5aaf08.sql
--
-- wage_settle_match AS IT STOOD AT COMMIT c5aaf08 -- the head of the second
-- review, after the payer-change repair and before the third. Two faults
-- live in this text and sim/wages.ts proves both of them with it:
--
--   * the payer-change branch ran BEFORE the preview branch, so a club that
--     changed hands during the display-only season recorded a bill that was
--     never owed and then wrote it off
--   * the missing-statement branch had no claim of its own, so a second pass
--     over a match with no statement paid the income again
--
-- NOTHING APPLIES THIS. It is test material, it is never part of a release,
-- and it must not be edited to agree with the current code.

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
     * balance_before and balance_after stay null: there was no purse of the
     * payer's to read.
     */
    if v_payer is null or v_payer is distinct from v_club.claimed_by then
      update match_finances
         set settled_at = now(), result = v_result, income = 0,
             wages_paid = 0, relief_applied = 0, debt_repaid = 0,
             unpaid_added = st.wage_bill,
             debt_after = 0
       where id = st.id and settled_at is null;

      if st.wage_bill > 0 then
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
              || '. The bill of ' || st.wage_bill
              || ' was recorded and written off; nobody was charged.');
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
