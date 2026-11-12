-- wsqkmdopnqsipteswngx as it was at 2026-11-12T11:22:50.441472+00:00
--
-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of
-- pg_proc on that project, with the grants that were on it. Running
-- this file puts those functions back exactly as they were found.
--
-- It does NOT undo columns, tables or data: see the rollback section
-- of each migration for those.

-- ----------------------------------------------------------------
-- flush_sub_queue(uuid,integer)
-- owner postgres · security definer · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.flush_sub_queue(p_match uuid, p_minute integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

revoke all on function flush_sub_queue(uuid,integer) from public, anon, authenticated;
grant execute on function flush_sub_queue(uuid,integer) to service_role;

-- ----------------------------------------------------------------
-- make_sub(uuid,uuid,uuid,uuid)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.make_sub(p_manager uuid, p_match uuid, p_off uuid, p_on uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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

  select * into v_on from players where id = p_on and club_id = v_club for update;
  if not found then raise exception 'NOT_YOURS'; end if;
  if v_on.squad_role = 'Starting XI' then raise exception 'ALREADY_ON'; end if;
  if v_on.squad_role = 'Used' then raise exception 'ALREADY_USED'; end if;
  if v_on.squad_role <> 'Bench' then raise exception 'NOT_A_SUBSTITUTE'; end if;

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
$function$
;

revoke all on function make_sub(uuid,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function make_sub(uuid,uuid,uuid,uuid) to service_role;

-- ----------------------------------------------------------------
-- set_lineup(uuid,uuid[],uuid[])
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_count integer;
  v_n     integer;
begin
  -- exactly 11, no repeats
  if coalesce(array_length(p_xi, 1), 0) <> 11
     or (select count(distinct x) from unnest(p_xi) as x) <> 11 then
    raise exception 'BAD_LINEUP: the Starting XI must be 11 different players';
  end if;

  -- all 11 must belong to this club
  select count(*) into v_count from players where club_id = p_club_id and id = any(p_xi);
  if v_count <> 11 then
    raise exception 'BAD_LINEUP: a Starting XI player is not in this club';
  end if;

  -- exactly one goalkeeper
  select count(*) into v_count from players
   where club_id = p_club_id and id = any(p_xi) and position = 'GK';
  if v_count <> 1 then
    raise exception 'BAD_LINEUP: the Starting XI needs exactly one goalkeeper';
  end if;

  -- bench: at most 7, all in this club, none also in the XI
  if coalesce(array_length(p_bench, 1), 0) > 7
     or exists (select 1 from unnest(p_bench) as b where b = any(p_xi)) then
    raise exception 'BAD_LINEUP: bad bench';
  end if;

  select count(*) into v_count from players where club_id = p_club_id and id = any(p_bench);
  if v_count <> coalesce(array_length(p_bench, 1), 0) then
    raise exception 'BAD_LINEUP: a bench player is not in this club';
  end if;

  -- one statement: every player's role changes together or not at all
  update players
     set squad_role = case
                        when id = any(p_xi)    then 'Starting XI'
                        when id = any(p_bench) then 'Bench'
                        else 'Reserve'
                      end
   where club_id = p_club_id;
  get diagnostics v_n = row_count;

  return v_n;
end;
$function$
;

revoke all on function set_lineup(uuid,uuid[],uuid[]) from public, anon, authenticated;
grant execute on function set_lineup(uuid,uuid[],uuid[]) to service_role;

-- ----------------------------------------------------------------
-- set_sub_queue(uuid,uuid,jsonb)
-- owner postgres · security definer · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_sub_queue(p_manager uuid, p_match uuid, p_queue jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_club uuid;
  v_side text;
  v_m    matches%rowtype;
  v_subs jsonb := coalesce(p_queue -> 'subs', '[]'::jsonb);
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

  if v_side = 'home' then
    update matches set home_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  else
    update matches set away_queue = coalesce(p_queue, '{}'::jsonb) where id = p_match;
  end if;

  return jsonb_build_object('ok', true, 'side', v_side,
                            'queued', jsonb_array_length(v_subs));
end;
$function$
;

revoke all on function set_sub_queue(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function set_sub_queue(uuid,uuid,jsonb) to service_role;
