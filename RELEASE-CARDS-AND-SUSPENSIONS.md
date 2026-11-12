# Releasing cards and suspensions

**Nothing in this document has been done.** No production write, no
migration applied to production, nothing merged, nothing deployed, and
Release B's minimum-side enforcement stays off. This is the procedure and
the rollback, written down to be reviewed before any of it is run. Every
step that touches production is yours to run; I will not run one.

The policy, the evidence and the limitations are in
[CARDS-AND-SUSPENSIONS.md](CARDS-AND-SUSPENSIONS.md). This is only the day.

---

## 1. The release candidate

| | |
|---|---|
| branch | `cards-and-suspensions` |
| commit | the tip of that branch — the commit this document arrived in |
| migrations | **089, 090, 091, 092, 093, 094, 095, 096** |
| activation | one call: `select public.activate_discipline();` |
| app | `lib/kickoffGate.ts` (new), `lib/playMatch.ts`, `lib/squadShape.ts`, `app/api/simulate-due/route.ts`, `app/api/play/route.ts`, `app/api/squad/route.ts`, `app/api/match/route.ts`, `app/squad/page.tsx` |
| out of scope | Release B; the 11 November 2026 audit's three drifted functions (`apply_rollover`, `cover_injuries`, `announce_change`) and its six production-only ones; legacy reds without `redKind`, which stay unresolved |

**The approved policy in one line:** a straight red is three matches, a
second yellow one, every fifth yellow one; bans are league-only; a
suspended man may play friendlies; the side is covered automatically before
a league kickoff; everything is cleared at the season rollover; and
**suspensions start prospectively at activation.**

**The bench evidence, all with recorded originals and restoration read back
field by field:** `kickoff-hold` 27, `friendly-eligibility` 25,
`prospective-start` 16, `badge-shot` 3, `discipline-journey` 69,
`ban-timeline` 56, `discipline-e2e` 21, `sent-off-e2e` 12, `second-yellow`
9, `cards-identity` 24, plus `queue-e2e` for the three substitution
functions 095 rewrites. `npx next build` clean.

---

## 2. The order, and why it is this order

### Step 0 — choose the window (a read)

Production plays ten fixtures a round, six minutes apart, each live for
about seven minutes, with **two hours between rounds**. The window is the
quiet hour and a half after a round has finished — not during one.

**You run this on PRODUCTION (`wsqkmdopnqsipteswngx`) in the Supabase SQL
editor. It READS only.**

```sql
select status, count(*) from matches
 where status in ('live', 'in_progress') group by status;
select min(match_date) as next_kickoff from matches
 where status = 'scheduled' and match_date > now();
```

Expect **no rows** from the first, and at least 30 minutes before
`next_kickoff`. If anything is live, wait: step 4 refuses anyway.

### Step 1 — capture what is there now (a read)

The rollback is production's own definitions, not the repository's text.
The 11 November 2026 audit — **yesterday** — found three functions where
the two disagree, so the repository is evidence of what it believes, not of
what is there.

**You run this on your machine, with a PRODUCTION connection string. It
READS only: the script puts its own session into
`default_transaction_read_only` at the server and stops if the server will
not agree to it.**

```bash
CAPTURE_PG='<the production connection string>' npx --yes tsx sim/capture-definitions.ts --expect wsqkmdopnqsipteswngx
```

It writes `.release/wsqkmdopnqsipteswngx-before.sql` — every current
definition with the grants that are on it, which is the rollback — and
`.release/wsqkmdopnqsipteswngx-before.json`. Keep both; they are the only
exact record of what was replaced. Do not put the connection string in a
file in this worktree.

### Step 2 — read the comparison (no database)

The script ends with either *"Nothing on this project differs"* or a list.
Four functions are replaced by this release and all four have a pre-089
definition in the repository:

| function | the repository's last pre-089 definition |
|---|---|
| `set_lineup(uuid, uuid[], uuid[])` | `006_coins_and_lineup.sql` |
| `make_sub(uuid, uuid, uuid, uuid)` | `025_no_injured_substitute.sql` |
| `set_sub_queue(uuid, uuid, jsonb)` | `078_substitutions_at_a_stoppage.sql` |
| `flush_sub_queue(uuid, integer)` | `081_queued_substitutions_are_announced.sql` |

**If any of the four says DIFFERS, stop and look at it.** 089, 091 and 095
rebuild those four from the repository's text, so a production-only
difference in them would be overwritten silently — which is the exact
failure the audit exists to prevent. A difference is not necessarily wrong;
it is something to understand before it is replaced. The other nine
functions are new and can differ from nothing.

Expect every grant to read `service_role` and nothing else. If any of the
four is executable by `anon` or `authenticated` today, say so before we go
on: the release sets them to `service_role` only, which would be a real
change in who can call them.

### Step 3 — apply the migrations (WRITES)

**You run these on PRODUCTION (`wsqkmdopnqsipteswngx`) in the Supabase SQL
editor. They WRITE.** Each file whole, in this order, each one once:

```
089_a_man_sent_off_takes_no_further_part.sql
090_cards_that_follow_a_player.sql
091_a_ban_a_manager_cannot_route_around.sql
092_one_ban_at_a_time_in_the_order_they_were_earned.sql
093_a_ban_is_served_by_a_match_he_missed.sql
094_two_fixtures_one_player.sql
095_a_league_ban_is_a_league_ban.sql
096_the_policy_starts_here.sql
```

Two of them write data as well as schema, and both are deliberate:

- **091** sets `seasons.discipline_cleared_at = now()` for every season that
  is already closed. Without it the first rollover tick would walk
  backwards through old seasons clearing live bans.
- **096** creates the activation table and the activation function. **It
  draws no boundary on its own** — that is step 4.

### Step 4 — draw the boundary (WRITES, and this is the decision)

**You run this on PRODUCTION (`wsqkmdopnqsipteswngx`) in the Supabase SQL
editor. It WRITES: it sets `matches.discipline_applied = true` on every
match that is already played, and writes one row recording that it did.**

```sql
select public.activate_discipline();
```

Copy the answer into the release notes. It reports `activatedAt` (the
boundary), `matchesExcluded` (the row count), `newestExcluded`,
`dueAndStillToPlay` and `playersCarryingAtActivation`, **which must be 0**.

What it does and does not do:

- it marks every match whose status is not `scheduled` as already through
  discipline, so no ban and no yellow can ever come from football played
  before the boundary;
- it **refuses** while any match is `live` or `in_progress`, so no match can
  fall between the old rules and the new — a match that has started is
  either finished and excluded, or has not started and will be played whole
  under the new rules;
- a **scheduled** fixture is never touched, including one whose kickoff time
  has already passed: it has not been played, so it is the first football
  the policy applies to;
- it touches **nothing else**. Commentary, match statistics, scores, dates,
  the league table and the archive are exactly as they were. The cards stay
  in the record and on every screen that shows them;
- run twice it changes nothing and answers `already`, with the first call's
  own numbers.

### Why no tick can impose a historical ban between steps 3 and 4

**Because the code that would do it is not deployed yet.** `apply_due_discipline`
and `apply_match_discipline` have exactly one caller in the game, and it is
`/api/simulate-due` **in this branch**. The version of that route running on
production at step 3 has never heard of them: it finishes matches, covers
injuries and kicks off, and that is all. The same is true of the kickoff
gate and of `activate_discipline`, which nothing calls but you.

So between step 3 and step 4 the new functions sit there unused, however
long you take, and the scheduler carries on exactly as it did the minute
before. **The deploy is step 6 and must not be moved earlier.** If it ever
were, the window between the migrations landing and the boundary being
drawn would be live, and the first tick in it would start imposing the
season's history at fifty matches a run.

The only other door is a hand-run `select apply_due_discipline()` in the SQL
editor. Do not run one before step 4.

### Step 5 — verify before deploying (reads)

**You run these on PRODUCTION (`wsqkmdopnqsipteswngx`). They READ only.**

```sql
select * from discipline_activation;
select count(*) as history_left from matches
 where discipline_applied = false and status <> 'scheduled';
select count(*) as carrying from players
 where coalesce(ban_matches, 0) > 0 or coalesce(yellows_season, 0) > 0;
```

Expect: one activation row; `history_left` **0**; `carrying` **0**.

### Step 6 — deploy (WRITES, and it is public)

Merging `cards-and-suspensions` into `main` deploys to production and
reaches about sixteen real managers. That is yours to approve and yours to
press. Do it inside the same quiet window, minutes after step 4, not hours.

**If the deploy is delayed into the next round**, matches played in between
are after the boundary and will be disciplined when the new code arrives —
which is correct, and is what "prospective from activation" means. Their
clubs' next fixtures will wait for a tick while that is settled, which is
the gate working.

### Step 7 — watch the first round (reads)

The scheduler's reply now carries `disciplined`, `waiting` and
`waitingDetail`. A fixture waiting for a minute or two is ordinary; one
waiting twenty minutes raises a `kickoff-held` alert. After the first round,
`select count(*) from players where ban_matches > 0` should be a small
number you can tie to red cards you can see in that round's commentary.

---

## 3. Rollback

**From the capture, not from the repository.** `.release/<ref>-before.sql`
holds production's own definitions with its own grants; running it puts
those four functions back exactly as they were found.

### If the app is wrong but the data is fine (fastest, minutes)

Promote the previous deployment in Vercel. The schema stays, the new
functions stay, and nothing calls them: no discipline is applied, no fixture
is held, and the ban columns sit unread. Suspensions simply stop being
enforced. Nothing is lost and the full release can be tried again.

### If the schema has to come out too

**You run this on PRODUCTION (`wsqkmdopnqsipteswngx`). It WRITES.** In this
order:

1. roll the app back first (above), so nothing is calling what is about to
   be dropped;
2. run `.release/wsqkmdopnqsipteswngx-before.sql` — the captured
   definitions and grants for `set_lineup`, `make_sub`, `set_sub_queue` and
   `flush_sub_queue`;
3. drop what the release added, newest first:

```sql
drop function if exists public.activate_discipline();
drop table    if exists public.discipline_activation;
drop function if exists public.took_part(jsonb, text, uuid);
drop function if exists public.ban_summary(jsonb);
drop function if exists public.cover_suspensions(uuid);
drop function if exists public.clear_discipline_at_rollover(uuid);
drop function if exists public.apply_due_discipline(integer);
drop function if exists public.apply_match_discipline(uuid);
drop function if exists public.is_suspended(uuid);
drop function if exists public.sent_off_in(uuid, uuid);
alter table public.players drop column if exists bans;
alter table public.players drop column if exists ban_reason;
alter table public.players drop column if exists ban_since;
alter table public.players drop column if exists ban_matches;
alter table public.players drop column if exists yellows_season;
alter table public.matches drop column if exists discipline_applied;
alter table public.seasons drop column if exists discipline_cleared_at;
```

**Two things that do not come back on their own.** 091's backfill of
`seasons.discipline_cleared_at` goes with the column, so there is nothing
to undo. And dropping `discipline_applied` takes the exclusion with it: if
the release is tried again later, **step 4 must be run again**, because
every match would once more arrive as outstanding.

**What a rollback cannot undo** is a suspension a manager has already seen
and played around. Bans imposed between the deploy and the rollback vanish
with the columns; the cards stay in the commentary, which is where they
always were.

---

## 4. The announcement — a draft, not sent

Thresholds, league-only, the cover, the reset and the prospective start, in
the game's own voice. **Nothing has been sent and nothing is scheduled.**
Where it goes — the in-game notice, the inbox, or the group — is yours.

> **Cards now count.**
>
> From today, cards carry a suspension.
>
> - A **straight red** is three league matches.
> - A **second yellow** in the same match is one.
> - Every **fifth yellow** across the season is one more.
>
> **Suspensions are for league matches only.** A suspended player can still
> play in a friendly, and a friendly never adds to a ban or works one off.
>
> **You do not have to do anything.** If a suspended man is in your side
> when a league match kicks off, the game takes him out and sends on the
> best eligible replacement in his position, and tells you who came in. His
> suspension shows on your squad screen with the reason and the number of
> league matches left.
>
> **Everything is wiped at the end of the season.** Yellows and suspensions
> are cleared at the rollover; nobody carries a ban into a new season.
>
> **None of it is backdated.** Cards shown before today count for nothing —
> they stay in the match records, but no one starts the day suspended. It
> begins with the next match you play.

---

## 5. Blockers

**One, and it is yours to clear in ten minutes:** steps 1 and 2 have not
been done. I cannot do them — this worktree holds bench credentials only,
and production is read-only to me by your rule. Until the capture exists
and the four replaced functions have been compared, there is no rollback
and no evidence that the release is not about to overwrite something
nobody has explained.

Everything else is ready. There is no technical blocker in the branch: the
bench suites are green, the build is clean, and the only decision left in
the plan — whether this season counts — you have made.
