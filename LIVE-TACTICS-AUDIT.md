# Live Match tactics — audit and proposal

Nothing here is implemented. No production code, database object or
gameplay rule is changed by this document.

Reproduction: `sim/formation-truth.ts` (read-only).
Mockup: four phone artboards, Da Newbreed FC's real squad.

---

## The five complaints, sorted

| # | What Ola saw | What it actually is |
|---|---|---|
| 1 | Picked 4-5-1, Squad & Tactics still showed 4-3-3 | **Two things.** The squad page is right, by design. The Live Match screen is **wrong** — a real state bug. |
| 2 | Warnings, no help rearranging | **Missing feature.** Advise-don't-block is deliberate; auto-arrange was never built. |
| 3 | Could not see who played where, or pick subs | **UI gap.** No pitch view. Fitness is on screen; position and slot are not. |
| 4 | Had to request a stoppage before preparing subs | **Half true.** Planning is already free. *Execution* needs a pause, enforced in the database. |
| 5 | A pause was consumed without a substitution | **Design consequence,** not an accounting fault. |

---

## 1. The formation bug — the serious one

Two separate mechanisms, and only one of them misbehaves.

**The squad page is correct.** A formation picked mid-match is written to
`matches.home_formation`, deliberately, so a reaction in the 70th minute does
not become the club's permanent shape (chat 41, Ola's own decision; the
comment in `app/api/match/route.ts` records that Da Newbreed FC and Kaduna
Kings were both once left in a broken state by the old behaviour). Squad &
Tactics shows the club's standing choice, which genuinely is still 4-3-3.
Nothing is out of sync. Nothing says which is which either.

**The Live Match screen is not correct.** The engine does not play the label.
`lib/liveMatch.ts` builds the side with:

```ts
// THE SHAPE FOLLOWS THE PLAYERS (chat 42)
formation: shapeFor(players, formationOverride ?? club.selected_formation)
```

and `shapeFor` (`lib/lineup.ts`) keeps the chosen formation **only when the
men already count to it**. Otherwise it substitutes the nearest shape to the
eleven on the pitch. Meanwhile the screen reads `m.home_formation` straight
out of the row and prints it.

So the two disagree, silently, and the screen is the one that lies.

Measured against the real squads, right now:

```
Da Newbreed FC, eleven standing 4-3-3

   picked    screen says   engine plays
   4-4-2     4-4-2         4-3-3    <-- wrong
   4-3-3     4-3-3         4-3-3    agree
   3-5-2     3-5-2         4-3-3    <-- wrong
   5-3-2     5-3-2         4-3-3    <-- wrong
   4-2-3-1   4-2-3-1       4-3-3    <-- wrong
   4-5-1     4-5-1         4-3-3    <-- wrong
   5-4-1     5-4-1         4-3-3    <-- wrong
```

**87 of 105** possible mid-match formation changes, across all fifteen human
clubs, would show a manager a shape his team is not playing. Every human club
has at least five of its seven choices silently ignored.

Two details worth keeping:

- **4-5-1 and 4-2-3-1 are the same shape to the engine.** Both are
  `(4, 5, 1)` in `lib/lineup.ts`. `shapeFor` scans the list in order on a
  non-exact match and 4-2-3-1 comes first, so an eleven that counts 4-5-1
  without being explicitly set to it resolves to **4-2-3-1, never 4-5-1**.
- Nothing moves a player when the shape changes. From 4-3-3, reaching 4-5-1
  means **two men move**; 5-3-2 means one. The manager must do each by hand
  through the per-player orders control, and until he has, the engine keeps
  playing the old shape behind a screen showing the new one.

**This is the thing that nearly cost the match**, and it is fixable without
touching the engine: print what `shapeFor` returns, not what was asked for.

## 2–3. Arranging and seeing the side

Neither is a bug; both are absent.

The engine already understands everything needed. Each player carries
`plays` (the slot his manager has put him in, which beats his natural
position) and `push`. The `orders` action sets `plays`, `push` and
`swapWith` for the match only. What is missing is any step between choosing
a shape and the men standing in it — and any view that shows where they are
standing.

Da Newbreed field **one centre back and two left backs**, so out-of-position
advice is not a hypothetical here.

## 4–5. Substitutions, pauses, and the window that gets spent

`lib/subQueue.ts` already lets a manager plan substitutions at any time, with
every rule `make_sub` will apply, so he is told at once rather than at the
break. That work shipped. Its own header states the limit plainly:

> the doing stays exactly where it was: the same `make_sub`, in the same
> pause

And the database enforces it (`supabase/migrations/025_no_injured_substitute.sql`):

```sql
if v_m.paused_until is null or v_m.paused_until <= now() then
  raise exception 'NOT_PAUSED';
```

So: planning is free, **execution costs a pause**. And `pause_now` charges
the window when the pause *starts*, not when a substitution lands. Thirty
seconds later the window is gone whether or not anything happened. That is
complaint 5 exactly — and it is the design working as written, not a counter
going wrong.

**One engine behaviour has to change**, and only one: a queued substitution
should execute at the next natural ball-out stoppage without opening a pause.
Everything else in this proposal is interface over rules that already exist.

The stoppages are already enumerated in `lib/liveMatch.ts`:

```
foul, yellow_card, red_card, corner, offside,
goal, own_goal, penalty_goal, penalty_missed, half_time
```

---

## The proposal

Four screens, phone-first, inside the existing Live Match page. The animated
pitch, pinned scoreboard, Done — Restart Play, commentary and the engine are
untouched. The tactical view is a **second tab**, not a replacement.

1. **Tactics tab** — the eleven by name, in their lines, with slot and
   fitness; the bench; one truth line reading *on the pitch now* against
   *saved in squad*.
2. **Change shape** — pick a shape, see exactly which men move, with the cost
   of each stated and nothing blocked.
3. **Queue a sub** — tap a player, pick a replacement, queue it. The match
   keeps running. "No pause used."
4. **The plan** — everything pending, each with Edit and Cancel, and the two
   counters a manager currently holds in his head.

### Phases

| Phase | What ships | Touches | Risk |
|---|---|---|---|
| **0** | Live Match prints the shape `shapeFor` returns; "saved" vs "on the pitch" labelled | one read path, one line of display | very low |
| **1** | Tactics tab: named XI, slots, fitness, bench | new UI only | low |
| **2** | Auto-arrange on shape change, with manual override | existing `orders` action | low |
| **3** | Queue executes at a stoppage without a pause | **new DB function + route** | medium |
| **4** | Persistent plan summary, Edit and Cancel | UI over `subQueue` | low |

**Phase 0 is worth shipping on its own.** It is a display fix, it removes the
lie, and it needs none of the rest.

**Phase 3 is the only one that touches the engine.** It wants a sibling to
`make_sub` that requires a stoppage minute instead of an open pause, applies
the queue in order so the side is never briefly illegal, keeps the five-sub
limit and the keeper rule, and reports per-change outcomes the way
`subQueue.Outcome` already describes. It must not change what a pause does,
so a manager who wants to stop play and think still can.

### What must not break

- 5 substitutions, 3 pause windows, 7 shapes, 4 tactics
- the animated pitch, the pinned head, Done — Restart Play, commentary
- `advanceLive` re-reading the XI each minute, which is what makes any of
  this work at all
- the WAT / local-time labels
- mid-match changes staying on the match and expiring at full time

### Open questions for Ola

1. Should a queued shape change also wait for a stoppage, or apply from the
   next minute as it does today?
2. When a sub is queued and then the man is injured before the stoppage, do
   the rest still go? (`subQueue` already says yes; worth confirming.)
3. Does auto-arrange pick the men, or propose and let him choose? The mockup
   proposes, with "Choose different men".
