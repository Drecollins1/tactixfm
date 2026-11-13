-- ============================================================================
--  104  A BOY IN AN ACADEMY IS NOT ON SHOW
-- ============================================================================
--
--  WHAT THIS IS FOR. 103 keeps a prospect out of the GAME's reach: he is in
--  no squad count, on no market, in no sell list, invisible to buy_player, to
--  make_offer and to ai_offers_round. None of that stops anybody READING his
--  row. With the publishable key -- the one in every browser -- a select on
--  `players` returned all 3,880 rows of production on 13 November 2026.
--
--  OWNERSHIP CHECKS PROTECT ACTIONS, NOT VISIBILITY, and that distinction is
--  the whole reason this file is separate from 103. promote_prospect and
--  release_prospect find the manager's club by `claimed_by` themselves and
--  raise NOT_YOURS otherwise; the route never accepts a club id. Nobody can
--  ACT on another club's academy. Everybody can read it.
--
--  WHY RESTRICTIVE AND NOT PERMISSIVE, which is the one thing that had to be
--  measured rather than reasoned about. Captured from production on
--  14 November 2026:
--
--      players: rls_enabled = true, rls_forced = false
--      policy : "public read players"  PERMISSIVE  select  to PUBLIC
--               using (true)
--
--  PERMISSIVE POLICIES ARE OR-ED TOGETHER. A second permissive policy saying
--  `using (academy_club_id is null)` would therefore hide NOTHING: a row need
--  satisfy only one of them, and `true` is satisfied by everything. A
--  RESTRICTIVE policy is AND-ed instead, so it removes rows that the
--  permissive one would have allowed. Demonstrated on the bench in
--  sim/academy-privacy.ts -- the permissive form hid nothing and the
--  restrictive form hid the prospect, with the graduate and every ordinary
--  player still public.
--
--  THE PREDICATE IS CURRENT MEMBERSHIP, not origin. `academy_club_id is
--  null` and nothing else. `from_academy` records where a man CAME FROM, is
--  kept for the resale rule, and is never read here: a graduate is public
--  because his academy_club_id was cleared when he was promoted.
--
--  WHO IT APPLIES TO. anon and authenticated -- the two roles that reach this
--  table through PostgREST. service_role, which every API route uses, is not
--  named and is unaffected, which is why an owner still gets his own academy
--  through /api/academy. The existing "public read players" policy is NOT
--  touched, renamed or replaced.
--
--  WHAT THIS DOES NOT DO, said because the capture turned it up and somebody
--  will read this file looking for it. anon and authenticated hold INSERT,
--  UPDATE, DELETE and TRUNCATE grants on `players` on production. They are
--  inert: RLS is on and there is no policy for any of those commands, so
--  Postgres denies them. This migration does not change that either way. It
--  was a bounded check of academy access, not a security clearance of the
--  table, and tidying those grants is a separate decision.
--
--  ORDER. This cannot be applied before 103, because the predicate names a
--  column 103 creates. It must be applied before the APPLICATION is deployed,
--  because the application is the only thing that can create a prospect --
--  intake is built by lib/ageing.ts at a rollover and by nothing else -- so
--  installing it first means no prospect ever exists unprotected.
--
--  ROLLBACK, AND WHAT IT COSTS:
--
--      drop policy if exists academy_is_private on public.players;
--
--  One statement, and "public read players" is untouched by it. But dropping
--  this policy RE-EXPOSES EVERY PROSPECT THAT EXISTS AT THAT MOMENT. On the
--  day of release that is none. After the first rollover it is a decision to
--  give up the protection, and it should be taken deliberately and said out
--  loud -- not reached for because something unrelated looked wrong. An
--  application rollback does NOT need it: the policy is harmless to an older
--  application, which never reads players as anon or authenticated anyway.
--
--  PRIVACY SURVIVES A FUNCTION ROLLBACK TOO, and that is worth saying because
--  the first draft of this file got it wrong. 103's rollback restores
--  apply_ageing and set_training_focus from the capture, drops
--  promote_prospect and release_prospect, and LEAVES THE FOUR COLUMNS --
--  they are additive and defaulted, and dropping them would take any row
--  written since with them. academy_club_id therefore survives, this policy's
--  predicate still resolves, and any prospects that exist stay hidden
--  throughout. Nothing about rolling the functions back requires touching
--  this policy.
--
--  Dropping academy_club_id WOULD require dropping this policy first, since a
--  policy cannot name a column that is going. Column removal is not part of
--  the proposed rollback, so that order does not arise.
-- ============================================================================

create policy academy_is_private on public.players
  as restrictive for select to anon, authenticated
  using (academy_club_id is null);

comment on policy academy_is_private on public.players is
  'Hides players still in an academy (academy_club_id not null) from anon and '
  'authenticated. RESTRICTIVE so it is AND-ed with the permissive '
  '"public read players"; a permissive policy here would hide nothing. '
  'service_role is unaffected, so the API routes are unchanged.';
