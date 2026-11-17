-- live-ai-offers-round.sql
--
-- ai_offers_round(integer) AS IT WAS CAPTURED ON 11 NOVEMBER 2026, from the
-- production function inventory of wsqkmdopnqsipteswngx. It is produced by no
-- migration: until that audit, the only copy of this body was the live
-- database. Copied here from
-- club-empire-rpc-grants/FUNCTION-AUDIT-2026-11-11-production-only.sql so that
-- a harness can run it, exactly as sim/live-complete-offer.sql does for
-- complete_offer.
--
-- COMPARED AGAINST PRODUCTION ON 17 NOVEMBER 2026, and identical.
--
-- Ola read the live definition out of the Supabase SQL editor on
-- wsqkmdopnqsipteswngx and it is the same text as this one: 2,048 characters,
-- 56 lines, byte for byte with LF endings, no difference of any kind -- not
-- formatting, not whitespace. So this file is the live body, not merely a
-- record of an older one, and the measurements made against it hold for what
-- is running today.
--
-- The md5 shown beside that reading (3fddf0cc...) is not the md5 of this
-- text under any rendering -- LF 83c629f5850f6ee3fb2c6d7581e60693, CRLF
-- e2ee071d803a6fa16258ad9b2e93edf9, prosrc alone a4b66b0a... -- so that
-- column was computed over something other than pg_get_functiondef's output.
-- It is the TEXT that was compared here, not a fingerprint: a hash that
-- disagrees while every byte agrees tells you about the hash.
--
-- A later hand edit in the SQL editor would make this a historical capture
-- again, which is what the check in sim/ai-offers-round.ts is for.
--
-- WHY IT IS HERE. Migration 108 puts a before-insert trigger on `offers`
-- which, for an UNMANAGED buyer, returns null and drops that row. What that
-- does to this loop is a question about THIS body, and it is now answerable
-- by running it rather than by reasoning about it.

CREATE OR REPLACE FUNCTION public.ai_offers_round(p_max integer DEFAULT 3)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_made integer := 0;
  v_row  record;
  v_fee  integer;
begin
  if not transfer_window_open() then
    return jsonb_build_object('ok', true, 'made', 0, 'why', 'window shut');
  end if;

  for v_row in
    select p.id as player_id, p.overall_rating, p.age, p.position,
           p.club_id as seller_id, ai.id as buyer_id
      from players p
      join clubs seller on seller.id = p.club_id and seller.claimed_by is not null
      join league_clubs slc on slc.club_id = seller.id
      join league_clubs blc on blc.league_id = slc.league_id
      join clubs ai on ai.id = blc.club_id and ai.claimed_by is null
     where p.squad_role <> 'Starting XI'
       and coalesce(p.injured_for, 0) = 0
       and coalesce(p.no_fee, false) = false
       and (select count(1) from players x where x.club_id = seller.id) > 19
       and not exists (
         select 1 from offers o
          where o.player_id = p.id and o.status in ('pending', 'countered')
            and o.expires_at > now()
       )
       and not exists (
         select 1 from offers o2
          where o2.to_club_id = seller.id and o2.created_at > now() - interval '20 hours'
            and o2.from_club_id in (select id from clubs where claimed_by is null)
       )
       and not exists (
         select 1 from matches m
          where m.status = 'live'
            and (m.home_club_id in (seller.id, ai.id) or m.away_club_id in (seller.id, ai.id))
       )
     order by random()
     limit p_max
  loop
    v_fee := round(player_price(v_row.overall_rating, v_row.age) * (1.05 + random() * 0.2))::int;

    insert into offers (player_id, from_club_id, to_club_id, fee, message)
    values (v_row.player_id, v_row.buyer_id, v_row.seller_id, v_fee,
            'We would like to take him off your hands.');

    v_made := v_made + 1;
  end loop;

  return jsonb_build_object('ok', true, 'made', v_made);
end;
$function$;
