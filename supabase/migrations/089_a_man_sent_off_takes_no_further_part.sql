-- Tactix FM — a man sent off takes no further part
--
-- NOT APPLIED TO PRODUCTION. Run against rollover-bench only (project
-- zmbyehqbmvbooxrhxhkw). Ola's word is needed before it goes near
-- wsqkmdopnqsipteswngx. The rollback is at the foot of this file.
--
-- WHAT WAS WRONG. A red card decremented a count and nothing else. The
-- engine thinned the side arithmetically (players.length - redCards) and the
-- screen thinned the drawn shape the same way, but no individual was ever
-- marked, in the database or anywhere else. Nothing knew WHICH man had gone.
--
-- So the server would happily take him off for a substitute, or bring him
-- back on as one, because by every check it applies he is simply a man with
-- squad_role 'Starting XI' or 'Bench' like any other. The screen now refuses
-- both, but a screen is not a rule: the route is reachable directly.
--
-- WHERE THE TRUTH LIVES. In the match's own commentary, which is already on
-- the match row. Since chat 93 a red_card event carries the playerId of the
-- man it was shown to, exactly as goals have since chat 59. No new column,
-- no new table, and no second place for the two to disagree.
--
-- WHAT IS DELIBERATELY NOT DONE HERE
--
--   His squad_role is NOT changed. He stays in the eleven as far as the rows
--   are concerned, because that is what the engine builds its side from and
--   what Release B's minimum-side counting reads. Changing it would reach
--   into both, and Release B's enforcement is OFF and is to stay off.
--
--   Nothing here knows about SUSPENSIONS. This is the match he was sent off
--   in, and nothing else. Bans across matches wait on a policy that has not
--   been approved.

-- ------------------------------------------------- who has been sent off

/**
 * Was this man sent off in this match?
 *
 * Reads the match's own commentary. A red_card event without a playerId --
 * every one recorded before chat 93 -- cannot answer for anybody, and
 * deliberately does not try: guessing by name is how a card lands on the
 * wrong man when two share one.
 */
create or replace function public.sent_off_in(p_match uuid, p_player uuid)
returns boolean
language sql
stable
set search_path to 'public'
as $fn$
  select exists (
    select 1
      from matches m,
           lateral jsonb_array_elements(coalesce(m.commentary, '[]'::jsonb)) e
     where m.id = p_match
       and e ->> 'type' = 'red_card'
       and e ->> 'playerId' = p_player::text
  );
$fn$;

revoke all on function public.sent_off_in(uuid, uuid) from public, anon, authenticated;
grant execute on function public.sent_off_in(uuid, uuid) to service_role;

-- --------------------------------------------------------- make_sub

/**
 * As migration 025 left it, plus two refusals.
 *
 * A man who has been sent off cannot be REPLACED -- he is not on the pitch
 * to come off, and letting a substitute take his place would put the side
 * back to eleven -- and cannot be BROUGHT ON, which needs no explanation.
 *
 * Both raise SENT_OFF so the screen can say which man and why.
 */
create or replace function public.make_sub(p_manager uuid, p_match uuid, p_off uuid, p_on uuid)
returns jsonb language plpgsql set search_path to 'public' as $sub$
declare
  v_club  uuid;
  v_side  text;
  v_m     matches%rowtype;
  v_used  integer;
  v_off   players%rowtype;
  v_on    players%rowtype;
  v_keep  integer;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;
  if v_m.paused_until is null or v_m.paused_until <= now() then
    raise exception 'NOT_PAUSED';
  end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  v_used := coalesce((v_m.subs_used ->> v_side)::integer, 0);
  if v_used >= 5 then raise exception 'NO_SUBS_LEFT'; end if;

  select * into v_off from players where id = p_off and club_id = v_club for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  if v_off.squad_role <> 'Starting XI' then raise exception 'NOT_ON_PITCH'; end if;

  -- he has already left the field; there is nobody there to replace (chat 93)
  if sent_off_in(p_match, p_off) then raise exception 'SENT_OFF'; end if;

  select * into v_on from players where id = p_on and club_id = v_club for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  if v_on.squad_role = 'Starting XI' then raise exception 'ALREADY_ON'; end if;
  if v_on.squad_role = 'Used' then raise exception 'ALREADY_USED'; end if;
  if v_on.squad_role <> 'Bench' then raise exception 'NOT_A_SUBSTITUTE'; end if;

  -- and he certainly cannot come back on (chat 93)
  if sent_off_in(p_match, p_on) then raise exception 'SENT_OFF'; end if;

  -- an injured man cannot be brought on (chat 40). He may well be sitting on
  -- the bench: when the game covers an injury before kickoff it puts the
  -- injured player there and sends a fit one out.
  if coalesce(v_on.injured_for, 0) > 0 then raise exception 'INJURED'; end if;

  select count(*) into v_keep from players
   where club_id = v_club and squad_role = 'Starting XI' and position = 'GK'
     and id <> p_off;
  if v_on.position = 'GK' then v_keep := v_keep + 1; end if;
  if v_keep <> 1 then raise exception 'NEED_ONE_KEEPER'; end if;

  update players set squad_role = 'Starting XI' where id = p_on;
  update players set squad_role = 'Used'        where id = p_off;

  update matches
     set subs_used = coalesce(subs_used, '{}'::jsonb)
                     || jsonb_build_object(v_side, v_used + 1)
   where id = p_match;

  return jsonb_build_object('ok', true, 'on', v_on.name, 'off', v_off.name,
                            'subsLeft', 5 - (v_used + 1), 'side', v_side);
end;
$sub$;

-- ------------------------------------------------------ the queued path

/**
 * A plan cannot be CONFIRMED with a sent-off man in it.
 *
 * Caught here as well as at the flush so the manager is told while he is
 * still looking at the screen, rather than finding out at a stoppage that
 * one of his changes quietly did not happen.
 */
create or replace function public.set_sub_queue(
  p_manager uuid,
  p_match   uuid,
  p_queue   jsonb
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_club uuid;
  v_side text;
  v_m    matches%rowtype;
  v_subs jsonb := coalesce(p_queue -> 'subs', '[]'::jsonb);
  v_one  jsonb;
begin
  select id into v_club from clubs where claimed_by = p_manager;
  if v_club is null then raise exception 'NO_CLUB'; end if;

  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;
  if v_m.status <> 'live' then raise exception 'NOT_LIVE'; end if;

  v_side := case when v_m.home_club_id = v_club then 'home'
                 when v_m.away_club_id = v_club then 'away' end;
  if v_side is null then raise exception 'NOT_YOUR_MATCH'; end if;

  -- five is five, whether made or merely intended
  if jsonb_array_length(v_subs)
     + coalesce((v_m.subs_used ->> v_side)::integer, 0) > 5 then
    raise exception 'NO_SUBS_LEFT';
  end if;

  -- neither end of a queued change may be a man who has been sent off
  for v_one in select * from jsonb_array_elements(v_subs) loop
    if sent_off_in(p_match, (v_one ->> 'off')::uuid)
       or sent_off_in(p_match, (v_one ->> 'on')::uuid) then
      raise exception 'SENT_OFF';
    end if;
  end loop;

  if v_side = 'home' then
    update matches set home_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  else
    update matches set away_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  end if;

  return jsonb_build_object('ok', true, 'side', v_side,
                            'queued', jsonb_array_length(v_subs));
end;
$fn$;

revoke all on function public.set_sub_queue(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.set_sub_queue(uuid, uuid, jsonb) to service_role;

/**
 * And at the whistle, where a man may have been sent off BETWEEN the
 * manager confirming his plan and the stoppage arriving.
 *
 * THIS IS 081'S DEFINITION with one refusal added, NOT 078'S. 079 taught
 * the flush to apply a queued formation and 081 taught it to announce the
 * substitutions it makes; rebuilding this from 078 would have quietly
 * dropped both. The body below was taken from 081 verbatim.
 */
create or replace function public.flush_sub_queue(
  p_match  uuid,
  p_minute integer
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_m      matches%rowtype;
  v_side   text;
  v_club   uuid;
  v_name   text;
  v_queue  jsonb;
  v_subs   jsonb;
  v_arr    jsonb;
  v_one    jsonb;
  v_off    players%rowtype;
  v_on     players%rowtype;
  v_done   jsonb;
  v_failed jsonb;
  v_orders jsonb;
  v_was    jsonb;
  v_used   integer;
  v_keep   integer;
  v_all    boolean;
  v_stop   boolean;
  v_report jsonb := '{}'::jsonb;
  v_pid    text;
  v_slot   text;
  v_moved  integer;
  v_dep    boolean;
  v_held   boolean;
  v_label  text;
  v_why    text;
  v_note   text;
  v_line   jsonb;
  -- the club's name, read once per side: v_name is reused inside the loop for
  -- the man coming on, so it cannot carry the club through it
  v_clubname text;
  -- the substitutions actually made, as commentary lines waiting to be written
  v_say    jsonb;
  v_cm     jsonb;
  v_es     jsonb;
begin
  select * into v_m from matches where id = p_match for update;
  if not found then raise exception 'NO_MATCH'; end if;

  -- a finished match makes no more changes, and says so rather than failing
  if v_m.status <> 'live' then
    update matches set home_queue = '{}'::jsonb, away_queue = '{}'::jsonb
     where id = p_match;
    return jsonb_build_object('ok', true, 'reason', 'NOT_LIVE', 'home', '[]'::jsonb,
                              'away', '[]'::jsonb);
  end if;

  -- the stoppage has to be real
  select exists (
    select 1 from jsonb_array_elements(coalesce(v_m.commentary, '[]'::jsonb)) e
     where (e ->> 'minute')::numeric = p_minute
       and e ->> 'type' in ('foul', 'yellow_card', 'red_card', 'corner', 'offside',
                            'goal', 'own_goal', 'penalty_goal', 'penalty_missed',
                            'half_time')
  ) into v_stop;
  if not v_stop then
    return jsonb_build_object('ok', false, 'reason', 'NO_STOPPAGE', 'minute', p_minute);
  end if;

  foreach v_side in array array['home', 'away'] loop
    v_queue := case when v_side = 'home' then v_m.home_queue else v_m.away_queue end;
    v_subs  := coalesce(v_queue -> 'subs', '[]'::jsonb);
    /**
     * jsonb_typeof, not coalesce. A queue written without an arrangement
     * stores `"orders": null`, and `->` hands back a JSON null, which
     * coalesce does NOT replace -- it only answers to SQL NULL. jsonb_each
     * then raised "cannot call jsonb_each on a non-object", the whole flush
     * rolled back, and no substitution was made at all. Caught by
     * sim/queue-e2e.ts, which queues plans the old way.
     */
    v_arr   := case when jsonb_typeof(v_queue -> 'orders') = 'object'
                    then v_queue -> 'orders' else '{}'::jsonb end;
    v_done  := '[]'::jsonb;
    v_say   := '[]'::jsonb;
    v_failed := '[]'::jsonb;
    v_moved := 0;
    v_held  := false;
    v_dep   := coalesce(v_queue ->> 'formation', '') <> '';

    if jsonb_array_length(v_subs) > 0 then
      v_club := case when v_side = 'home' then v_m.home_club_id else v_m.away_club_id end;
      select name into v_clubname from clubs where id = v_club;
      v_was := coalesce(
        case when v_side = 'home' then v_m.home_orders else v_m.away_orders end,
        '{}'::jsonb);
      v_orders := v_was;

      begin
        for v_one in select * from jsonb_array_elements(v_subs) loop
          v_used := coalesce((select (subs_used ->> v_side)::integer from matches where id = p_match), 0);
          select name into v_name from players where id = (v_one ->> 'on')::uuid;

          if v_used >= 5 then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NO_SUBS_LEFT');
            continue;
          end if;

          -- sent off since the plan was confirmed (chat 93). Dropped on
          -- its own with its reason, exactly as an injury between
          -- queueing and the whistle already is; the others still go on.
          if sent_off_in(p_match, (v_one ->> 'off')::uuid)
             or sent_off_in(p_match, (v_one ->> 'on')::uuid) then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'SENT_OFF');
            continue;
          end if;

          select * into v_off from players
           where id = (v_one ->> 'off')::uuid and club_id = v_club for update;
          if not found or v_off.squad_role <> 'Starting XI' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NOT_ON_PITCH');
            continue;
          end if;

          select * into v_on from players
           where id = (v_one ->> 'on')::uuid and club_id = v_club for update;
          if not found then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NOT_YOURS');
            continue;
          end if;
          if v_on.squad_role = 'Starting XI' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'ALREADY_ON');
            continue;
          end if;
          if v_on.squad_role = 'Used' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'ALREADY_USED');
            continue;
          end if;
          if v_on.squad_role <> 'Bench' then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NOT_A_SUBSTITUTE');
            continue;
          end if;
          if coalesce(v_on.injured_for, 0) > 0 then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'INJURED');
            continue;
          end if;

          select count(*) into v_keep from players
           where club_id = v_club and squad_role = 'Starting XI' and position = 'GK'
             and id <> v_off.id;
          if v_on.position = 'GK' then v_keep := v_keep + 1; end if;
          if v_keep <> 1 then
            v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'name', v_name, 'why', 'NEED_ONE_KEEPER');
            continue;
          end if;

          update players set squad_role = 'Starting XI' where id = v_on.id;
          update players set squad_role = 'Used'        where id = v_off.id;
          update matches
             set subs_used = coalesce(subs_used, '{}'::jsonb)
                             || jsonb_build_object(v_side, v_used + 1)
           where id = p_match;

          -- the man coming on stands where the plan wanted him
          if coalesce(v_one ->> 'slot', '') <> ''
             and (v_one ->> 'slot') <> v_on.position then
            v_orders := v_orders || jsonb_build_object(
              v_on.id::text,
              coalesce(v_orders -> v_on.id::text, '{}'::jsonb)
                || jsonb_build_object('plays', v_one ->> 'slot'));
          end if;

          v_done := v_done || jsonb_build_object(
            'off', v_off.name, 'on', v_on.name, 'slot', v_one ->> 'slot');

          -- the same words the immediate path uses, so the two are
          -- indistinguishable on screen
          v_say := v_say || jsonb_build_object(
            'team', v_side, 'type', 'substitution', 'minute', p_minute,
            'player', null,
            'commentary', v_clubname || ' — ' || v_on.name || ' on for ' || v_off.name);
        end loop;

        /**
         * AND THE OTHER TEN MOVE TOO. This is the point of the change: every
         * man the manager placed gets his slot written, not just the ones who
         * walked on, so the eleven stands in the shape the label claims.
         *
         * Only men who are ON THE PITCH once the substitutions are done, so a
         * stale entry for somebody who came off is ignored rather than
         * resurrecting him. A man asked to stand where he already stands is
         * left alone, exactly as ordersFor() does for an immediate change: an
         * order is a thing that MOVES somebody.
         */
        if v_dep and jsonb_array_length(v_failed) = 0 then
          for v_pid, v_slot in select key, value #>> '{}' from jsonb_each(v_arr) loop
            select * into v_on from players
             where id = v_pid::uuid and club_id = v_club and squad_role = 'Starting XI';
            if found and v_slot <> coalesce(v_orders #>> array[v_pid, 'plays'], v_on.plays, v_on.position) then
              v_orders := v_orders || jsonb_build_object(
                v_pid,
                coalesce(v_orders -> v_pid, '{}'::jsonb)
                  || jsonb_build_object('plays', v_slot));
              v_moved := v_moved + 1;
            end if;
          end loop;
        end if;

        -- a dependent plan that cannot be made whole is not made at all
        if v_dep and jsonb_array_length(v_failed) > 0 then
          raise exception using errcode = 'P0001', message = 'PLAN_HELD';
        end if;

      exception when sqlstate 'P0001' then
        -- every player and match row touched above is rolled back here.
        -- plpgsql variables are not transactional, so v_failed survives.
        v_held   := true;
        v_done   := '[]'::jsonb;
        -- nothing was made, so nothing is announced
        v_say    := '[]'::jsonb;
        v_orders := v_was;
        v_moved  := 0;
      end;

      v_all := (not v_held) and jsonb_array_length(v_failed) = 0;

      if v_side = 'home' then
        update matches
           set home_orders = v_orders,
               home_queue  = '{}'::jsonb,
               home_formation = case
                 when v_all and coalesce(v_queue ->> 'formation', '') <> ''
                   then v_queue ->> 'formation'
                 else home_formation end
         where id = p_match;
      else
        update matches
           set away_orders = v_orders,
               away_queue  = '{}'::jsonb,
               away_formation = case
                 when v_all and coalesce(v_queue ->> 'formation', '') <> ''
                   then v_queue ->> 'formation'
                 else away_formation end
         where id = p_match;
      end if;

      /**
       * WHAT ACTUALLY HAPPENED, SAID OUT LOUD.
       *
       * Before the note about what did NOT happen, because that is the order
       * they occurred in and the order he will read them.
       *
       * The match row is re-read rather than using v_m: the substitutions
       * above have written to it, and a line must be checked against what is
       * there NOW. A line already present -- same minute, same words -- is
       * dropped, so a second call to this function cannot say it twice.
       */
      if jsonb_array_length(v_say) > 0 then
        select commentary, engine_state into v_cm, v_es
          from matches where id = p_match;

        select coalesce(jsonb_agg(e), '[]'::jsonb)
          into v_say
          from jsonb_array_elements(v_say) e
         where not exists (
           select 1
             from jsonb_array_elements(
                    coalesce(v_cm, '[]'::jsonb)
                    || case when jsonb_typeof(v_es -> 'events') = 'array'
                            then v_es -> 'events' else '[]'::jsonb end) x
            where x ->> 'type' = 'substitution'
              and x ->> 'commentary' = e ->> 'commentary'
              and jsonb_typeof(x -> 'minute') = 'number'
              and (x ->> 'minute')::numeric = p_minute);
      end if;

      if jsonb_array_length(v_say) > 0 then
        update matches
           set commentary = coalesce(commentary, '[]'::jsonb) || v_say,
               engine_state = case
                 when jsonb_typeof(engine_state -> 'events') = 'array'
                   then jsonb_set(engine_state, '{events}',
                                  (engine_state -> 'events') || v_say)
                 else engine_state end
         where id = p_match;
      end if;

      /**
       * THE NOTIFICATION. Only when the outcome is not what he confirmed.
       */
      if jsonb_array_length(v_failed) > 0 then
        select string_agg(
                 coalesce(f ->> 'name', 'a substitute') || ' (' ||
                 case f ->> 'why'
                   when 'INJURED' then 'injured'
                   when 'ALREADY_USED' then 'already used'
                   when 'ALREADY_ON' then 'already on'
                   when 'NOT_ON_PITCH' then 'the man coming off is not on the pitch'
                   when 'NOT_A_SUBSTITUTE' then 'not among the substitutes'
                   when 'NEED_ONE_KEEPER' then 'it would leave the wrong number of keepers'
                   when 'NO_SUBS_LEFT' then 'no substitutions left'
                   else lower(replace(f ->> 'why', '_', ' '))
                 end || ')', ', ')
          into v_why
          from jsonb_array_elements(v_failed) f;

        select name into v_name from clubs where id = v_club;
        v_label := coalesce(
          case when v_side = 'home' then
            (select home_formation from matches where id = p_match)
          else
            (select away_formation from matches where id = p_match)
          end, 'the shape you started with');

        if v_held then
          v_note := v_name || ' — your ' || (v_queue ->> 'formation')
            || ' was not made: ' || v_why
            || '. No substitutions were made, so nothing is half-done. You are still playing '
            || v_label || '.';
        else
          v_note := v_name || ' — ' || jsonb_array_length(v_done)::text || ' of '
            || jsonb_array_length(v_subs)::text || ' changes made. Not made: ' || v_why
            || '. You are playing ' || v_label || '.';
        end if;

        v_line := jsonb_build_object(
          'team', v_side, 'type', 'tactic', 'minute', p_minute,
          'player', null, 'commentary', v_note);

        /**
         * Into BOTH records. save_advance rewrites commentary from the
         * engine's state each time it plays, so a line written only to
         * commentary is gone at the next minute.
         */
        update matches
           set commentary = coalesce(commentary, '[]'::jsonb) || v_line,
               engine_state = case
                 when jsonb_typeof(engine_state -> 'events') = 'array'
                   then jsonb_set(engine_state, '{events}',
                                  (engine_state -> 'events') || v_line)
                 else engine_state end
         where id = p_match;
      end if;
    end if;

    v_report := v_report || jsonb_build_object(
      v_side, jsonb_build_object('made', v_done, 'failed', v_failed,
                                 'moved', v_moved, 'held', v_held,
                                 'told', coalesce(v_note, null)));
    v_note := null;
  end loop;

  return jsonb_build_object('ok', true, 'minute', p_minute) || v_report;
end;
$fn$;

revoke all on function public.flush_sub_queue(uuid, integer) from public, anon, authenticated;
grant execute on function public.flush_sub_queue(uuid, integer) to service_role;

-- ------------------------------------------------------------ the way back
--
-- RECONSTRUCTED, NOT CAPTURED. The exact pre-change capture of the bench's
-- own definitions was written to .089-bench/before.sql and then OVERWRITTEN
-- by the 090 run, which used the same fixed folder. No exact record of what
-- the bench held before 089 exists any more.
--
-- What follows is therefore a RECONSTRUCTION from this repository's
-- migrations: a claim about what the bench SHOULD have held, not evidence of
-- what it DID hold. Had the bench drifted from the migrations -- the very
-- thing the production audit exists to measure -- this would restore the
-- repository's version rather than the bench's.
--
--   re-run 025's make_sub, and 078/079/081's set_sub_queue and
--   flush_sub_queue, to drop the three refusals, then:
--
--   drop function if exists public.sent_off_in(uuid, uuid);
--
-- Nothing here STORES anything, so reverting loses no data: the dismissals it
-- reads were already in the commentary and stay there. That is a separate
-- point from the definitions above, which are reconstructed.
