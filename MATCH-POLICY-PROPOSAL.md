# The minimum side, the walkover, and when it starts

**Status: Release A shipped. Release B on its branch, switched off.**
`ENFORCE_SHORT_SIDES` is false; `MIN_PLAYERS` is still 3; migration 085 is
applied to no database. Release B lives on `walkover-and-short-sides`.

Ola's decisions from chat 60 are written in as rules, not options.

---

## 1. The rules

### Starting a match

> **Seven to eleven eligible players, exactly one of them a goalkeeper.**
> Only players who can actually take the field are counted.

**Eligible** means in the Starting XI and **not injured** (`injured_for = 0`).

**Low freshness is not ineligibility**, and the two are kept apart
deliberately. A tired man is available; he is simply worth less on the day,
which `onTheDay()` already prices. He counts towards the seven in full. Only
an injury takes a man off the sheet.

This also closes a hole: `playMatch` never filtered injuries, so an injured
man left in the eleven took the field. `cover_injuries()` swaps him out —
but only if the squad holds a fit replacement, which a thin squad does not.

### During a match

> **Seven men on the pitch is the floor. Below it the referee stops the
> match. It is never silently continued.**

Counted in **bodies on the pitch** — the eleven that started, less anyone
sent off. The result carries `abandoned: { minute, side, men }`, and an
abandoned match never resumes: its state is parked at 999 and it carries no
half-time and no full-time whistle, so it can never be mistaken for a played
result.

**The goalkeeper is not part of the running check.** Exactly one keeper is
required to *start*; a keeper sent off mid-match leaves an outfielder in the
gloves, as in football, and must not abandon the fixture.

### Two different things, kept apart

A fixture that never starts and a match stopped at minute 63 are not the
same event and must not be recorded as one.

| | **Pre-match forfeit** | **Abandonment in play** |
|---|---|---|
| When | checked once, at kickoff | checked every minute, as cards fall |
| Trigger | fewer than 7 eligible, or not exactly 1 fit keeper | fewer than 7 **on the pitch** |
| Keeper rule | applies — exactly one, fit | does **not** apply; an outfielder goes in goal |
| Existing score | there is none | **the score when it stopped is the starting point** |
| Awarded result | 3–0, or 0–0 if neither can start | 3–0 to the opponent, **unless they already lead by more, in which case the real score stands** |
| Player statistics | none, for anybody | **kept** — the football up to that minute was played |
| Fatigue | none | **kept** — those minutes were run |
| Injury rolls | none | **kept** for injuries already sustained; none rolled at a full time that never came |
| Rewards | none | none beyond the league points above |
| `matches.forfeit` | `home` / `away` / `both` | the same, plus the minute in `abandoned` |
| Events | no kickoff, no whistles | **everything up to the abandonment is kept**, including a half-time that already happened; nothing after it is written, and there is no full-time whistle |

**Why the score survives an abandonment and not a pre-match forfeit.** In a
pre-match forfeit no football existed, so crediting an appearance would be
inventing one. In an abandonment sixty-three minutes genuinely happened:
goals were scored, legs were run, a man was hurt. Erasing them would punish
the opponent, who did nothing wrong, and would silently delete a goal a
manager watched go in.

**The 3-goal clause** is football's own: a result is awarded to the
non-offending side unless they are already better off than the award, in
which case the real score stands. Without it, a side leading 5–0 when the
opponent collapses would be *reduced* to 3–0.

### Below the minimum

| | awarded | points | league table |
|---|---|---|---|
| **One side short** | **3–0** to the opponent | **3** to the opponent, 0 to the defaulter | ordinary **win** and **loss** |
| **Both sides short** | **0–0**, labelled a double forfeit | **0 each** | **neither a win, a draw nor a loss** |

**A double forfeit must never read as a goalless draw.** It increments
neither `drawn` nor the goal columns. A new `league_clubs.forfeited` counter
keeps the row self-consistent:

```
played = won + drawn + lost + forfeited
```

so the table page can rely on that identity instead of inferring a draw from
a gap. `matches.forfeit` holds `home`, `away`, `both` or null, and travels
into `match_archive` so the label survives the rollover.

### What an unplayed fixture does not produce

> **No player statistics, no fatigue, no injury rolls, no match-result
> coins.**

`apps`, `goals`, `assists` and `clean_sheets` are untouched for both clubs —
in particular the opponent's keeper gets no clean sheet for a match that did
not happen. Freshness does not drop. `injured_for` is neither rolled nor
ticked down. No coins are paid. There is no per-match coin reward in the
game, and season prizes come from `season_results` at the rollover, which
the points above already feed, so there is no separate rule to write.

### Sendings-off

> **Approved: each actual sending-off is an additional disadvantage.**

A side keeps `0.70 ^ (11 − men)` of its strength. Ten men is `TEN_MEN`
exactly, so chat 41's calibration is preserved to the bit. A second red now
costs a further 0.70 where the old engine gave it away free.

| men | 11 | 10 | 9 | 8 | 7 |
|---|---|---|---|---|---|
| keeps | 1.000 | 0.700 | 0.490 | 0.343 | 0.240 |

The red card **feeds the man-count** rather than multiplying beside it, so a
sent-off man cannot be charged for twice. That is structural, not a matter
of care.

---

## 2. The tests

All green. None touches production.

### `sim/short-handed.ts` — the engine change

- full strength **1200/1200 bit-identical** to the pre-change engine
- one red card **1162/1162 bit-identical**; only the 38 two-red matches moved
- fewer men has the intended effect: 10 men −0.96 goals (14.9σ) … 7 men −2.18 (32.1σ)

### `sim/below-the-minimum.ts` — the floor

- 300 ordinary matches, **0 abandoned**
- seven men plays; six does not, and the result names the side and the minute
- eleven less four reds is seven and plays on; less five is six and does not
- six against six is recorded as `both`, not whichever was checked first
- an abandoned match does not resume, and has no half-time or full-time
- a keeper sent off does not abandon the match
- injured is ineligible; **freshness 0 is still eligible**

### `sim/forfeit.ts` — the table and once-only processing

Run against the bench in a scratch schema, rolled back.

- one side short: 3–0, three points, ordinary win and loss, no `forfeited` mark
- both short: labelled, **zero points each, `drawn` did not move**, both
  counted as having played, both marked `forfeited`
- `played = won + drawn + lost + forfeited` after every case
- nothing else moved: apps, goals, freshness, an existing injury, coins
- **two real sessions racing**, with an unsafe control:

```
   the UNSAFE version (select, then update)
      sessions that claimed it   2
      points awarded to Beta     6   (3 would be correct)

   migration 085's version (one claiming UPDATE)
      sessions that claimed it   1
      points awarded to Beta     3
```

The control matters. Without it a passing race proves only that the race did
not happen to occur. The guard is the claiming `UPDATE ... WHERE status IN
('scheduled','pending')` itself: at READ COMMITTED it takes the row lock and
re-checks its own WHERE against the committed row, so exactly one caller
matches. A `select` then `update` is the mistake 084 was written to fix, and
the control shows it paying out twice.

### `sim/recover-below-the-floor.ts` — managers can recover

```
buy_player    v_size >= 28     caps the TOP only
sell_player   v_size <= 18     holds the floor

a club trimmed to 14:  buy_player succeeded, sell_player -> SQUAD_TOO_SMALL
```

Buying is open all the way down; selling is blocked at eighteen. A manager
who loses players can always rebuild and cannot dig himself deeper.

---

## 3. Two releases, and what is in each

### Release A — warnings only. `squad-readiness-warnings`

**7 files, 723 insertions. No engine file. No migration. No rule changes.**

```
app/api/dashboard/route.ts        the readiness payload
app/dashboard/page.tsx            renders the panel
app/dashboard/ReadinessPanel.tsx  the panel, shared with /dev
app/dev/readiness/page.tsx        every state, closed on production
app/dev/readiness/DevReadiness.tsx
lib/readiness.ts                  what to say -- pure
sim/readiness-note.ts             asserts every case
```

Not one line of match code. `git diff main --name-only` names no file under
`lib/engine/`, `lib/playMatch.ts` or `supabase/`. **This can ship on its own
and alters no match.**

The panel shows who retires, when the season turns, what the squad will be
left with, how short the bench is, and the transfer deadline — in WAT and
the manager's own clock. Inside a day of the deadline it changes from
stating it to *"Last chance to sign anyone"*.

The minimum-side copy sits behind `MIN_PLAYABLE_ANNOUNCED = false`, so no
rule is announced that is not in force.

### Release B — enforcement. `walkover-and-short-sides`

```
lib/engine/match-engine.ts   shortHanded(), MIN_ON_PITCH, abandonment
lib/engine/types.ts          Abandonment
lib/playMatch.ts             eligibility + the 7-11 rule, behind a flag
supabase/migrations/085_a_fixture_that_cannot_be_played.sql
sim/short-handed.ts  sim/below-the-minimum.ts  sim/forfeit.ts
```

It carries Release A beneath it, so the ship order is real rather than
asserted. **`ENFORCE_MINIMUM_SIDE` is `false`**, so merging it changes no
match either: the short-handed engine maths applies, but `MIN_PLAYERS`
stays 3 and no fixture can be forfeited.

**Still to build before B can be switched on:** the resolution path in
`/api/simulate-due` that decides a fixture is unplayable and calls
`resolve_forfeit`, the mid-match abandonment being written back from
`advanceLive`, and the fixtures and archive pages showing the label.

---

## 4. The one gap I cannot close

The recruitment functions were introspected on the **bench**. I cannot
introspect production and will not write to it. **Please run this read-only
query on production:**

```sql
select p.proname,
       (select string_agg(m[1], '   ')
          from regexp_matches(pg_get_functiondef(p.oid), 'v_size\s*[<>=]+\s*\d+', 'g') as m) as bounds
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('buy_player','sell_player');
```

Expect `buy_player → v_size >= 28` and `sell_player → v_size <= 18`. **If
`buy_player` carries a lower bound, the retirement change must not ship** —
managers below eighteen could not rebuild.

---

## 5. The plan, and the activation season

Seasons are one week, Sunday to Sunday, turning at 21:00 UTC.

**Release A shipped on 8 November 2026**, commit `979e12b`, deployment
`xk9c4gcjt`. Warnings only; no engine, retirement, selection or
match-resolution file was touched.

### Still to build before enforcement can be proposed

1. **the scheduler path** — `/api/simulate-due` deciding a fixture is
   unplayable and calling `resolve_forfeit`, including the retry behaviour
   when a club is short at 09:00 and fixed by 09:04
2. **writing an abandonment back** from `advanceLive`, with the 3-goal
   clause and the statistics-kept rule
3. **the displays** — fixtures, the league table and the archive showing a
   forfeit as a forfeit, and a double forfeit as neither a win nor a draw
4. **an end-to-end test** of all of it: scheduler, retries, concurrent
   calls, through to the league table and the rendered result

Until (4) is green there is nothing to propose, so the dates below are
**proposals, not a recommendation**. The recommendation comes when B is
complete, and it will be the earliest season boundary that still leaves a
full season of notice after the rule is both live and visible.

### What the dates would look like if B were finished during season 14

| Season | Dates | What happens |
|---|---|---|
| **13** | 9–15 Nov | **Release A, shipped.** Warnings only. |
| **14** | 16–22 Nov | Finish B: scheduler, live abandonment, displays, end-to-end test. Merge with the switch still off. |
| **15** | 23–29 Nov | **Enforcement on** at a season boundary, never mid-season. `MIN_PLAYABLE_ANNOUNCED` on with it, so the panel states a rule that is now true. Retirement replacements still automatic. |
| **16** | 30 Nov–6 Dec | The full season of notice: the rule live and visible, retirements still covered. |
| **17** | 7 Dec | **Retirement replacements removed.** |

Four seasons of retirement warnings, and one full season between the rule
going live and the safety net coming out.

**These are proposals.** If B slips a season, every date after it slips with
it. The notice period is counted from when the rule is *live and announced*,
not from when it was written.

### The switch

`ENFORCE_SHORT_SIDES` in `lib/engine/match-engine.ts` is the single switch.
`lib/playMatch.ts` imports it rather than keeping a copy, so it cannot be
half-thrown. Production sets nothing, so it is false there and in every
preview; the sim harnesses set `TACTIX_ENFORCE_SHORT_SIDES=1` to exercise
the enforced path. **Activation will be a committed change to that line** —
a rule that decides fixtures should be readable in a diff, not set quietly
in a dashboard.

### What stays automatic, permanently

- **initial onboarding squads** — a new manager still receives twenty-five
  players
- **AI club squad maintenance** — a youth for each retirement, then the side
  re-picked for its own shape

### What goes at activation

In `lib/ageing.ts`, confined to AI clubs: the XI backfill, the top-up to
eighteen, **and the goalkeeper generation**. Per your instruction the keeper
floor goes too, which means a human club can lose its last keeper — and the
walkover is the only thing that then catches it. That is exactly why it is
last in the order.

### Held at your instruction

- **the automatic bench repair.** Eleven of 26 clubs carry four to six
  substitutes; under this policy that is theirs to fix, and the panel now
  tells them.
- **the transfer window.** Unchanged. Worth noting for the record that it
  shuts Monday 23:00 UTC while matchday one kicks off Monday 09:00, so a
  club losing players at a Sunday rollover has only the overnight hours
  before it plays. Not changing it is a decision, not an oversight.
