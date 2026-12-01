# What the advertising boards would need from the database

> ## SUPERSEDED — this was answered, and the answer is migration 116
>
> Ola decided all three open questions on 1 December 2026 and asked for the
> implementation. It is `supabase/migrations/116_*.sql`, and the release notes
> are **[RELEASE-116.md](RELEASE-116.md)** — read that, not this.
>
> What he chose, against what is proposed below:
>
> | question | the answer |
> | --- | --- |
> | where artwork lives | a Supabase Storage bucket in the same project, uploaded through an owner-only route. There was no existing image service to reuse — the game had none at all |
> | what an impression means | **left exactly as it was**, and explained rather than changed. See RELEASE-116.md |
> | buying a particular face | **yes.** A `slot` column, and a board with an advert on it shows only its own |
>
> One thing 116 does that is not proposed anywhere below: a **fourth** column,
> `slot`, and an admin screen at `/admin/adverts` to fill all of them in
> without touching code. The three columns and the warning about the dropped
> function's permissions survived into 116 unchanged.
>
> This file is kept because the reasoning behind the shape is still the
> reasoning, and because the artwork proportions table below is the one a
> designer needs.

**Nothing in THIS file was ever applied.** It is the proposal that came first.
Branch `pitch-presentation`, 1 December 2026.

---

## Where things stand

`public.adverts` (migration 047) holds:

```
id  sponsor  body  bg  fg  weight  starts_at  ends_at  active  impressions  created_at
```

That is a board with **words and two colours**. `take_adverts(p_count)` picks
by weight, counts an impression on each row it returns, and hands back
`id, sponsor, body, bg, fg` — nothing else, because the return type is written
out column by column.

The preview shows three things the table has no room for:

| what the preview shows | what the table has |
| --- | --- |
| artwork on an advertising face | no column |
| a Visit/Shop link out of the panel | no column |
| "Shop" rather than "Visit" on the button | no column |

So the samples live in `lib/devSampleAds.ts`, which only `app/dev/pitch` and
a development-only `?sampleads=1` branch on the match page can reach, and
`lib/pitchAds.ts` ships with its `LINKS` map empty. On production today every
board is still words on a colour, nothing is tappable, and nothing leaves the
game. That is not a limitation I worked around — it is deliberate, and it
stays until this is decided.

**And there are now six faces, not four.** The far board, the near board and
the two hoardings are joined by the advertising tower and the raised screen,
the two freestanding structures either side of the ground. Those two are not
in the dealing, because their faces are portrait and about thirty-six stage
units across — four words autofitted into that come out around seven pixels
on a phone. They take artwork or they stay unsold, which makes `image_url`
the column that actually unlocks them.

---

## Proposed: three columns

```sql
alter table public.adverts
  add column if not exists image_url text,
  add column if not exists href      text,
  add column if not exists cta       text;

-- a board may only ever send somebody to an ordinary web address.
-- The client refuses anything else as well (lib/pitchAds.ts, linkOf), but a
-- rule that only lives in the client is a rule one bad row gets past.
alter table public.adverts
  add constraint adverts_href_is_web
  check (href is null or href ~* '^https://[^\s]+$');

alter table public.adverts
  add constraint adverts_image_is_web
  check (image_url is null or image_url ~* '^https://[^\s]+$');

-- the word on the button, and only a word
alter table public.adverts
  add constraint adverts_cta_is_a_word
  check (cta is null or cta in ('Visit', 'Shop'));
```

`https` only, not `http`: the site is served over TLS and a board that drops a
manager onto a plain-text page is a board that looks broken in his browser.

And `take_adverts` has to be told about them, because it names its columns:

```sql
create or replace function public.take_adverts(p_count integer default 6)
returns table (
  id uuid, sponsor text, body text, bg text, fg text,
  image_url text, href text, cta text
)
-- ... body unchanged except the final select, which gains the three columns
```

**Note for whoever applies this:** `create or replace` cannot change a
function's return type. It has to be `drop function public.take_adverts(integer)`
first, and the drop loses the ACL — so the `revoke`/`grant execute to
service_role` lines from 047 must be repeated in the same migration. Dropping
and recreating without them leaves the function executable by `anon`.

---

## Three decisions that are yours, not mine

### 1. Where the artwork lives

A Supabase Storage bucket (public read, service-role write) and `image_url`
holding the public URL. The alternative — a `data:` URI in the column — works
and needs no bucket, but every row is then tens of kilobytes travelling with
every match that opens, and an advertiser cannot be asked to produce one.

Whatever is chosen, the artwork has to be drawn for the FACE IT IS GOING ON,
because the board crops rather than squashes and the crop is centred — so an
advertiser's name can end up outside it. The three shapes, measured off
`structures()` and `slots()`:

| face | proportion | artwork |
| --- | --- | --- |
| a pitch-side hoarding | 96 × 98 units | ~240 × 255 |
| the advertising tower | 35 × 74 units | ~160 × 336 |
| the raised screen | 36 × 56 units | ~168 × 261 |

The far and near boards are long strips and take words rather than artwork.
If an advertiser is only ever going to supply one image, it should be the
hoarding shape: a hoarding advert dropped on a tower loses its sides, which
is survivable, while a tower advert on a hoarding loses its top and bottom,
which is usually the name.

### 2. What an impression now means

`take_adverts` counts one impression per advert **per match opened**. That was
exact when one advert went on one board. It is not exact now: a face holds a
playlist, so an advert served to a manager who closes the tab after ten
seconds never actually appeared, and one served to a manager who watches a
full replay appears several times.

Two honest options:

- **Leave it.** "Impressions" means "times served to somebody opening a
  match", which is what the 047 comment already says, and it is a number
  nobody can inflate.
- **Count turns.** A second column, incremented from the client each time an
  advert's fifteen seconds actually begins. Closer to airtime, but it is a
  number a browser reports, so it is a number a browser can lie about, and it
  needs a write path from the client that does not exist today.

I would leave it and say plainly what the number means. Changing it is a
decision about what you would be selling, not a technical one.

### 3. Whether an advertiser can buy a particular face

Today the dealing is automatic: `take_adverts` returns least-shown first, and
`boardsFor` deals round the four word-and-colour faces — far board, left
hoarding, right hoarding, near board — then round again. An advertiser cannot
ask for the left hoarding.

If they should be able to, that is a fourth column (`slot text` constrained to
the six names) and a rule for what happens when two advertisers buy the same
face. I have not proposed it, because nobody has asked to sell a specific
board and the dealing is fairer without it.

It does leave one loose end. The tower and the raised screen are outside the
dealing entirely, so once artwork exists something has to decide what goes on
them. The cheapest honest answer is that artwork-bearing adverts are dealt to
the structures first and words-only adverts to the four boards, which needs
no new column at all — but it is a choice about what is being sold, so it is
yours.

---

## What is NOT in this proposal

- No payment, billing or invoicing table.
- No self-service booking: adding an advertiser stays a row inserted by hand,
  as it is now.
- No analytics, click counting or tracking of any kind. The Visit button is a
  plain anchor with `rel="noopener noreferrer sponsored"` and nothing watches
  it.
- No change to row level security. The table stays closed, with no policies,
  read only through the service key.

---

## If and when it is approved

**Ola runs this, in the Supabase SQL editor.** Bench project
`zmbyehqbmvbooxrhxhkw` first, to see it apply cleanly; production project
`wsqkmdopnqsipteswngx` only after that, and only when the deploy window is
open. **It writes** — three columns, three constraints, and a dropped and
recreated function.

Until then nothing changes: no migration file has been added to
`supabase/migrations/`, and the branch's code works exactly as it does today
with the columns absent.
