# Release B — the deployment plan, with enforcement OFF

**For review.** The read-only preflight in section 1a **has** been run, and
Ola took the production recording on 11 November. **It found a defect that
would have cut every manager's match earnings — section 1b, now fixed.**

**Nothing else in this document has been done:** no migration has been applied
to production, nothing has been deployed, nothing has been merged, the
enforcement switch is off and stays off, retirement replacements are
untouched, and **no date here is approved** — every "then" is an ordering, not
a calendar.

The companion documents are `MATCH-POLICY-PROPOSAL.md` (the rules, the tests
and the recovery comparison) and PR #7, which stays a draft until this plan is
approved.

---

## 0. Two different things, and only one of them is being planned

**Deploying the disabled code and the shared database functions** is what this
plan covers. After it, the game plays exactly as it does today: no fixture can
be forfeited, no match can be abandoned, no manager sees a new sentence.

**Activating the rule** is a separate decision, separately approved, and
appears in section 5 only as a list of what would have to be true first.

**But the deploy is not therefore harmless, and this is the part worth being
plain about.** Migration 086 rewrites four functions that run on **every match
in the game**:

| function | what it does for an ordinary match |
|---|---|
| `save_advance` | writes every six-minute advance of every live match |
| `finish_matches` | closes a match and moves the league table |
| `apply_match_fatigue` | the post-match freshness drop and the injury roll |
| `archive_match` | the rollover's copy into `match_archive` |

The enforcement switch is in TypeScript and does not reach them. **With
enforcement off these functions still run, on every fixture, in their new
form.** The forfeit and abandonment branches inside them are unreachable while
nothing sets `matches.forfeit` or `matches.abandoned` — and nothing can, with
the switch off — but the ordinary path through them is new code on day one.

That is the risk this plan is built around. It is why the migrations are
proved equivalent on ordinary matches before they go anywhere
(`sim/ordinary-matches-unchanged.ts`), why the current definitions are
recorded before they are replaced, and why a whole season of ordinary play is
proposed between the deploy and any activation.

---

## 1. The exact commit, the migrations, and the order

### The commit

| | |
|---|---|
| branch | `release-b-reconciled` |
| PR | #7, **draft, do not merge** |
| last commit touching runtime code | `d6cb1f1` |
| branch tip | the commit that adds this plan and the recovery comparison — **documentation only**, no runtime change |

**The reviewed artefact is the branch tip**; `d6cb1f1` is named separately so
a reviewer can see at a glance that nothing shipping has changed since the
checks in PR #7 were run.

**Deploying is merging.** The Vercel project is git-connected to `main`, so
**merging PR #7 is the deploy** — there is no separate release step, and no
staging environment that does not share production's database. There is no CI
that applies migrations: every migration in this repository has been applied
by hand.

### The migrations, and the order

| order | file | what it adds |
|---|---|---|
| 1 | `supabase/migrations/085_a_fixture_that_cannot_be_played.sql` | `matches.forfeit`, `match_archive.forfeit`, `league_clubs.forfeited`; `resolve_forfeit()`; re-creates `archive_match()` |
| 2 | `supabase/migrations/086_a_match_that_stopped.sql` | `matches.abandoned / awarded_home / awarded_away`, `match_archive.abandoned_minute / awarded_home / awarded_away`; `awarded_from()`; re-creates `save_advance()`, `finish_matches()`, `apply_match_fatigue()`, `archive_match()` |
| 3 | merge PR #7 to `main` | the code |

**085 before 086** is not a convention. 086's `finish_matches()` reads
`matches.forfeit` and writes `league_clubs.forfeited`, both of which 085
creates; run the other way round it fails on a missing column. Both re-create
`archive_match()`, and 086's version supersedes 085's — so 085 alone is a safe
resting point if the two are applied in separate sittings, because nothing 085
creates refers to anything 086 adds.

**Migrations before code, never after.** The asymmetry is the whole reason
this PR is a draft:

- **Migrations first, old code still serving** — safe, and deliberately so.
  The new columns are nullable and unread by the current code;
  `save_advance()` gains a twelfth parameter with a default **precisely so an
  eleven-argument call from the old code still resolves** during the minutes
  between the two steps.
- **Code first, migrations after** — breaks for everyone at once.
  `/api/league-results` selects `forfeit`, `abandoned_minute`, `awarded_home`
  and `awarded_away` from both `matches` and `match_archive`; against a
  database without them PostgREST answers `42703 undefined_column` and the
  league results page is empty for every manager until the migration lands.

### 087 is a precondition, and is confirmed rather than assumed

`087_where_a_man_stands.sql` (`players.pitch_slot`, `set_pitch_slots()`)
shipped with main and is **not** part of this release. It touches none of the
four functions 086 re-creates, so applying 085 and 086 after it cannot revert
it — that was read function by function, not inferred from the numbering. The
check in section 2 confirms it is actually present before anything is applied.

### What the switches are set to, and stay set to

| switch | where | state after this deploy |
|---|---|---|
| `ENFORCE_SHORT_SIDES` | `lib/engine/match-engine.ts` | **false — verified, not assumed.** See the preflight below. Activation would be a committed change to that line, visible in a diff. |
| `MIN_PLAYABLE_ANNOUNCED` | `lib/readiness.ts` | **false.** The panel says nothing about a rule that is not in force. |
| retirement replacements | `lib/ageing.ts` | **unchanged, still automatic.** |

---

## 1a. The preflight, run 11 November 2026 — read-only

Four checks, all performed here with access that already existed, all reads.
**No production write, no migration, no merge, no deploy.** What could not be
reached is named as such rather than left as an instruction to Ola.

### The production schema: the expected before-state, confirmed

Read over PostgREST with the production service key —
`GET …?select=<column>&limit=0`, which returns no rows and changes nothing.
The project ref answering was `wsqkmdopnqsipteswngx`, checked before the
requests were made.

| column | present |
|---|---|
| `players.pitch_slot` | **yes** — 087 is applied |
| `matches.forfeit`, `.abandoned`, `.awarded_home`, `.awarded_away` | no — `42703` |
| `match_archive.forfeit`, `.abandoned_minute`, `.awarded_home`, `.awarded_away` | no — `42703` |
| `league_clubs.forfeited` | no — `42703` |

**Exactly the state the plan assumes**: 087 present, 085 and 086 absent, all
nine of their columns missing. The 087 precondition is now established rather
than argued from the migration numbering.

### The function signatures, from the database rather than the repository

One `GET /rest/v1/` for the OpenAPI document, with the service key. **No
function was called** — the document describes them, it does not run them.

| function | production says | what that settles |
|---|---|---|
| `save_advance` | **eleven arguments**: `p_match uuid`, `p_from`, `p_count`, `p_home`, `p_away` `integer`, `p_commentary`, `p_stats`, `p_state` `jsonb`, `p_full_time_at timestamptz`, `p_pause_minute`, `p_pause_seconds` `integer` | the names and types are **exactly** migration 052's, so 086's `drop function …(uuid, integer ×4, jsonb ×3, timestamptz, integer ×2)` names the function that is actually there |
| `finish_matches` | no arguments | signature unchanged by 086 → `create or replace` replaces in place, grants survive |
| `apply_match_fatigue` | `p_match uuid` | same |
| `resolve_forfeit`, `awarded_from` | **not present** | 085 and 086 have not been applied, by a second independent route |
| `archive_match` | not listed | expected — it returns `trigger`, so PostgREST never exposes it. **Unverified by this means**; query 1 of the recording covers it. |

**One limit, stated rather than glossed.** The OpenAPI document lists each
function's arguments alphabetically, so it proves the **set** of eleven
name/type pairs and not their **order**. The order matters to the `drop`, and
`p.oid::regprocedure` in query 1 of the recording prints it exactly. The set
matching 052 pair for pair is strong, but it is not the same claim.

### The grants: attempted, and **not** established

The intended check was to fetch the same document with the publishable key and
show that `save_advance`, `finish_matches` and `apply_match_fatigue` are
invisible to an unprivileged caller — which would demonstrate the `revoke`
half. **It returned 401.** The key itself is good (a plain table read with it
answers 200), so the refusal is the endpoint's policy, not a bad key.

The only other way to test an execute privilege from outside is to **call** the
function, and all three of these write. **So the ACLs are genuinely not
readable from here**, and query 2 of the recording is a real instruction, not
a check being handed back. What is known: all three appear in the document for
the service-role key, so service_role does hold EXECUTE.

### The enforcement switch in Vercel: not set, in any environment

`vercel env ls` against `ola-bc72/club-empire`, using the credentials already
on this machine — a listing of variable **names** and environments; it returns
no values, and none is reported here.

**`TACTIX_ENFORCE_SHORT_SIDES` does not exist in the project.** Checked three
ways: the all-environments listing (Production 8 variables, Preview 7,
Development 1 — no match), and then each environment listed separately, each
also no match. Nothing branch-scoped carries it either, since a branch
override appears in that listing.

Three more places it could have come from, all checked in the repository:
`vercel.json` has no `env` block (only regions and the three crons),
`next.config` sets no `env`, and no `.env*` file is committed. The switch
therefore reads `undefined === '1'` → **false**, in production and in every
preview.

### The branch has gained no runtime change

`git diff d6cb1f1..945024c` — **two files, both Markdown**
(`MATCH-POLICY-PROPOSAL.md`, this plan). Nothing under `app/`, `lib/`, `sim/`
or `supabase/` has moved since the checks in PR #7 were run. Against `main`
the branch touches 42 files; the only two that are neither application code,
test harness, migration nor documentation are `.claude/launch.json` and
`.gitignore`.

One observation, not a defect: `scratch-buy-player-check.sql` sits at the
repository root rather than beside the other operational SQL. It is a proper
read-only production check with a full header, from chat 60, committed
deliberately in `9c2b463` — **it is not a stray**. Worth moving next to
`supabase/rollback/` one day; not worth touching during a review.

### The rollback candidate was run, on the bench, and rolled back

**A rollback that has never been executed is a document, not a rollback.** So
`085-086-rollback-from-repo.sql` was run against the bench — which has 085 and
086 applied, so it is the right shape to roll back from — inside a single
transaction that was rolled back at the end. **The bench is unchanged**, and
the connection's project ref was read from the parsed URL and checked against
production's before the client was constructed.

Before: `save_advance` with **twelve** arguments, plus `resolve_forfeit` and
`awarded_from`. After the script ran:

| check | |
|---|---|
| `save_advance` exists exactly once | ok — no ambiguous overload left behind |
| back to **eleven** arguments | ok |
| still `service_role=X`, no `anon` or `authenticated` | ok — the re-grant works |
| `resolve_forfeit`, `awarded_from` dropped | ok |
| `finish_matches`, `apply_match_fatigue`, `archive_match` present | ok |

So the script parses, applies in the right order, and restores the signatures
and the grant. **This is bench evidence about the script, not about
production's bodies** — the two are different claims, and the second still
needs query 1. What it rules out is the worst case: discovering during an
incident that the way back does not run.

One thing seen in passing, not touched: on the bench `archive_match()` carries
EXECUTE for `public`, `anon` and `authenticated`, because 048 never revoked it
— the Postgres default. It returns `trigger`, so calling it directly fails
anyway, and neither migration changes it. Mentioned only so it is not mistaken
later for something this release did.

---

## 1b. What the recording found — and why this release would have cut every manager's earnings

Ola ran the recording on 11 November 2026 and returned queries 1, 2 and 4.
**Three of the four definitions matched this repository. One did not, and it
was not a cosmetic difference.**

### `finish_matches` has been changed by hand, and no migration says so

Production pays a human manager:

```
round((3000 * wins + 1000 * draws) * tier)   -- Silver 2.5, Gold 5.5,
                                             -- Platinum 11.25, Elite 22.5
```

The newest version in this repository — migration 006 — pays `1500 * wins +
500 * draws`, flat, with **no tier multiplier and no join to `leagues` at
all**. Production's own comment says what happened: *"3,000 per win, 1,000 per
draw (chat 41; was 1,500 and 500)"*. **No file under `supabase/migrations`
contains those numbers.** It was made directly in the database.

086 was written on top of 006. **Applying it as it stood would have silently
reverted the change for every human manager:**

| league tier | coins a win today | after the deploy | |
|---|---|---|---|
| Bronze | 3,000 | 1,500 | halved |
| Silver | 7,500 | 1,500 | a fifth |
| Gold | 16,500 | 1,500 | a eleventh |
| Platinum | 33,750 | 1,500 | a twenty-second |
| Elite | 67,500 | 1,500 | **a forty-fifth** |

Nothing would have failed. No error, no alert — managers would simply have
started earning a fraction of what they earn now, on a deploy whose entire
promise is that it changes nothing anyone can see.

**Fixed in 086**, by carrying production's rate and multiplier and applying
them to this migration's own `cw`/`cd` counters, so that coins still follow
football rather than an awarded result:

```sql
set coins = coalesce(mg.coins, 0) + round((3000 * t.cw + 1000 * t.cd)
            * case lg.tier when 'Silver' then 2.5 when 'Gold' then 5.5
              when 'Platinum' then 11.25 when 'Elite' then 22.5 else 1 end)::int
  from totals t
  join clubs c on c.id = t.club_id join leagues lg on lg.id = t.league_id
```

Restoring the drift is the conservative act here, not the bold one.

### The rollback built from git was wrong in exactly the same place

`085-086-rollback-from-repo.sql` restored 006's `finish_matches` — so **rolling
back would itself have cut earnings**, and the incident would have been made
worse by its own remedy. It is superseded by
**`supabase/rollback/085-086-rollback-from-production.sql`**, built from the
recorded definitions and their recorded ACLs. That one has also been run on
the bench in a rolled-back transaction: it parses, restores the eleven-argument
`save_advance` with its grant, and leaves no overload.

### The test that should have caught it was comparing the wrong two things

`sim/ordinary-matches-unchanged.ts` declared its control as `TODAY`, *"THE
FUNCTIONS PRODUCTION IS RUNNING TODAY"*, and lifted it out of migration 006.
It therefore proved 086 equivalent to a function the game stopped running long
ago — a true statement about two files and an empty one about the game. **It
now lifts the control from the recorded production definition**, seeds the
league at Gold so the multiplier is actually exercised, and re-runs green:
purses of 55,500, 22,500, 28,000 and 11,500 identical between the two
versions, and correct against `500 + round((3000·W + 1000·D) × 5.5)`.

**The bench could never have caught this either**: its `finish_matches` was
the repository's 1,500/500, so bench and production had quietly diverged on
the match-finishing economy. The bench now carries production's rule.

One more thing fell out of doing it. `pg_get_functiondef` prints
`SET search_path TO 'public'` in capitals, and the harness's schema rewrite
matched only lower case — so the recorded function would have been installed
still pointing at the **real** `public` schema and would have written to the
bench's real tables instead of the scratch copy. The rewrite is now
case-insensitive and asserts that nothing `public.`-qualified survives it.

### The lesson, and an optional follow-up

Four functions were recorded because four are being replaced. **Three matched
and one did not, which is a 25% drift rate in the only sample anybody has
taken.** Nothing here establishes whether other production functions have
drifted too; this release does not touch them, so it is not a prerequisite.
If you want to know, one read-only query answers it and is worth running at
some quiet moment:

```sql
select p.oid::regprocedure as signature, pg_get_functiondef(p.oid) as definition
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f'
 order by 1;
```

Diffing that against the migrations would say, once and for all, how much of
production is written down.

---

## 2. Recording production as it is, and the way back

### 2a. The recording — read-only, and **Ola runs it**

**Two files now carry this**, so it is an artifact rather than a passage in a
document:

- **`supabase/rollback/record-production-before-085-086.sql`** — the six
  read-only queries below, with query 5 emitting the whole recording as a
  single cell to be saved to a file.
- **`supabase/rollback/085-086-rollback-from-production.sql`** — **the
  rollback.** Built from the definitions and ACLs recorded on 11 November,
  with the drop ordering and the grants in place, and run on the bench in a
  rolled-back transaction.
- `supabase/rollback/085-086-rollback-from-repo.sql` — **superseded, kept for
  the record.** It was assembled from this repository's history and was wrong
  about `finish_matches`, which is precisely the thing query 1 existed to
  catch. Do not run it.

**Who runs it: Ola. Where: the Supabase SQL editor on the _production_ project
`wsqkmdopnqsipteswngx`. What it does: reads only — four selects, no insert,
update, delete or alter.**

`sim/apply-to-bench.ts` records a schema before it changes it, but **it is
bench-guarded by design and must not be pointed at production** — the
recording below is deliberately a hand-run read, not a harness run.

Save all four outputs to a file before anything is applied. The function
definitions **are** the rollback: without them there is no way back to today's
behaviour except from this repository's history, which is a different thing
from what is actually running.

**(i) the definitions that are about to be replaced**

```sql
select p.oid::regprocedure as signature,
       pg_get_functiondef(p.oid)  as definition
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('archive_match', 'save_advance', 'finish_matches',
                     'apply_match_fatigue', 'resolve_forfeit', 'awarded_from')
 order by 1;
```

Expected: four rows — `archive_match`, `save_advance` (**eleven arguments**),
`finish_matches`, `apply_match_fatigue`. `resolve_forfeit` and `awarded_from`
are new in this release and should return nothing; **if either already exists,
stop** — production is not in the state this plan assumes.

**What the preflight has already settled here**: the three callable functions'
signatures, and the absence of `resolve_forfeit` and `awarded_from`. **What
only this query can give**: the function *bodies*, which are the rollback;
`archive_match`, which PostgREST cannot show because it returns `trigger`; and
the argument *order* of `save_advance`, which `regprocedure` prints and the
OpenAPI document does not.

**(ii) the privileges on them**, because a drop does not carry them

```sql
select p.oid::regprocedure as signature, p.proacl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('archive_match', 'save_advance', 'finish_matches',
                     'apply_match_fatigue')
 order by 1;
```

`create or replace` keeps a function's grants; `drop` then `create` loses
them. 086 drops `save_advance` — it has to, because the new twelfth parameter
would otherwise leave two overloads and an ambiguous call — and re-grants it
explicitly afterwards. **A rollback of that one function has to re-grant it
too**, which is why its ACL is recorded and not just its body.

**This is the one check the preflight could not do.** An execute privilege is
not readable through PostgREST, and the only way to test one from outside is
to call the function — which, for these three, writes. The repository says
what the grants should be (`service_role` only, revoked from `public`, `anon`
and `authenticated`, in 052, 006 and 083), and
`085-086-rollback-from-repo.sql` re-states those lines; this query is what
confirms production agrees before that script is trusted.

**(iii) the columns, which also confirms 087 and the before-state**

```sql
select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public'
   and (table_name, column_name) in (
     ('matches', 'forfeit'), ('matches', 'abandoned'),
     ('matches', 'awarded_home'), ('matches', 'awarded_away'),
     ('match_archive', 'forfeit'), ('match_archive', 'abandoned_minute'),
     ('match_archive', 'awarded_home'), ('match_archive', 'awarded_away'),
     ('league_clubs', 'forfeited'), ('players', 'pitch_slot'))
 order by 1, 2;
```

Expected: **exactly one row, `players.pitch_slot`** — 087 present, 085 and 086
absent. Any other row means the production schema already differs from this
plan's assumption, and the plan needs revisiting before it is used.

**This one has already been answered** — the preflight above read every one of
these ten columns over PostgREST and got exactly that result. It stays in the
file as a re-check to run immediately before applying, because what it guards
against is the schema having moved in between, not the state on 11 November.

**(iv) the archive trigger, so the rollback knows what it is restoring**

```sql
select tgname, tgrelid::regclass as on_table, pg_get_triggerdef(oid) as def
  from pg_trigger
 where not tgisinternal
   and tgfoid = 'public.archive_match'::regproc;
```

Neither migration creates or drops a trigger — both only replace the function
the trigger already calls, which has existed since 048. This records that that
is still true.

### 2b. The moment to apply, and the moment not to

Matches are played by the scheduler in six-minute batches, so there is a live
window for most of the day. Before applying, and again immediately before
merging:

```sql
select id, status, match_date from matches where status = 'live' order by match_date;
```

**Ola runs this; production project; read-only.** Apply **only when it returns
nothing.** `save_advance()` is replaced by 086, and a match mid-advance is the
one case where replacing it in flight could lose a six-minute block of play.
Between rounds it cannot.

### 2c. The rollback

**The rollback order is the reverse of the deploy order: code first, then the
functions.** Old code against new functions is a state the migration was
written to accept; new code against old functions is the broken state of
section 1.

**Step 1 — the code.** Revert the merge commit on `main` and push. The Vercel
project is git-connected, so that is the whole of it, and the previous
production build returns in one deploy.

**Step 2 — `save_advance`, the only awkward one.**

```sql
drop function if exists public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer, jsonb);

-- then paste back the ELEVEN-argument definition recorded in 2a(i), then:

revoke all on function public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer) from public, anon, authenticated;

grant execute on function public.save_advance(
  uuid, integer, integer, integer, integer, jsonb, jsonb, jsonb,
  timestamptz, integer, integer) to service_role;
```

The twelve-argument form **must** be dropped first. Leaving both in place
makes an eleven-argument call ambiguous, which is worse than either version on
its own.

**Step 3 — the other three.** Paste the recorded `archive_match`,
`finish_matches` and `apply_match_fatigue` definitions back as
`create or replace`. Same signatures, so their grants survive and nothing
further is needed.

**Step 4 — the new functions.** `drop function if exists
public.resolve_forfeit(uuid, text);` and `drop function if exists
public.awarded_from(text, integer, integer);`. Optional — nothing in the old
code calls either.

**Step 5 — the columns: leave them.** They are additive and nullable
(`league_clubs.forfeited` is `not null default 0`, which the old code neither
reads nor writes), and old code ignores them entirely. **Dropping them is the
riskier path, not the safer one**: `match_archive.forfeit` and
`match_archive.abandoned_minute` are the only record of what an archived
fixture was, and a rollover between the deploy and the rollback would have
written into them. Leave them, and a later re-deploy needs no migration at all.

**What a rollback cannot undo.** Any row the new functions already wrote stays
written. With enforcement off the forfeit and abandonment columns cannot have
been set, so in practice this means ordinary results — which the old functions
produce identically, and that is the claim
`sim/ordinary-matches-unchanged.ts` exists to test. **Tested on the bench, not
on production.**

---

## 3. Verifying that ordinary football still works

### 3a. What is already in hand, and where it came from

**Bench, not production.** Every row below was run against the isolated bench
project with 085 and 086 applied. None of it is evidence about production.

| harness | what it establishes |
|---|---|
| `sim/ordinary-matches-unchanged.ts` | an ordinary match through the new `save_advance` / `finish_matches` / `apply_match_fatigue` produces the same result, the same table movement, the same fatigue **and the same coins** as before — and since 11 November the control is **production's recorded `finish_matches`**, not migration 006's, which is the only version of this claim worth anything |
| `sim/squad-after-full-time.ts` | `apply_match_fatigue` still injures, `restore_lineups` still restores, and the injury-cover notice is still written — **against 086** |
| `sim/end-to-end-walkover.ts` | the enforced path, on real tables, over six distinct clubs |
| `sim/forfeit.ts`, `sim/abandoned.ts` | the table arithmetic and once-only processing |
| `npm run build`, `tsc --noEmit`, the pure sims | the code itself |

### 3b. What would be checked on production after the deploy

All read-only. **Ola runs the SQL; production project.** The first full round
after the deploy is the test, and the three things to look at are the three
the migrations could plausibly have broken.

**Ordinary matches.** After one complete round:

```sql
select count(*)                                         as finished,
       count(*) filter (where forfeit is not null)      as forfeited,
       count(*) filter (where abandoned is not null)    as abandoned,
       count(*) filter (where awarded_home is not null) as awarded,
       count(*) filter (where home_score is null)       as no_score
  from matches
 where status = 'finished' and match_date > now() - interval '1 day';
```

Expected: `finished` equal to the round, and **zero for the other four**. A
forfeit, abandonment or award appearing with the switch off would mean the
switch is not what this plan says it is, and is grounds for the rollback.

And the table identity 086 is careful about, cheap to check and enough to
catch a mis-counted round immediately:

```sql
select count(*) as broken from league_clubs
 where played <> won + drawn + lost + forfeited;
```

Expected: **0**.

**Restoration.** `restore_lineups()` comes from 082 and is touched by neither
migration, but it runs in the same post-match sequence as two functions that
are. The observable is that no club is left with a broken eleven after the
round: `npx --yes tsx sim/squads-against-the-rule.ts` from the main checkout —
read-only against production — should report the same shape as it did before
the deploy, with no club at the wrong number of fit keepers in the XI. What
that script does and does not measure is set out in
`MATCH-POLICY-PROPOSAL.md`; here it is a before-and-after comparison, which is
what it is good for.

**Injury-cover notices.**

```sql
select count(*) as covered_notices
  from notifications
 where kind = 'squad_covered' and created_at > now() - interval '1 day';
```

**A zero here is not a failure and a non-zero is not a pass**, and the plan
should not pretend otherwise. The notice is written only when
`cover_injuries()` actually replaced somebody in a **human** club's eleven
within two minutes of kickoff; a quiet round genuinely produces none. The real
check is the pair: a round in which `apply_match_fatigue` injured men in human
clubs and no notice appeared at all is worth investigating. The Vercel runtime
log is where a failure shows, because delivery is best-effort and a failed
insert is logged rather than retried:

> `could not tell a manager his eleven changed:`

That string in the logs is the failure signal. Its absence is the pass.

---

## 4. The observation period, and what it would actually measure

The point of the period is to replace an estimate with a record. The four
questions, and an honest account of what the game can answer today:

| question | can it be answered now? |
|---|---|
| **which clubs failed** the rule at a fixture | Partly. `sim/squads-against-the-rule.ts` counts clubs failing **in the named XI**, run by hand, as a snapshot. |
| **which clubs came close** | **No.** The check has no margin in it, and nothing stores one. |
| **was the window open** at that moment | Derivable after the fact — `transfer_window_open()` is a pure function of the clock — but recorded nowhere. |
| **what warning and opportunity** the manager had | **No.** Readiness is computed per request and never stored, and market stock is not kept historically. |

So the measurement that matters most is the one nothing records. Stated
plainly rather than glossed over:

### The smallest thing that would capture it — described, **not built**

Kept unbuilt at your instruction. This is the shape, so the decision can be
taken on what it costs rather than on a guess.

**One table and one call.** A table — call it `eligibility_log` — and a single
insert in `coverInjuriesSoon()`, which already runs two minutes before every
kickoff and has already loaded each club's squad. That is the whole of it: no
new scheduler, no new cron, no new page, no change to any function a match
depends on. If the insert fails it is swallowed like the injury notice is, so
the recorder can never stop a match.

**One row per club per fixture**, written before the match is played:

| column | where it comes from | answers |
|---|---|---|
| `club_id`, `match_id`, `at` | the loop that is already there | — |
| `fit_squad`, `fit_keepers` | the squad rows already read | failing, and **by how much** |
| `fit_xi`, `xi_keepers` | the same rows | what the named side would have been |
| `margin` | `fit_squad − 7` | **the margin, which nothing records today** |
| `would_forfeit` | `squadProblem()`, the scheduler's own function, called with the switch forced on | **the counterfactual** |
| `window_open` | `transfer_window_open()` | was recruitment even possible |
| `last_window_before` | the same function walked back | **had there been an opportunity** |
| `urgent_line` | `readinessNote()` on the same payload | was a warning **available** |
| `notice_id` | the `squad_covered` notice for this fixture, if one was written | was a warning **delivered** |

Roughly fifty lines, one migration for the table, and it writes only its own
rows — nothing else reads it, so it cannot affect play.

**What it still could not prove: that a manager saw anything.** `urgent_line`
records that the panel *would have said* something to a manager who opened the
dashboard. It does not record that he opened it. The nearest honest proxy in
the game is `notifications.read_at`, and that covers only the injury-cover
notice — which, as section 4 of the spec sets out, is written **only when a
replacement was actually made**, so the case this policy is about (an injury
the squad could not cover) produces no notice to read. **Warning available and
warning seen are different claims, and only the first is recordable without
instrumenting the dashboard itself**, which is a larger and more intrusive
change than anything proposed here.

So even fully built, the recorder answers "could he have known, and could he
have acted" — not "did he know". That is still the difference between "cannot
recruit at that moment" and "could not have prevented the shortage", and it is
worth having; it is simply not a mind-reader.

### An unrecorded season is not evidence of any of this

Stated plainly because it would be easy to let a quiet season stand in for a
measurement. **With enforcement off, nothing is forfeited and nothing is
marked.** A club that would have failed plays its fixture normally and leaves
no trace — no column, no log line, no notification. A season observed without
the recorder therefore yields **nothing** about margins, about window state at
the moment it mattered, or about what warning existed.

What it would yield is narrower and should be described as what it is:
`sim/squads-against-the-rule.ts`, run by hand or on a schedule with its output
kept, gives **a count of clubs failing in the named XI at the moments it
happened to be run**. That is a sampled snapshot of the named eleven, not a
record of fixtures, and a club that was short on a Tuesday and recovered by
Thursday is invisible to it. It can show that someone reached the floor. **It
cannot show that nobody did, and it cannot show how close anyone came** — so
"a season passed and nothing happened" is not a finding this plan will
support.

**What the period is for.** At its end, three things should be decidable from
evidence rather than estimate: whether enforcement is safe to activate;
whether emergency recruitment is needed at all (the comparison in
`MATCH-POLICY-PROPOSAL.md`); and whether a forfeit, when one first happens,
could or could not have been prevented by the manager it happened to.

---

## 5. What a manager would have to be told before any activation

**Not part of this deploy.** Listed because activation cannot honestly happen
without it, and because one piece of it does not exist yet.

**The announcement would have to say** the rule in plain words — seven to
eleven eligible players, exactly one fit goalkeeper — what happens when a club
cannot meet it, that recruitment is bound to the transfer window and when that
window is open, and from which rollover it starts. It should reach every
managed club, not only the clubs that are short today.

**Delivery is a decision, not a feature to build.** `notifications` rows are
written in two places — by the scheduler (the injury-cover notice) and by a
few database functions reacting to an event for one club (a friendly in 057,
an offer in 058). Every one of them is one club reacting to one thing that
happened to it; **none is a broadcast**, and no admin route writes to every
managed club. **No broadcast feature is proposed here and none should be built
for this.** The choice is between:

- **The channel you already use to talk to managers**, outside the game. It
  reaches them where they actually are, needs nothing built and nothing
  approved beyond the wording, and leaves no record inside the game that a
  manager was told.
- **A one-off insert into the existing inbox** — the same table, the same
  screen managers already read, one row per managed club, written once. It is
  not a feature: it is an operation, and it is **a production write, so it
  needs its own approval** and the usual care about what is written and to
  whom. Its advantage over the first option is that `read_at` then records who
  opened it, which is the only evidence of a warning being *seen* that this
  game can produce at all (see section 4).
- **A separately approved in-game mechanism**, if announcements are going to
  be a recurring need rather than a one-off. That is a decision about the
  product, not a prerequisite of this release, and it should not be smuggled
  in as one.

Whichever is chosen, it is a decision to take before activation and not
before this deploy.

**`MIN_PLAYABLE_ANNOUNCED` is not that announcement**, and it would be
convenient but wrong to treat it as one. Flipping it adds one sentence — *"A
club that cannot field 7 players and a goalkeeper loses the fixture."* — to
the readiness panel, as a note rather than an urgent line, and **only for a
club that is already short, or short after its retirements**. It is a
consequence attached to a warning a manager is already getting. A club in good
shape sees nothing, which is exactly why a real announcement is needed as well
as the switch.

**Two further preconditions, both recorded earlier and both still open.**

1. **A forfeiting manager is told nothing afterwards.** `resolve_forfeit`
   alerts the owner; the manager's inbox gets nothing. Deliberately outside
   this release — but a forfeit must never be the first time a manager learns
   the rule exists, so this cannot still be true at activation.
2. **Activation is a season boundary, never mid-season**, and the earlier
   instruction stands: a full season of ordinary play on these functions
   first, and a full season of the rule live and visible before retirement
   replacements are reconsidered.

**No date is proposed here.** The sequence is: deploy with enforcement off →
observe → decide on the measurements → announce → activate, with an approval
at each arrow.

---

## 6. Ready or not ready, for the deploy with enforcement OFF

### Settled, and settled by checking rather than by argument

| | |
|---|---|
| the production before-state | **verified** — 087 present, all nine of 085/086's columns absent |
| `save_advance`'s real signature | **verified** — eleven arguments, name for name and type for type with 052, which is what 086's `drop` names |
| `finish_matches`, `apply_match_fatigue` | **verified** unchanged in signature, so replaced in place with their grants intact |
| 085 and 086 not yet applied | **verified twice** — by the missing columns, and by `resolve_forfeit` and `awarded_from` being absent |
| the enforcement switch | **verified false** — no `TACTIX_ENFORCE_SHORT_SIDES` in any Vercel environment, none in `vercel.json`, none in `next.config`, no committed `.env` |
| the reviewed branch | **verified** — no runtime change since `d6cb1f1`; `npm run build`, `tsc --noEmit` and the pure sims green; the two eslint errors in a changed file are main's own and already in production |
| migration order | **established from the definitions**: 086 reads `matches.forfeit` and writes `league_clubs.forfeited`, both from 085 |
| ordinary-match equivalence, restoration, injury-cover | **tested on the bench**, with 085 and 086 applied. **Bench evidence. Not production evidence.** |
| the recording | **taken**, 11 November. Three definitions matched the repository; `finish_matches` did not — see section 1b |
| the rollback | **built from the recording**, not from git, and **run on the bench in a rolled-back transaction**: it parses, drops the twelve-argument `save_advance`, restores the eleven-argument one with its grant, and leaves no overload |
| the defect the recording found | **fixed in 086 and tested** — the equivalence harness now compares against production's own `finish_matches`, with the tier multiplier exercised, and passes |

### Deployment prerequisites still outstanding — all of them yours

1. ~~Run the recording and save it.~~ **Done, 11 November.** Keep the saved
   query 5 output with the deploy; the repository's copy is
   `085-086-rollback-from-production.sql`.
2. **Re-review 086.** It has changed since the branch was first read: the
   coins clause now carries production's rate and tier multiplier (section
   1b). It is one clause, and it is the clause that would otherwise have cut
   every manager's earnings — but it is a change to a migration after review,
   so it should be read rather than assumed.
3. **Re-run queries 3 and 6 at the moment of applying** — the columns, to
   confirm nothing moved since 11 November, and the live-match check, so
   `save_advance` is not replaced under a match in flight.
4. **Decide to apply and merge.** Not given, and not sought here.

Nothing on that list needs new code.

### Verdict

**Ready to deploy with enforcement off**, which it was not two hours ago and
nobody could have known.

The recording did the job it was there for: three definitions matched the
repository and one did not, and the one that did not would have cut every
manager's match earnings — by a factor of forty-five in an Elite league — with
no error and nothing on any screen to show it. The migration now carries
production's own rule, the rollback is built from what production actually
holds rather than from git, and the test that certified equivalence is
comparing against the right function for the first time.

What remains is a re-read of one clause, two cheap re-checks at the moment of
applying, and your decision.

**One honest caveat.** Three of four recorded definitions matched and one did
not. That is the only sample anybody has taken of how much of production is
written down, and it is not reassuring. It does not block this deploy —
085 and 086 replace exactly these four, and all four are now accounted for —
but the optional query at the end of section 1b is worth running before the
next migration, whatever it is.

### Enforcement prerequisites — later, and **not** prerequisites of this deploy

Listed so the two are not confused. None of these blocks the deploy above;
all of them block activation.

1. **A full season of ordinary play** on the new `save_advance`,
   `finish_matches`, `apply_match_fatigue` and `archive_match`, with nothing
   at stake. This is the thing the bench cannot give.
2. **The observation-recorder decision** — build the small recorder in section
   4, or accept that the period will produce only a sampled count of clubs
   failing in the named XI and none of the margin, window or warning evidence.
   Taken deliberately, not discovered afterwards.
3. **The forfeiting-manager notice.** A forfeit must never be the first time a
   manager learns the rule exists. Outside this release at your instruction,
   and it cannot still be outside at activation.
4. **The squad-page condition** the spec attaches to activation — that a
   manager can see an illegal eleven and fix it before it costs him. The Team
   Management work already shipped on main may well satisfy it; the spec names
   the condition without recording that it was closed, so it needs confirming
   rather than assuming.
5. **The announcement delivery decision** — section 5. Existing channel,
   one-off inbox insert, or a separately approved mechanism.
6. **The recovery-while-closed decision** — recorded in the spec, with normal
   windows recommended for the observation period and emergency recruitment
   unapproved and unbuilt.
7. **A season boundary** to activate on, never mid-season, with
   `MIN_PLAYABLE_ANNOUNCED` thrown in the same commit.

**No date is proposed for any of them.**

---

## What this plan does not do

No production migration is applied, nothing is deployed, enforcement is not
activated, retirement replacements are not removed, no date is approved, and
PR #7 stays a draft. Emergency recruitment is not implemented and is not part
of this release.
