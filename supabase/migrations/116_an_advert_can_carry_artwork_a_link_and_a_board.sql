/*
  116_an_advert_can_carry_artwork_a_link_and_a_board.sql

  Tactix FM: an advert can carry artwork, a destination and a board of its own.

  WHO RUNS IT: Ola, in the Supabase SQL editor.
  WHICH PROJECT: the bench (zmbyehqbmvbooxrhxhkw) FIRST, to see it apply
    cleanly and to test the journey end to end. PRODUCTION
    (wsqkmdopnqsipteswngx) only after that, and only in a deploy window.
  WHAT IT DOES: WRITES. Four nullable columns on public.adverts, four check
    constraints, one storage bucket, and take_adverts dropped and recreated
    so it can return the new columns. It changes NO existing row and deletes
    nothing.

  -------------------------------------------------------------------------
  WHY A DROP AND NOT A `create or replace`

  `create or replace function` cannot change a function's return type, and
  this one gains three columns. So it has to be dropped first -- AND THE DROP
  TAKES THE PERMISSIONS WITH IT. 047 revoked execute from public, anon and
  authenticated and granted it to service_role alone; recreate the function
  without repeating those two lines and it comes back executable by every
  signed-in browser on the internet. They are repeated at the bottom. Do not
  remove them.

  THE WHOLE THING IS ONE TRANSACTION, which matters for one reason: between
  the drop and the create the function does not exist, and /api/adverts calls
  it on every match opened. Inside a transaction that window is milliseconds,
  and the route already answers an empty list rather than an error if it is
  unlucky -- a match opened in that instant shows house boards. Nothing
  breaks and nothing is logged as an error.

  SAFE IN EITHER ORDER with the application deploy. Old app against this
  schema: it receives three extra columns it does not read, and ignores them.
  New app against the old schema: image_url, href, cta and slot come back
  undefined, every advert is treated as text-only and unassigned, and the
  boards behave exactly as they do today. There is no moment where one half
  needs the other.
*/

begin;

-- ---------------------------------------------------------------------
-- 1. THE COLUMNS. All nullable, no defaults: every advert that exists
--    today stays exactly what it is -- words on a colour, going nowhere,
--    dealt to whichever board the rotation gives it.
-- ---------------------------------------------------------------------

alter table public.adverts
  add column if not exists image_url text,
  add column if not exists href      text,
  add column if not exists cta       text,
  add column if not exists slot      text;

comment on column public.adverts.image_url is
  'Artwork for the board face. https only. Usually an object in the adverts '
  'storage bucket; an address somewhere else is allowed. Null means the board '
  'paints the words in bg/fg, as it always has.';
comment on column public.adverts.href is
  'Where the Visit/Shop button in the advert panel goes. https only. Null '
  'means the board is painted but is not tappable and leads nowhere.';
comment on column public.adverts.cta is
  'The word on that button: Visit or Shop. Null reads as Visit.';
comment on column public.adverts.slot is
  'The board this advert is bought on. Null means it is dealt round the four '
  'word-and-colour boards with the rest. A board with any advert assigned to '
  'it shows ONLY its assigned adverts, taking turns.';

-- ---------------------------------------------------------------------
-- 2. THE RULES, in the database and not only in the client.
--
--    lib/pitchAds.ts refuses anything that is not an ordinary web address
--    too, but a rule that lives only in the client is a rule that one bad
--    row gets past. https and not http: the game is served over TLS and a
--    board that drops a manager onto a plain-text page looks broken in his
--    browser and warns him about us.
-- ---------------------------------------------------------------------

alter table public.adverts drop constraint if exists adverts_href_is_web;
alter table public.adverts
  add constraint adverts_href_is_web
  check (href is null or href ~* '^https://[^\s]+$');

alter table public.adverts drop constraint if exists adverts_image_is_web;
alter table public.adverts
  add constraint adverts_image_is_web
  check (image_url is null or image_url ~* '^https://[^\s]+$');

alter table public.adverts drop constraint if exists adverts_cta_is_a_word;
alter table public.adverts
  add constraint adverts_cta_is_a_word
  check (cta is null or cta in ('Visit', 'Shop'));

/*
  THE SIX FACES, named exactly as lib/pitchAds.ts names them. A typo here is
  an advert that is bought, paid for, served, counted as an impression and
  painted nowhere -- so the spelling is the database's business, not the
  admin form's alone.

    far            the long board behind the far goal
    near           the long board along the near touchline
    city-left      the big hoarding on posts, left
    city-right     the big hoarding on posts, right
    tower-left     the freestanding advertising tower
    screen-right   the freestanding raised screen

  The last two are portrait and about thirty-six stage units across. They
  are not in the automatic dealing because four words at that size come out
  near seven pixels on a phone -- they want artwork. Assigning a text-only
  advert to one is allowed, because it is Ola's board to sell, and the admin
  form says plainly what it will look like.
*/
alter table public.adverts drop constraint if exists adverts_slot_is_a_board;
alter table public.adverts
  add constraint adverts_slot_is_a_board
  check (slot is null or slot in (
    'far', 'near', 'city-left', 'city-right', 'tower-left', 'screen-right'
  ));

-- an advert bought on a board is looked up by board
create index if not exists adverts_slot_idx on public.adverts (slot) where slot is not null;

-- ---------------------------------------------------------------------
-- 3. THE FUNCTION. Same selection, same weighting, same impression count,
--    three more columns on the way out.
--
--    IMPRESSIONS ARE UNCHANGED AND DELIBERATELY SO. One row still gets one
--    increment per match opened, counted when the advert is SERVED, not
--    when it is looked at -- which is the only one of the two anybody can
--    honestly promise. Rotation does not touch this: an advert that takes
--    its fifteen-second turn four times in one viewing is still one
--    impression, and an advert served to somebody who closes the tab after
--    five seconds is also one. See RELEASE-116.md.
-- ---------------------------------------------------------------------

drop function if exists public.take_adverts(integer);

create function public.take_adverts(p_count integer default 6)
returns table (
  id uuid, sponsor text, body text, bg text, fg text,
  image_url text, href text, cta text, slot text
)
language plpgsql
set search_path to 'public'
as $function$
declare
  v_ids uuid[];
begin
  select array_agg(a.id) into v_ids
  from (
    select x.id
      from adverts x
     where x.active
       and (x.starts_at is null or x.starts_at <= now())
       and (x.ends_at is null or x.ends_at > now())
     order by random() ^ (1.0 / x.weight) desc
     limit greatest(1, least(p_count, 12))
  ) a;

  if v_ids is null then
    return;
  end if;

  update adverts set impressions = impressions + 1 where adverts.id = any(v_ids);

  return query
    select a.id, a.sponsor, a.body, a.bg, a.fg,
           a.image_url, a.href, a.cta, a.slot
      from adverts a
     where a.id = any(v_ids);
end;
$function$;

-- REPEATED FROM 047 BECAUSE THE DROP ABOVE THREW THEM AWAY.
revoke all on function public.take_adverts(integer) from public, anon, authenticated;
grant execute on function public.take_adverts(integer) to service_role;

commit;

-- ---------------------------------------------------------------------
-- 4. SOMEWHERE TO PUT THE ARTWORK.
--
--    The game had no image storage of any kind before this -- no bucket, no
--    uploads, no remote images configured. Rather than add a second vendor
--    for one feature, the artwork goes in a Supabase Storage bucket in this
--    same project: same keys, same dashboard, nothing new to pay for or
--    sign in to.
--
--    PUBLIC READ, because a board on a public match page has to be
--    fetchable by anyone looking at it. NO WRITE POLICY AT ALL, so nothing
--    can be put in it except through /api/admin/adverts/artwork, which is
--    owner-gated and uses the service key. Same shape as every other table
--    here: RLS on, no policies, the server is the only writer.
--
--    The size and type limits are set twice on purpose -- here, where they
--    cannot be bypassed, and in the upload route, where they can produce a
--    readable error instead of a 400 from storage.
--
--    This is OUTSIDE the transaction: storage.buckets lives in another
--    schema and a failure here (for instance if the Storage extension is
--    not enabled on the project) should not roll back the columns. If it
--    does fail, create the bucket by hand in Dashboard -> Storage with the
--    name `adverts`, public read, and nothing else changed.
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('adverts', 'adverts', true, 524288,
        array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
