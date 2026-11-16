# Individual instructions — release order, verification and rollback

Branch `instructions-integration`. **Migration 106 is APPLIED ON PRODUCTION
(`wsqkmdopnqsipteswngx`), by Ola, on 16 November 2026, and on the bench
(`zmbyehqbmvbooxrhxhkw`). Step 1 below is DONE. Step 2 -- the app -- has not
been merged or deployed.**

Verified in the editor straight afterwards: `instruction | text | YES | null`,
and `0` rows carrying one. Confirmed again through the REST path the app
itself uses, and the game is unaffected, which is what the column being
unread by the running build means: nothing live at the time, round 2 complete,
nothing overdue, round 3 kicking off twelve minutes later as scheduled.

Nothing here runs itself. Every step is a thing Ola does or approves, in this
order, and each one says how to see that it worked.

---

## What is being released

| piece | what it is |
| --- | --- |
| `supabase/migrations/106_a_forward_can_be_told_something.sql` | `players.instruction text`, check in `('behind','hold')`, no default, nothing backfilled |
| the app | the engine mechanism, both routes, both pages, `lib/instructions.ts` |

No other migration, no change to `matches`, no trigger, no function.

---

## The order, and why it is that way

**IT IS 106, NOT 105.** The rollover review branch
(`rollover-definitions-in-line`) wrote `105_the_rollover_keeps_the_plan.sql`
first and a shared audit note already cites that number, so this migration
moved up to **106** rather than leave two files called 105. Nothing depends on
the order between them: 106 adds a column to `players`, 105 replaces a
function, neither reads the other, and 105 is not part of this release.

**The database goes first.** The app reads `players.instruction` in four
places (the squad route's select, the match route's select, `teamFor` and
`playMatch`). Deployed against a database without the column, every one of
those selects fails and takes the squad page, the live match page and the
match engine with it. The column is additive and null for everyone, so a
database that has it while the old app is still running behaves exactly as it
does today: nothing reads it, nothing writes it.

So:

### Step 1 — apply 106 to production — **DONE, 16 November 2026**

**Ola runs this**, in the SQL editor of the production project
`wsqkmdopnqsipteswngx`. It writes: it adds a column.

```sql
alter table players add column if not exists instruction text
  check (instruction is null or instruction in ('behind', 'hold'));
```

**How to see it worked** — read-only, same editor:

```sql
select column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_name = 'players' and column_name = 'instruction';
-- expect: instruction | text | YES | (null)

select count(*) as should_be_zero from players where instruction is not null;
-- expect: 0
```

**How long the gap may be.** Any length. The old app ignores a column it does
not select. There is no rush between step 1 and step 2 and no window to hit.

### Step 2 — merge and deploy the app

Merge the PR; Vercel deploys from `main` as usual.

**How to see it worked** — the production bundle, in the in-app browser (the
live table and squad pages need a manager's session, so this is a bundle
check):

- the chunk behind `/squad` contains `Get in behind` and `Hold it up`;
- the chunk behind a match page contains `No instruction`;
- and, on a phone, a forward's card shows the second row of pills under
  *Hold back / Normal / Push up*.

**And the football is unchanged for everybody who sets nothing**, which is
what the 400-match seeded comparison in the PR says: identical event for
event, `Math.random` called the same number of times.

---

## Rolling back

### If the app is wrong, roll back the app alone

Revert the merge and redeploy. **Leave the column.** It is null for every
player who was never instructed, and holds a dead word for anyone who was;
nothing reads it, and nothing is broken by its being there. Dropping it is
not part of an application rollback and should not be done in a hurry.

### If the column itself has to go

Only with nothing deployed that reads it — that is, after the app rollback
above, never before it.

```sql
alter table players drop column if exists instruction;
```

**What that costs:** every instruction every manager has set is gone, and
cannot be recovered. There is no capture to restore from, because there was
nothing in the column before this release. That is the whole of it: no
function is changed by this migration, so nothing else needs putting back.

### What a rollback does NOT touch

In-match orders live in `matches.home_orders` / `away_orders`, which this
release does not change the shape of. A bag that happens to carry an
`instruction` key is read by the old code as a key it does not know, which it
ignores. Nothing has to be cleaned out of a match.

---

## Evidence behind this

- `squad-control.jpg`, `live-control.jpg` — the two controls at 375 × 812.
- `sim/engine-signature.ts` — 400 matches, every shape, tactic, tier, stadium
  and morale, compared event for event against `main`: identical, and
  `Math.random` called 862,116 times on both.
- `sim/instructions-integration.ts` — 35 checks through the real routes.
- `sim/instructions-dropped-from-xi.ts` — the one case the suite stands aside
  for while a club is playing, run between matches: 10 checks.
- `sim/instructions-prototype.ts` — the paired measurements the dials were
  fitted on.

## Known, and no longer pending: the substitution retry

The match route makes a change and then announces it, and an announcement
that failed used to return 400 with the change already made. For an ORDER
that is harmless -- sending the same instruction twice is worth one
instruction, which the suite proves. For a SUBSTITUTION it was not, because
a manager told his substitution had failed tries a different one and spends a
second.

**Fixed, merged and deployed on 16 November 2026** in PR #20, independently
of this feature and from `main`: a change that landed is reported as made
with a warning naming what was lost, and a substitution asked for twice is
recognised -- but only on the announced line, and only when the two names
identify two men. This branch carries that fix (merge `06e9db2`) and its 46
checks still pass here.

So it is no longer a caveat on this release. It is in production already, and
nothing in this release depends on it.

## Verified against main, after that merge

`main` at `66c3eff`, merged into this branch as `06e9db2`. The two
live-match changes touch the same two files and git merged them without a
conflict; the merged route carries both.

| suite | on the merged branch |
| --- | --- |
| `sim/instructions-integration.ts` | **35 passed, 0 failed** |
| `sim/instructions-dropped-from-xi.ts` | **10 passed, 0 failed** |
| `sim/substitution-retry.ts` (main's) | **46 passed, 0 failed** |

`npm run build` clean against the bench env, `tsc --noEmit` clean, and
ESLint on every touched file is **identical to main's** -- 7 errors and 9
warnings, every one of them pre-existing and none on a line this branch
added. The engine is still byte for byte the measured one
(`git diff instructions-study HEAD -- lib/engine` is empty).
