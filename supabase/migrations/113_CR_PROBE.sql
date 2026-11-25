-- 113_CR_PROBE.sql  --  READ-ONLY.  One DO block.  It selects from pg_proc and
-- raises notices.  It creates nothing, writes nothing and executes no dynamic
-- SQL.  There is no transaction to leave open and nothing to roll back.
--
-- WHAT IT IS FOR
--
-- 113_DRY_RUN.sql failed on production at its first splice with "found 0",
-- against a body that demonstrably contains the anchor exactly once.  The
-- proposed explanation is that the SQL editor submits the file with CRLF line
-- endings, so the two-line anchor literal arrives containing a carriage
-- return while splice_once compares it against a body it has already
-- CR-normalised.
--
-- THAT IS A HYPOTHESIS UNTIL THE SUBMITTED BYTES ARE MEASURED.  This file
-- measures them, in the same editor, in the same kind of literal, against the
-- same production body.  It settles the question either way.
--
-- READ THE NOTICES, not the results grid.  Open Messages / Notices.
--
-- WHAT EACH NOTICE MEANS
--
--   probe 1  a two-line literal written with a plain newline, single-quoted,
--            exactly as 113's anchors are written.  len 3 and hex 610a62 mean
--            the editor submitted LF.  len 4 and hex 610d0a62 mean it
--            submitted CRLF, and the carriage return is in the literal.
--   probe 2  the same, dollar-quoted, to show whether the quoting style makes
--            any difference to what arrives.
--   probe 3  THE REAL ANCHOR, character for character as 113 writes it,
--            measured as submitted.
--   probe 4  the real comparison splice_once performs today: the anchor as
--            submitted, counted in production's resolve_forfeit body after
--            that body has been CR-normalised.  If the hypothesis is right
--            this reports 0, reproducing the failure exactly.
--   probe 5  the same count with the anchor ALSO CR-normalised -- which is
--            the whole of the proposed repair.  If this reports 1 while
--            probe 4 reports 0, the diagnosis and the fix are both
--            established on production itself, read-only.
--
-- If probe 4 reports 1, the hypothesis is WRONG and the real cause is
-- something else.  Send me the notices either way.

do $do$
declare
  sq      text := 'a
b';
  dq      text := $probe$a
b$probe$;
  anchor  text := '  return jsonb_build_object(
    ''claimed'', true,';
  body_lf text;
  n_as_is integer;
  n_fixed integer;
begin
  raise notice '--- 113 CR PROBE, read-only ---';

  raise notice 'probe 1  single-quoted two-line literal: len %, cr at %, hex %',
    length(sq), position(chr(13) in sq), encode(convert_to(sq, 'UTF8'), 'hex');

  raise notice 'probe 2  dollar-quoted two-line literal: len %, cr at %, hex %',
    length(dq), position(chr(13) in dq), encode(convert_to(dq, 'UTF8'), 'hex');

  raise notice 'probe 3  the real anchor as submitted: len %, carriage returns %',
    length(anchor),
    (length(anchor) - length(replace(anchor, chr(13), '')));

  select replace(p.prosrc, chr(13), '')
    into body_lf
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'resolve_forfeit';

  if body_lf is null then
    raise notice 'probe 4  resolve_forfeit NOT FOUND -- stop, something else is wrong';
    return;
  end if;

  n_as_is := (length(body_lf) - length(replace(body_lf, anchor, '')))
             / greatest(length(anchor), 1);

  n_fixed := (length(body_lf)
              - length(replace(body_lf, replace(anchor, chr(13), ''), '')))
             / greatest(length(replace(anchor, chr(13), '')), 1);

  raise notice 'probe 4  anchor AS SUBMITTED, found in LF-normalised body: % time(s)',
    n_as_is;
  raise notice 'probe 5  anchor ALSO CR-stripped, found in same body: % time(s)',
    n_fixed;

  if n_as_is = 0 and n_fixed = 1 then
    raise notice 'VERDICT  reproduced: the submitted anchor carries carriage returns, the body does not. Stripping CR from the anchor is the fix.';
  elsif n_as_is = 1 then
    raise notice 'VERDICT  NOT reproduced: the anchor matches as submitted. The CRLF explanation is wrong and the cause is elsewhere.';
  else
    raise notice 'VERDICT  neither: as-is % and CR-stripped %. Investigate before changing anything.',
      n_as_is, n_fixed;
  end if;

  raise notice '--- end of probe, nothing was changed ---';
end $do$;
