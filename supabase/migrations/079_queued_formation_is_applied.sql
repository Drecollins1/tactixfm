/**
 * Tactix FM — a queued shape that actually goes on
 *
 * NOT APPLIED TO PRODUCTION. Bench only until Ola approves.
 * Project to run it against when he does: wsqkmdopnqsipteswngx.
 *
 * ---------------------------------------------------------------- the fault
 *
 * Maiduguri FC v Da Newbreed FC, round 10, 3 November 2026. The manager
 * confirmed a 5-3-2 with substitutions. At the whistle his screen read:
 *
 *     Shape             5-3-2      <- matches.away_formation
 *     On the pitch now  4-4-2      <- shapeFor(), which counts the real lines
 *
 * Both were right. 078's flush wrote the shape's NAME, and a `plays` slot for
 * each man COMING ON, and nothing else. The ten already on the pitch were
 * never told to move. So the centre-back the plan traded for a striker left
 * the back four a man short, nobody dropped in behind, and the side played a
 * 4-4-2 under a 5-3-2 label for the rest of the match.
 *
 * ---------------------------------------------------------------- the change
 *
 * The queue now carries `orders` -- the whole arrangement the manager
 * confirmed, his own two-tap swaps included -- and this function APPLIES it,
 * in the same transaction as the substitutions and the label.
 *
 * STORED, NOT RECALCULATED. Ola: "Don't recalculate a different arrangement
 * that overrides my manual choices." Nothing here works out where anyone
 * should stand. It writes down what he already decided.
 *
 * ATOMIC. This runs as one plpgsql transaction and already takes `for update`
 * on the match row. Substitutions, the shape and every man's position commit
 * together or not at all -- so a side can never be left with the changes made
 * and the shape they were made for missing, which is what happened above.
 * Doing it from the application afterwards would have been a SECOND round
 * trip, and a crash between the two would reproduce the very fault.
 *
 * WHAT IS NOT CHANGED. Every rule 078 enforces is here untouched: on the
 * pitch, on the bench, not already used, not injured, exactly one keeper
 * standing, never a sixth, the stoppage taken from the match's own
 * commentary, pause_requests neither read nor written, and the queue cleared
 * in the same breath so two watchers produce one set of changes between them.
 * The "whole or not at all" rule for the shape is also unchanged: if any
 * queued substitution is dropped, the shape and the arrangement are both held
 * back, because a shape built round a man who never arrived is not the shape
 * that was confirmed.
 *
 * ---------------------------------------------------------------- rollback
 *
 *   -- restores 078's version; the queue's `orders` key is then ignored,
 *   -- which is exactly the old behaviour and harms nothing already stored.
 *   (re-run 078_substitutions_at_a_stoppage.sql)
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
  v_queue  jsonb;
  v_subs   jsonb;
  v_arr    jsonb;
  v_one    jsonb;
  v_off    players%rowtype;
  v_on     players%rowtype;
  v_done   jsonb;
  v_failed jsonb;
  v_orders jsonb;
  v_used   integer;
  v_keep   integer;
  v_made   integer;
  v_all    boolean;
  v_stop   boolean;
  v_report jsonb := '{}'::jsonb;
  v_pid    text;
  v_slot   text;
  v_moved  integer;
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
    v_failed := '[]'::jsonb;
    v_moved := 0;

    if jsonb_array_length(v_subs) > 0 then
      v_club := case when v_side = 'home' then v_m.home_club_id else v_m.away_club_id end;
      v_orders := coalesce(
        case when v_side = 'home' then v_m.home_orders else v_m.away_orders end,
        '{}'::jsonb);

      for v_one in select * from jsonb_array_elements(v_subs) loop
        v_used := coalesce((select (subs_used ->> v_side)::integer from matches where id = p_match), 0);

        if v_used >= 5 then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NO_SUBS_LEFT');
          continue;
        end if;

        select * into v_off from players
         where id = (v_one ->> 'off')::uuid and club_id = v_club for update;
        if not found or v_off.squad_role <> 'Starting XI' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NOT_ON_PITCH');
          continue;
        end if;

        select * into v_on from players
         where id = (v_one ->> 'on')::uuid and club_id = v_club for update;
        if not found then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NOT_YOURS');
          continue;
        end if;
        if v_on.squad_role = 'Starting XI' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'ALREADY_ON');
          continue;
        end if;
        if v_on.squad_role = 'Used' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'ALREADY_USED');
          continue;
        end if;
        if v_on.squad_role <> 'Bench' then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NOT_A_SUBSTITUTE');
          continue;
        end if;
        if coalesce(v_on.injured_for, 0) > 0 then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'INJURED');
          continue;
        end if;

        select count(*) into v_keep from players
         where club_id = v_club and squad_role = 'Starting XI' and position = 'GK'
           and id <> v_off.id;
        if v_on.position = 'GK' then v_keep := v_keep + 1; end if;
        if v_keep <> 1 then
          v_failed := v_failed || jsonb_build_object('on', v_one -> 'on', 'why', 'NEED_ONE_KEEPER');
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
      end loop;

      v_made := jsonb_array_length(v_done);
      v_all  := jsonb_array_length(v_failed) = 0;

      /**
       * AND THE OTHER TEN MOVE TOO (079).
       *
       * This is the whole point of the change. Every man the manager placed
       * gets his slot written, not just the ones who walked on, so the eleven
       * stands in the shape the label claims.
       *
       * Only men who are ON THE PITCH once the substitutions are done, so a
       * stale entry for somebody who came off is ignored rather than
       * resurrecting him. A man asked to stand where he already stands is
       * left alone, exactly as ordersFor() does for an immediate change: an
       * order is a thing that MOVES somebody.
       *
       * Guarded by v_all with the shape itself: whole or not at all.
       */
      if v_all and coalesce(v_queue ->> 'formation', '') <> '' then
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

      -- whole or not at all: a shape built round a man who never arrived
      -- is not the shape that was confirmed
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
    end if;

    v_report := v_report || jsonb_build_object(
      v_side, jsonb_build_object('made', v_done, 'failed', v_failed, 'moved', v_moved));
  end loop;

  return jsonb_build_object('ok', true, 'minute', p_minute) || v_report;
end;
$fn$;
