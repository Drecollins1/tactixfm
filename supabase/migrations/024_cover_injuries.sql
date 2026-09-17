-- 024_cover_injuries.sql
--
-- Club Empire: an injured player does not play (chat 40).
-- Run in the Supabase SQL Editor on 17 September 2026.
-- This file is a RECORD of what is in the database.
--
-- Migration 023 made players tire and get hurt. Nothing stopped an injured man
-- taking the field, which is both wrong and the thing Ola chose to protect a
-- manager from: he wanted a side that still functions for someone who is at
-- work all day, not one broken by an injury he never saw.
--
-- WHEN: two minutes before kickoff, called by the scheduler, and again for any
-- match already due as a backstop. The manager gets the two hours between
-- matches to sort it himself and still sees the corrected side before it
-- plays.
--
-- WHO COMES IN: the best fit on the bench -- his own position first, then his
-- own line, then anyone -- with rating multiplied by freshness, so a fit man
-- is preferred to a better one who has played all week. An injured substitute
-- is never chosen.
--
-- A keeper can only be replaced by a keeper, EXCEPT when there is no fit
-- keeper at all: then the best outfielder goes in goal, because that beats ten
-- men, and carrying one keeper is the manager's own choice.
--
-- Tested on a local Postgres: an injured centre back was replaced by the fit
-- substitute rather than a higher-rated tired one or an injured one; an
-- injured keeper by the spare keeper; and with no fit keeper a midfielder went
-- in goal with the XI still at eleven.

create or replace function public.cover_injuries(p_club uuid) returns jsonb
language plpgsql set search_path to 'public' as $cov$
declare
  v_out    players%rowtype;
  v_in     uuid;
  v_done   jsonb := '[]'::jsonb;
  v_name   text;
begin
  for v_out in
    select * from players
     where club_id = p_club and squad_role = 'Starting XI' and coalesce(injured_for, 0) > 0
     order by case when position = 'GK' then 0 else 1 end, overall_rating desc
  loop
    select id into v_in
      from players
     where club_id = p_club
       and squad_role = 'Bench'
       and coalesce(injured_for, 0) = 0
       and (v_out.position <> 'GK' or position = 'GK')
     order by
       case when position = v_out.position then 0
            when (position in ('CB','LB','RB','LWB','RWB')) = (v_out.position in ('CB','LB','RB','LWB','RWB'))
             and (position in ('CDM','CM','CAM','LM','RM')) = (v_out.position in ('CDM','CM','CAM','LM','RM'))
             and (position in ('ST','CF','LW','RW')) = (v_out.position in ('ST','CF','LW','RW'))
            then 1
            else 2 end,
       (overall_rating * freshness) desc
     limit 1;

    if v_in is null and v_out.position = 'GK' then
      select id into v_in
        from players
       where club_id = p_club and squad_role = 'Bench' and coalesce(injured_for, 0) = 0
       order by (overall_rating * freshness) desc
       limit 1;
    end if;

    exit when v_in is null;

    update players set squad_role = 'Bench'        where id = v_out.id;
    update players set squad_role = 'Starting XI'  where id = v_in;

    select name into v_name from players where id = v_in;
    v_done := v_done || jsonb_build_object('off', v_out.name, 'on', v_name, 'position', v_out.position);
    v_in := null;
  end loop;

  return jsonb_build_object('ok', true, 'changes', v_done);
end;
$cov$;

revoke all on function public.cover_injuries(uuid) from public, anon, authenticated;
grant execute on function public.cover_injuries(uuid) to service_role;
