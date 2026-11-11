# Release B — the deployment plan, with enforcement OFF

**For review. Nothing in this document has been done.** No migration has been
applied to production, nothing has been deployed, the enforcement switch is
off and stays off, retirement replacements are untouched, and **no date here
is approved** — every "then" is an ordering, not a calendar.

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
| `ENFORCE_SHORT_SIDES` | `lib/engine/match-engine.ts` | **false**, as long as `TACTIX_ENFORCE_SHORT_SIDES` is unset: the switch reads `process.env.TACTIX_ENFORCE_SHORT_SIDES === '1'`. **Confirm in the Vercel project settings, before merging, that the variable is set in no environment** — it is not in the repository, so the code cannot prove it. Activation would then be a committed change to that line, visible in a diff. |
| `MIN_PLAYABLE_ANNOUNCED` | `lib/readiness.ts` | **false.** The panel says nothing about a rule that is not in force. |
| retirement replacements | `lib/ageing.ts` | **unchanged, still automatic.** |

---

## 2. Recording production as it is, and the way back

### 2a. The recording — read-only, and **Ola runs it**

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
| `sim/ordinary-matches-unchanged.ts` | an ordinary match through the new `save_advance` / `finish_matches` / `apply_match_fatigue` produces the same result, the same table movement and the same fatigue as before |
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

**What would have to be built, if this evidence is wanted** — a small
read-only recorder on the scheduler's tick, writing one row per club per
fixture: fit squad size, fit goalkeepers, fit XI size, the margin to seven,
whether the window was open, whether an urgent readiness line would have been
produced, and when the last open window before the fixture was. **That is a
build item and it is not approved**; it is named here so the decision is taken
deliberately rather than discovered at the end of the period.

**Without it**, the period still yields something: `squads-against-the-rule.ts`
run on a schedule with its output kept gives the failure count over time at XI
level — enough to say whether anybody reached the floor, and nothing about how
close the rest came.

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

**There is no way to send it.** `notifications` rows are written in two
places — by the scheduler (the injury-cover notice) and by a few database
functions reacting to an event for one club (a friendly in 057, an offer in
058). **Every one of them is one club reacting to one thing that happened to
it. None is a broadcast**, and there is no admin route or any other path that
writes a message to every managed club. An announcement therefore needs
either a one-off insert per managed club — **a production write, needing its
own approval** — or a small admin route. **Neither exists, and neither is
built.**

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

## What this plan does not do

No production migration is applied, nothing is deployed, enforcement is not
activated, retirement replacements are not removed, no date is approved, and
PR #7 stays a draft. Emergency recruitment is not implemented and is not part
of this release.
