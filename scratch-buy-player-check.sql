-- Tactix FM — does production let a short squad still sign? (chat 60)
--
-- WHO RUNS IT: Ola.
-- WHERE:       the PRODUCTION Supabase project (wsqkmdopnqsipteswngx),
--              SQL editor.
-- WHAT IT DOES: reads two function definitions. It is READ-ONLY -- no
--              insert, update, delete, grant or DDL of any kind.
--
-- WHY. The retirement policy stops the rollover topping a human squad back
-- up, so clubs will sit below the eighteen-player floor. If buy_player
-- refused a club under eighteen the way sell_player refuses one AT
-- eighteen, a manager who lost four players could never rebuild and the
-- policy would be a trap. I verified the bench; I cannot read production,
-- and a hand-edited function there would not show in the migrations.

select p.proname as function_name,
       coalesce(
         (select string_agg(m[1], '   ' order by m[1])
            from regexp_matches(pg_get_functiondef(p.oid),
                                'v_size\s*[<>=]+\s*\d+', 'g') as m),
         '(no squad-size bound found)'
       ) as squad_size_bounds
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('buy_player', 'sell_player')
 order by p.proname;

-- EXPECTED
--
--   function_name | squad_size_bounds
--   --------------+-------------------
--   buy_player    | v_size >= 28
--   sell_player   | v_size <= 18
--
-- buy_player must bound only the TOP. That asymmetry is the whole recovery
-- path: a manager can buy all the way down and cannot sell himself deeper.
--
-- IF buy_player SHOWS A LOWER BOUND as well -- anything like `v_size <= 18`
-- or `v_size < 18` -- then clubs below the floor cannot sign replacements,
-- and the retirement change must NOT ship until that is fixed.
