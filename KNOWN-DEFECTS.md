# Known defects

Faults that are understood, evidenced, and deliberately not fixed yet. Each
one says what happens, how it was proved, and what the repair would be — so
that the next person does not have to rediscover it, and does not fix it by
accident in the middle of something else.

A defect leaves this file when it is repaired, with the migration or commit
that did it.

---

## 1. Whether a preserved club name was recorded or inferred is not stored

**Found** 23 October 2026, while preparing migration 071 (chat 79).
**Scope** deliberately left open: closing it needs one more column, which has
not been approved. **Harm today:** small and bounded — see below.

### What happens

Migration 071 backfilled the club name onto every historical transfer row. It
could not simply copy `clubs.name`, because a club id can be **renamed**:
`lib/claimClub.ts` frees a club and `app/api/club-setup/route.ts` writes a new
name onto the same id. Seven clubs in this league have been renamed, and for
**14 of 592 club references** `match_archive` proves a different name was in
use on the day the row was written.

So the backfill asked the archive what the club was playing as on that date.
For **10** of the 14 there is a match played **on or before** the transfer —
that is a record. For the remaining **4** the earliest archived match for that
club is **after** the transfer, so the name is carried backwards: the club was
called that shortly afterwards, so it was probably called that then.

That is an inference, and it is a good one — strictly better than today's
name, which we *know* to be wrong for that date. But it is not verified, and
**the row does not say which of the two it is.** `transfers` stores the name
and nothing else, so anything reading it treats all 592 alike.

### Why it cannot simply be recomputed on read

It can, while the club exists: join `match_archive` on the club id and compare
`played_at` with `created_at`. `match_archive` has **no foreign keys**
(`supabase/migrations/048_keep_the_results.sql`), so its club ids outlive the
clubs.

The problem is the transfer row, not the archive. `from_club_id` is
`ON DELETE SET NULL`, so once the club is deleted **the row no longer knows
which club id it meant** — only the name. And a name cannot stand in for the
id, because names are reused: a club called Oshogbo City exists today, and it
is not the club that played as Oshogbo City in October.

So a read-time derivation is correct now and silently wrong later, for exactly
the dissolved rows the preservation exists to protect. Marking those
conservatively would hedge the 10 recorded names as well as the 4 inferred
ones, which trades one inaccuracy for another.

### The four, and who can see them

From `sim/inferred-rows.ts`, read-only, 23 October:

```
2026-10-01 buy      from "Owerri Dynamos"  (club now Flaming F/C, human)
2026-10-04 retired  from "Owerri Dynamos"  x2                 -- both retired players
2026-10-12 buy      to   "Jos City"        (club now Kano Rovers, computer)
```

Two belong to retired players, who appear nowhere a manager looks. The other
two are **C. Mokoena** (Reserve 63, free agent — visible in the Buy pool) and
**O. Toure** (Reserve 63, at Kano Rovers — visible under *At other clubs*).
Both show the inferred name in the career panel, not the one-line summary.

Three of the four concern a club that is **human-claimed** and therefore can
never be deleted by the rollover (`apply_rollover` raises
`WOULD_DELETE_HUMAN_CLUB`), so their ids are permanent and their basis stays
derivable. Only the Kano Rovers row is at risk.

### The repair

One nullable column — `from_club_name_basis` / `to_club_name_basis`, holding
`'recorded'`, `'inferred'` or `'live'` — set by the same trigger (always
`'live'` for a new row, since the trigger reads the name while it is current)
and backfilled from the same archive rule 071 used. The read side would then
mark an inferred name wherever it is shown, and keep doing so after the club
is deleted.

Until then the distinction is held where it *is* provably correct: in
`supabase/migrations/071_history_remembers_the_name.sql` (its pre-flight
counts the two apart, its notices report them apart, and its Part 3
after-check prints a `basis` column per row), and in `sim/basis-split.ts`.
Nothing in the manager-facing interface claims any club name is verified.

---

## 2. A side that kicks off with ten keeps a substituted player on `Used`

**Found** 23 October 2026, while building the substitution planner (chat 81).
**Kept out of that change** deliberately: it is a pre-existing fault in
`restore_lineups`, not something the planner introduced, and repairing it
touches full-time behaviour for every match.

### What happens

`make_sub` moves the man coming off to `squad_role = 'Used'`, and
`restore_lineups` puts both squads back at full time from
`matches.lineup_before`. But it only restores a side whose recorded eleven is
exactly eleven:

```sql
if array_length(v_xi, 1) = 11 then
  update players set squad_role = ...
```

A club that kicked off with ten — a squad short of players, or a lineup saved
mid-edit — therefore has its restoration skipped entirely. Any man
substituted in that match stays `Used` afterwards. `Used` is not `Bench` and
not `Starting XI`, so he is in neither list on the squad page and cannot be
picked again until something else moves him.

The guard is not wrong to exist: restoring from a partial record would be
worse, since the `else 'Reserve'` branch would demote everyone missing from a
short list. The fault is that it fails silently.

### Evidence

Reproduced against the real function body in `sim/make-sub.ts`, running
`restore_lineups` from migration 009 on PostgreSQL in-process:

```
THE TEN-MAN CASE, WHICH IS A KNOWN DEFECT
      players left marked Used after full time: 1
   PASS  restore_lineups skips a side that did not start eleven, so a man stays Used
```

No production match is currently affected: every club that has made a
substitution started eleven. The planner makes substitutions easier, so the
chance of meeting this rises.

### The repair

Restore from the recorded eleven when there is one, and otherwise put anyone
left on `Used` back to `Bench` without touching the rest of the squad — the
`else 'Reserve'` branch is what makes a partial restore dangerous, and a
narrow "undo the substitutions" pass does not need it. A row in the return
value saying a side was skipped would also have made this visible years
earlier than a test looking for it.

---

## 3. A stoppage scrolls you past the countdown and the tactic pills

**Found** 28 October 2026, while measuring the pinned live head (chat 90).
**Scope** deliberately left open: Ola has asked that the minimal pinning
release change nothing else. **Harm today:** modest, and recoverable by
scrolling up.

### What happens

When a pause begins, `app/match/[id]/page.tsx` brings the dugout into view:

```js
dugout.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
```

`block: 'center'` centres the **whole** `.ce-bench`, and the bench is not a
control panel -- it is the panel plus every player in the squad. At 360x640
it is 1586px tall, so centring it puts its middle on the screen and leaves
the manager somewhere among the substitutes, below everything the pause
exists for.

### Evidence

Measured in `/dev/match` at 360x640, 28 October. Relative to the dugout top
the three things a manager needs first sit at:

| | top | bottom |
|---|---|---|
| countdown bar | 0 | 46 |
| the four tactic pills | 58 | 100 |
| `Substitutions N left` | 109 | 139 |

After the auto-scroll the page is at `scrollY` 1221 on `main` and all three
are above the fold. The manager lands on the substitutes list with the clock
he is racing out of sight.

This is **present on `main`** and is not caused or worsened by pinning the
head: the landing position is the same, except that the score, the pitch and
the Done button are now visible there.

### The repair

`block: 'start'`, plus a `scroll-margin-top` on `.ce-bench` large enough to
clear the pinned head. The head height is arithmetic rather than a guess --
the pitch is the frame width over its fixed 820:505 aspect, and the score
block, live bar and the gaps around them come to a constant 145px (measured
342-197, 351-206, 360-215 at the three phone widths):

```css
scroll-margin-top: calc(min(100vw - 2.5rem, 30rem) / 1.6238 + 9.1rem);
```

`scroll-margin-top` **on its own does nothing**, because it is ignored by
`block: 'center'`. This was written on `live-match-minimal`, measured to be
inert, and reverted rather than left in the diff looking like a fix. Both
halves have to land together.

---

## Repaired

### A transfer from a deleted club was mislabelled as a free-agent signing

**Found** 22 October 2026. **Repaired** 23 October 2026 by
`supabase/migrations/071_history_remembers_the_name.sql` (applied to
production, commit `ef5b3f0`) and the read-side changes that followed it.

`transfers.from_club_id` and `to_club_id` are `ON DELETE SET NULL` (036) and
the row stored no club name, so when the rollover dropped a computer club its
transfer rows became indistinguishable from pool signings and `arrivalLine()`
printed *"Free agent · signed 18 Oct"* for a man who had moved from a club.
The `fromGone` / `toGone` flags could not catch it: they tested for an id
whose club row had vanished, and `SET NULL` guarantees that state never
occurs, so they were dead code.

071 added `from_club_name`, `to_club_name` and `swap_with_name`, filled by a
`BEFORE INSERT` trigger and backfilled for all 592 references and all 30 swap
partners while every club was still alive. The `gone` test is now inverted —
a **name with no id** is a dissolved club — and `reunionsIn()` matches on the
club **id** rather than the name, which also fixed a latent fault of its own:
a renamed club was missed, and a club that had merely inherited a freed name
produced a reunion that never happened.
