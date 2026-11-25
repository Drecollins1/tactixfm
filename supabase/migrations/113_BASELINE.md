# 113's baseline — the production capture of 23 November 2026

Captured by `113_CAPTURE_PRODUCTION.sql`, run by Ola on **production**
(`wsqkmdopnqsipteswngx`) at **23:34:39 UTC / 00:34 WAT**. The raw result is
`113_CAPTURE_PRODUCTION.csv` beside this file.

**These bodies are the baseline 113 is written against and the text 113's
rollback restores.** The repository is not the rollback — 105 records
`apply_rollover` being hand-edited in production with two differences from the
repository and no migration to explain them.

## The ten bodies 113 edits

Each verified through the CSV round-trip: the stored text re-hashes to the
fingerprint the database reported.

| Function | md5 (LF-normalised) | lines |
|---|---|---|
| `apply_ageing(jsonb)` | `28888dfdb9efebdccd7e17e5b0eebb5a` | 140 |
| `buy_player(uuid, uuid, integer)` | `d7dd86e0e52786cb483759adc9be6a23` | 50 |
| `complete_offer(uuid)` | `f8c7e90d9683d6808cb952a8517a3033` | 195 |
| `finish_matches()` | `8494827a974c85108907afe04f19e3db` | 73 |
| `loan_accept(uuid, uuid)` | `9a8ca8d33d8ed129dccc179e07e249e9` | 144 |
| `offer_for_star(uuid, uuid, integer)` | `e3a96fd493ec7fcad8c99b12f4acce89` | 71 |
| `promote_prospect(uuid, uuid)` | `f1ab26c49f18985f01b46c5608669260` | 34 |
| `resolve_forfeit(uuid, text)` | `e989fd1b473e9c2bdabfae410bfc3908` | 56 |
| `respond_offer(uuid, uuid, text, integer)` | `d7b1b4e31bf8b557012a646e8c598b01` | 114 |
| `sell_player(uuid, uuid, integer)` | `7f8db34ae853df72d708b7fe144f5c1f` | 47 |

`loan_accept`'s fingerprint matches what 111 installed and 112's release-day
read re-confirmed, which is the one independent cross-check available.

## All twelve of 110's splices are LIVE in production

`110-8b`, `110-9`, `110-10`, `110-11`, `110-12`, `110-13`, `110-14`, `110-17`,
`110-18`, `110-19`, `110-21`, `110-21a` — every one present, and the census
counts **10** functions carrying a `/* 110- */` marker, the same figure 112's
release-day check required.

So the composed behaviour this design was written against is the behaviour
running:

- `sell_player`'s floor counts **own players only** (`110-10`) and refuses a
  borrowed man outright (`110-9`)
- `buy_player`, `offer_for_star` and `promote_prospect` use `squad_load`
  (`110-11`, `110-12`, `110-13`)
- `respond_offer` and `complete_offer` take `loan_lock` — **matches → clubs**
  — *before* the offer row (`110-21`, `110-21a`, `110-17`), which is the
  deadlock repair that must not be undone
- the seller's credit lines 113 replaces are inside `110-18` / `110-19`

## Production and the bench are functionally identical

Keyed on **name and argument list** — `player_price` and `sell_value` are each
**overloaded** (a one-argument and a two-argument form), and an earlier
comparison keyed on name alone reported false differences.

| | |
|---|---|
| Identical fingerprints | **24 of 26** |
| Differing | **2** — `finish_matches()` and `resolve_forfeit(uuid, text)` |

Both differences are **comments only**. Stripping comments and blank lines:

| | production | bench | code md5 |
|---|---|---|---|
| `finish_matches` | 73 → **66 code lines** | 84 → **66** | `2a2aaabb0dd3cdd909660d4c9f710669` — identical |
| `resolve_forfeit` | 56 → **49 code lines** | 70 → **49** | `20b6d808bf30a4783251802878fee2a4` — identical |

Production carries no lines the bench lacks. The bench simply has the comment
blocks; production's bodies were installed without them.

**This matters for the test plan: bench testing is meaningful for every path
113 touches**, because the executable text is the same on both.

## Every name 113 would create is free

Zero collisions, on production and on the bench: the six tables
(`wage_activation`, `match_finances`, `wage_credits`, `wage_ledger`,
`wage_grants`, `wage_protection`), the nine functions, the immutability
trigger, and `relief_applied`.

## Size, for the record

| | |
|---|---|
| Managed clubs | **36** |
| Paid players at managed clubs | **809** |
| Matches this season | 1,900 |
| Loans running | 5 |

## One pre-existing exposure, noted not changed

`player_price` and `sell_value` — both overloads — carry `=X/postgres`, which
is **EXECUTE granted to PUBLIC**, plus `anon` and `authenticated`. They are
immutable arithmetic with no data access, so the risk is low, and 113 does not
touch their grants. Recorded because 112's verification treated a PUBLIC grant
as a stop condition, and these predate it.

---

## The two capital functions — the capture of 24 November 2026

`upgrade_stadium` (019) and `upgrade_training` (033) were **not** in the
23 November capture. 113 grew into them afterwards, when the approved
capital-spending rule had to be enforced somewhere and those two turned out
to be the only paths in the game that spend coins on something that is not a
player.

Captured by `113_CAPTURE_CAPITAL.sql`, run by Ola on **production**
(`wsqkmdopnqsipteswngx`) at **12:12:45 UTC / 13:12 WAT** on 24 November. The
raw result is `113_CAPTURE_CAPITAL.csv`.

| Function | md5 (LF-normalised) | lines | ACL |
|---|---|---|---|
| `upgrade_stadium(p_manager uuid)` | `b679e90879a16827300e5f0e2bec07ea` | 35 | `postgres`, `service_role` |
| `upgrade_training(p_manager uuid)` | `29d383b0ff591b89e71b26ae7738d418` | 26 | `postgres`, `service_role` |

Both verified through the CSV round-trip: the stored text re-hashes to the
fingerprint the database reported. Both are `volatile`, `security invoker`,
`search_path=public`, returning `jsonb`, and there is exactly one function of
each name — an overload would have stopped the migration.

### The splice will land

The **full two-line anchor** — not the fragment the editor is asked about,
but the text `splice_once` actually matches — appears **exactly once** in
each body. Neither carries a `113-` marker, so neither has been spliced.

Both bodies carry **CRLF**, which is why `splice_once` normalises `chr(13)`
out before matching: a multi-line anchor written with bare newlines would
otherwise match nothing at all in text that plainly contains it.

### Production is the bench minus 113's one line, character for character

| | |
|---|---|
| bench `upgrade_stadium` minus `/* 113-12 */`'s line | `b679e90879a16827300e5f0e2bec07ea` |
| production `upgrade_stadium` | `b679e90879a16827300e5f0e2bec07ea` |
| bench `upgrade_training` minus `/* 113-13 */`'s line | `29d383b0ff591b89e71b26ae7738d418` |
| production `upgrade_training` | `29d383b0ff591b89e71b26ae7738d418` |

So every bench test of the capital gate is meaningful for production, and the
splice is proven to add exactly one line and change nothing else.

### One correction to what was reported before this capture

On **the bench**, `upgrade_training` carries `=X/postgres` plus `anon` and
`authenticated` — EXECUTE granted to PUBLIC — because 033 has no `revoke`
lines where 019 has them. I reported that as a possible production exposure.

**Production does not have it.** Production's ACL is
`{postgres=X/postgres,service_role=X/postgres}` on both functions: locked
down, as `upgrade_stadium` is. The open grant is a bench artefact and nothing
more. `113_WITHDRAW.sql` restores the captured ACL, which on the bench means
tightening it to match production — the right direction, and a no-op on
production itself.
