-- What rounding to the whole coin changes, against rounding to ten.
-- READ-ONLY. Run on the bench; the shape of the answer is the formula's,
-- not the bench's, because it is computed over every rating and age a
-- player can have as well as over the squads that exist.
with
raw as (
  select t.tier, p.overall_rating as r, p.age as a,
         public.wage_base() * public.wage_tier_mult(t.tier)
           * public.player_price(p.overall_rating, p.age)::numeric
           / public.player_price(public.wage_tier_avg(t.tier), 26)::numeric
             as exact
    from players p
    cross join (values ('Bronze'),('Silver'),('Gold'),('Platinum'),('Elite'))
                 as t(tier)
   where p.club_id is not null and p.academy_club_id is null
),
sides as (
  select tier, exact,
         greatest(0, round(exact))::int                as coin,
         greatest(0, (round(exact / 10) * 10))::int    as ten
    from raw
)
select tier,
       count(*)                                        as players,
       sum(coin)                                       as bill_whole_coin,
       sum(ten)                                        as bill_to_ten,
       sum(ten) - sum(coin)                            as difference,
       round(100.0 * (sum(ten) - sum(coin)) / nullif(sum(coin), 0), 2)
                                                       as pct,
       round(avg(abs(ten - coin)), 2)                  as avg_abs_per_player,
       max(abs(ten - coin))                            as worst_per_player
  from sides
 group by tier
 order by case tier when 'Bronze' then 1 when 'Silver' then 2
                    when 'Gold' then 3 when 'Platinum' then 4 else 5 end;
