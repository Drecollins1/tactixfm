const fs=require("fs");
const p="supabase/migrations/066_a_sale_must_not_leave_ten_men.sql";
let s=fs.readFileSync(p,"utf8").replace(/\r\n/g,"\n");
const old = `    if coalesce(v_p.squad_role, 'Reserve') = 'Starting XI' then
      update players set squad_role = 'Starting XI'
       where id = (
         select id from players
          where club_id = v_seller.id
            and squad_role = 'Bench'
            and coalesce(injured_for, 0) = 0
          order by case when position_line(position) = position_line(v_p.position)
                        then 0 else 1 end,
                   overall_rating desc
          limit 1
       );
    end if;`;
if(!s.includes(old)) throw new Error("backfill not found");
const neu = `    if coalesce(v_p.squad_role, 'Reserve') = 'Starting XI' then
      if v_p.position = 'GK' then
        /**
         * A KEEPER IS REPLACED BY A KEEPER, from wherever one is.
         *
         * Checked against all fifteen managed squads: of 165 possible
         * sales, the only one that left an illegal side was selling the
         * goalkeeper, because MC Aribisala has no fit keeper among its
         * substitutes and the rule below would have promoted a CDM --
         * eleven men and nobody in goal. So a keeper is looked for on
         * the bench first and in the reserves after, which is the one
         * case worth crossing that line for.
         */
        update players set squad_role = 'Starting XI'
         where id = (
           select id from players
            where club_id = v_seller.id
              and position = 'GK'
              and squad_role <> 'Starting XI'
              and coalesce(injured_for, 0) = 0
            order by case when squad_role = 'Bench' then 0 else 1 end,
                     overall_rating desc
            limit 1
         );
      else
        update players set squad_role = 'Starting XI'
         where id = (
           select id from players
            where club_id = v_seller.id
              and squad_role = 'Bench'
              and coalesce(injured_for, 0) = 0
            order by case when position_line(position) = position_line(v_p.position)
                          then 0 else 1 end,
                     overall_rating desc
            limit 1
         );
      end if;
    end if;`;
s=s.replace(old,neu);
fs.writeFileSync(p,s);
console.log("066: keeper handled separately");
