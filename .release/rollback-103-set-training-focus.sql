-- wsqkmdopnqsipteswngx as it was at 2026-11-13T22:20:00.212483+00:00
--
-- CAPTURED, NOT RECONSTRUCTED. Every definition below was read out of
-- pg_proc on that project, with the grants that were on it. Running
-- this file puts those functions back exactly as they were found.
--
-- It does NOT undo columns, tables or data: see the rollback section
-- of each migration for those.

-- ONE FUNCTION ONLY, cut from wsqkmdopnqsipteswngx-academy-before.sql.
--
-- 103 changes apply_ageing and set_training_focus and NOTHING ELSE. The
-- combined capture also holds apply_rollover and replace_squad, which this
-- release does not touch: running the combined file would restore them too,
-- which is how a rollback turns into its own incident. Run this file.
--
-- ----------------------------------------------------------------
-- set_training_focus(uuid,uuid,boolean)
-- owner postgres · security invoker · acl {postgres=X/postgres,service_role=X/postgres}
CREATE OR REPLACE FUNCTION public.set_training_focus(p_manager uuid, p_player uuid, p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_club  clubs%rowtype;
  v_used  integer;
  v_level integer;
begin
  select * into v_club from clubs where claimed_by = p_manager for update;
  if not found then raise exception 'NO_CLUB'; end if;

  perform 1 from players where id = p_player and club_id = v_club.id;
  if not found then raise exception 'NOT_YOURS'; end if;

  v_level := coalesce(v_club.training_facilities_level, 1);
  if p_on then
    select count(*) into v_used from players
     where club_id = v_club.id and training_focus and id <> p_player;
    if v_used >= v_level then raise exception 'FOCUS_FULL'; end if;
  end if;

  update players set training_focus = p_on where id = p_player;

  select count(*) into v_used from players where club_id = v_club.id and training_focus;
  return jsonb_build_object('ok', true, 'focus', p_on, 'used', v_used, 'slots', v_level);
end;
$function$
;

revoke all on function set_training_focus(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function set_training_focus(uuid,uuid,boolean) to service_role;
