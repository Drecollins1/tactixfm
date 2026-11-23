/**
 * Tactix FM — what the committing half of a bench harness changed, captured
 * by the database itself
 *
 * WHY IT EXISTS AT ALL. Most harnesses in sim/ run inside one transaction
 * that always rolls back, so they need no clean-up. One that proves a
 * transaction BLOCKS another cannot: it needs two connections, so it has to
 * commit. The loan harness's concurrency phase did, and tidied up afterwards
 * from memory -- an unqualified `update managers set coins`, a restore to a
 * number nobody recorded, a `select true` left over transfer_window_open, and
 * deletes by `interval '1 hour'`.
 *
 * THE FIRST FIX WAS A JOURNAL OF ITS OWN READING, and it was not enough.
 * It recorded a SUPERSET up front -- every player at the staged clubs, every
 * manager on the bench -- and worked out what the phase had CREATED by
 * comparing id lists before and after, scoped to those clubs. Five things
 * were wrong with that, and all five are the same mistake: it was guessing
 * from the shape of the database instead of being told.
 *
 *   1. "created" meant "here now and not here before, at one of these
 *      clubs". Another session writing to a shared bench in the same minutes
 *      is indistinguishable from the test's own work.
 *   2. it restored EVERY manager, because it had recorded every manager --
 *      including ones the test never touched.
 *   3. it deleted only `loan` and `loan_return` transfers, while the phase
 *      completes real purchases, which write a `transfer` row of another
 *      type, and buy_player writes market_log and free_signings.
 *   4. it compared two or three columns per row and called that restored.
 *   5. a mismatch came back as a message in a list, and the caller cleared
 *      the journal anyway -- so the one record of what to put back was
 *      deleted precisely when it was still needed.
 *
 * SO THE DATABASE KEEPS THE RECORD NOW. For the length of the phase, an
 * AFTER INSERT/UPDATE/DELETE trigger on every table in play writes the row's
 * id -- and, for a change or a removal, the WHOLE OLD ROW as jsonb -- into
 * public.__tactix_test_writes. First write per row wins, so what is stored
 * is the state before the test touched it.
 *
 * That gives, exactly and without inference:
 *
 *   - the rows the test CREATED, by id, whoever else was writing at the time;
 *   - the rows the test CHANGED, and only those;
 *   - every side effect, in every table watched, whatever its type;
 *   - every column, because the whole row was kept;
 *   - and a record that lives on the bench, so a process that dies leaves it
 *     behind rather than taking it with it.
 *
 * RESTORED MEANS IDENTICAL. Every column of every captured row is compared
 * after being written back, and any difference THROWS. The journal file and
 * the capture table are kept when it throws; they are removed only after a
 * restore that verified clean. A restore cannot report success it did not
 * have, and it says nothing about damage done before this run started --
 * see sim/loan-harness-repair.ts for that, which is a different question.
 */
import {
  existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const JOURNAL = '.110-bench/section-u.json'
/** the capture table, named like the marker table sim/benchOnly.ts checks */
export const AUDIT = '__tactix_test_writes'

/**
 * Every table the committing phase can reach, directly or through a
 * function. Each must have a single uuid `id`; sim/bench-id-columns.ts
 * prints which do. free_signings has none and is handled by digest below.
 */
export const WATCH = [
  'clubs', 'managers', 'players', 'matches',
  'loans', 'offers', 'transfers', 'notifications',
  'market_log', 'shortlists', 'star_offers',
]
/** no id column, so it is checksummed rather than captured row by row */
export const UNKEYED = ['free_signings']

export interface Journal {
  startedAt: string
  /** a function this phase replaces, and its definition BEFORE it did */
  functions: { name: string; def: string }[]
  /** the tables the capture trigger is attached to */
  watched: string[]
  /**
   * This run's id. Only a session whose `tactix.capture` GUC holds it has
   * its writes recorded -- which is what keeps the clean-up off another
   * session's work.
   */
  runId: string
  /**
   * ALWAYS EMPTY, AND KEPT ONLY SO AN OLD JOURNAL STILL PARSES.
   *
   * It used to hold roles whose writes were captured as well, for the app's
   * connection pool. That made the capture record every write by those roles
   * on a shared bench -- withdrawn on 20 November. beginCapture refuses a
   * non-empty list and the trigger does not consult it, so a journal
   * carrying one cannot bring the behaviour back.
   */
  roles: string[]
  /** tables with no id: row count and digest, taken before the phase */
  unkeyed: { table: string; rows: number; digest: string }[]
  /**
   * The caller's own context, for a staging script whose later invocations
   * need to remember which clubs it claimed. Nothing in here is used for
   * restoring -- the capture table decides that -- so a wrong note cannot
   * put a wrong value back.
   */
  notes?: Record<string, unknown>
}

interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>
}

/** A restoration that did not come out identical. The journal is KEPT. */
export class RestoreFailed extends Error {
  readonly lines: string[]
  constructor(lines: string[]) {
    super(lines[0] ?? 'the bench was not restored')
    this.name = 'RestoreFailed'
    this.lines = lines
  }
}

/* ------------------------------------------------------------------ file */

export type JournalState =
  | { kind: 'absent' }
  | { kind: 'malformed'; why: string }
  | { kind: 'present'; journal: Journal }

/**
 * ABSENT AND MALFORMED ARE NOT THE SAME ANSWER. The first version returned
 * null for both, so a half-written file -- the likeliest thing a killed
 * process leaves -- read as "nothing was staged" and the next run started on
 * a dirty bench with no record of what to put back.
 */
export function journalState(file = JOURNAL): JournalState {
  if (!existsSync(file)) return { kind: 'absent' }
  let text: string
  try { text = readFileSync(file, 'utf8') } catch (e) {
    return { kind: 'malformed', why: `it cannot be read: ${String((e as Error).message)}` }
  }
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch (e) {
    return { kind: 'malformed', why: `it is not JSON: ${String((e as Error).message)}` }
  }
  const j = parsed as Partial<Journal>
  if (typeof j?.startedAt !== "string" || typeof j?.runId !== "string"
    || !Array.isArray(j?.watched) || !Array.isArray(j?.roles)
    || !Array.isArray(j?.functions) || !Array.isArray(j?.unkeyed)) {
    return { kind: 'malformed', why: 'it is JSON but not a journal (missing fields)' }
  }
  return { kind: 'present', journal: j as Journal }
}

/**
 * EVERY JOURNAL ON DISK, not just the harness's.
 *
 * The repair tool looked only at section-u.json. With a browser journey
 * legitimately staged -- its journal is journey.json -- it therefore found no
 * file, saw rows in the capture table, and took the "rows only, function
 * definitions unknown" path: it restored the rows and left the window stub,
 * when a complete journal was sitting next to it the whole time. Caught by
 * doing it: the journey staging was undone under me.
 *
 * So the question is "is ANY journal on disk", and more than one is its own
 * answer rather than a guess.
 */
export function findJournals(dir = '.110-bench'): {
  file: string; state: JournalState
}[] {
  if (!existsSync(dir)) return []
  const out: { file: string; state: JournalState }[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    const file = `${dir}/${name}`
    const state = journalState(file)
    if (state.kind !== 'absent') out.push({ file, state })
  }
  return out
}

export function writeJournal(j: Journal, file = JOURNAL): void {
  const dir = dirname(file)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify(j, null, 2), 'utf8')
}

/** Only ever called after a restore that verified clean. */
export function clearJournal(file = JOURNAL): void {
  if (existsSync(file)) unlinkSync(file)
}

/* --------------------------------------------------------------- capture */

const PUT_BACK = 'public.__tactix_test_put_back'
const DIFF = 'public.__tactix_test_diff'
const WATCH_FN = 'public.__tactix_test_watch'

async function digestOf(c: Queryable, table: string) {
  const r = await c.query(
    `select count(*)::int as rows,
            coalesce(md5(string_agg(t.line, '' order by t.line)), '') as digest
       from (select md5(x::text) as line from public.${table} x) t`)
  const row = (r.rows[0] ?? {}) as { rows: number; digest: string }
  return { table, rows: Number(row.rows ?? 0), digest: String(row.digest ?? '') }
}

/**
 * Which tables still carry the capture trigger.
 *
 * AN EMPTY CAPTURE TABLE IS NOT A CLEAN BENCH. A run that died before its
 * first write leaves the trigger live and the table at zero rows, and the
 * repair tool read that as "no run is mid-flight" -- while every write by
 * every other harness from then on was being recorded into a table nobody
 * was going to read. The apparatus being INSTALLED is the condition, not the
 * apparatus having caught anything.
 */
export async function captureInstalled(c: Queryable): Promise<string[]> {
  const r = await c.query(
    `select c.relname as tbl from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and t.tgname = '__tactix_test_watch_t'
      order by c.relname`)
  return (r.rows as { tbl: string }[]).map((x) => x.tbl)
}

/** how many rows the capture table holds; null means the table is absent */
export async function captureRows(c: Queryable): Promise<number | null> {
  const t = await c.query(
    `select count(*)::int as n from information_schema.tables
      where table_schema='public' and table_name=$1`, [AUDIT])
  if (((t.rows[0] ?? {}) as { n: number }).n === 0) return null
  const r = await c.query(`select count(*)::int as n from public.${AUDIT}`)
  return Number(((r.rows[0] ?? {}) as { n: number }).n ?? 0)
}

/**
 * Install the capture, record the function definitions the phase will
 * replace, and write the journal file -- in that order, so the file exists
 * before the first change and the trigger is live before the first write.
 */
/**
 * The three database-side helpers the capture needs. Exported on its own so
 * that sim/capture-selftest.ts can replace one with a stub, prove the
 * verification notices, and then put the real one back -- a clean-up that
 * cannot fail is not a check, and the only way to show it can fail is to
 * break it on purpose.
 */
export async function installCaptureHelpers(
  c: Queryable, runId: string,
): Promise<void> {
  /**
   * WHOSE WRITE IS IT? The trigger fires for EVERY session, and the first
   * version recorded every one of them -- so the clean-up would have deleted
   * another session's inserted rows and reverted its updates, on a shared
   * bench, while reporting a clean restore. Explicit ids do not help with
   * that at all: they are precise about WHICH row and say nothing about
   * whose.
   *
   * SO A WRITE IS THIS RUN'S IF, AND ONLY IF, THE SESSION SAYS SO:
   * tactix.capture matches this run's id. A GUC is per connection, so the
   * test sets it on the connections it owns and nothing else has it.
   *
   * THERE WAS A SECOND WAY IN AND IT IS GONE. A role allow-list used to opt
   * the app's connections in by name, because the browser journey drives
   * the app and PostgREST's pool cannot be tagged -- it hands each request
   * to `service_role`. That made the capture record EVERY service_role
   * write on this shared bench while a journey was staged, which is to say
   * it was not scoped at all for the duration: another dev server's work
   * would have been captured and undone with the test's.
   *
   * Ola, 20 November: "Remove or disable that broad role-capture mode on the
   * shared bench. Do not rerun it there." So the trigger no longer consults
   * the role at all, and beginCapture REFUSES a non-empty allow-list -- a
   * refusal in code rather than a convention, so it cannot be turned back on
   * by editing a journal or passing an argument.
   *
   * A browser journey on this bench is therefore not available, and nothing
   * here should be called isolated. Doing one properly needs either a
   * genuinely separate database or capture scoped to the individual request;
   * neither is built, and neither is worth building to repeat UI checks that
   * are already recorded (see the notes for round two and round four).
   *
   * FIRST WRITE PER ROW WINS, which is what `on conflict do nothing` buys:
   * a row inserted and then changed is recorded as an insert (so it is
   * deleted), and a row changed twice keeps the state before the first
   * change.
   */
  /**
   * AND THE BACKEND IS RECORDED WITH EVERY ROW.
   *
   * TEST_PG goes through Supabase's pooler in SESSION mode, and session
   * state there can outlive the client that set it: a fresh client picked up
   * a connection still carrying a `tactix.capture` value another process had
   * written. That is why `releaseCapture` clears the tag before any
   * connection closes, why the run id is a fresh uuid every time (so a
   * leaked tag from an earlier run can never match a later one), and why the
   * only remaining hazard is a HARD-KILLED process -- which leaves the
   * journal and the capture table behind anyway, for the repair tool.
   *
   * The pid is not a security boundary -- a reused server connection keeps
   * its pid -- it is EVIDENCE. The restore reports how many distinct
   * backends the captured writes came from, so a writer nobody expected
   * shows up in the output instead of being invisible.
   */
  await c.query(`
    create or replace function ${WATCH_FN}() returns trigger
    language plpgsql as $fn$
    declare mine boolean;
    begin
      mine := coalesce(current_setting('tactix.capture', true), '')
              = '${runId}';
      if not mine then
        if tg_op = 'DELETE' then return old; end if;
        return new;
      end if;

      if tg_op = 'INSERT' then
        insert into public.${AUDIT} (tbl, row_id, op, old_row, backend)
        values (tg_table_name, new.id, 'insert', null, pg_backend_pid())
        on conflict (tbl, row_id) do nothing;
        return new;
      end if;
      insert into public.${AUDIT} (tbl, row_id, op, old_row, backend)
      values (tg_table_name, old.id, lower(tg_op), to_jsonb(old), pg_backend_pid())
      on conflict (tbl, row_id) do nothing;
      if tg_op = 'DELETE' then return old; end if;
      return new;
    end $fn$`)

  /**
   * Write every column of a captured row back -- or, if the test DELETED it,
   * put the whole row back.
   *
   * GET DIAGNOSTICS, NOT `if not found`. A dynamic EXECUTE does not set
   * FOUND: the first version read whatever FOUND was left at by the
   * `select ... into cols, sel` above it, which is always true, so the insert
   * branch was unreachable and a deleted row was never put back at all. The
   * verification would have caught it -- the diff reports __row: missing and
   * the restore throws -- so nothing could have passed quietly, but the
   * restore itself was broken.
   */
  await c.query(`
    create or replace function ${PUT_BACK}(p_tbl text, p_id uuid, p_old jsonb)
    returns text language plpgsql as $fn$
    declare cols text; sel text; n integer;
    begin
      select string_agg(quote_ident(column_name), ', ' order by ordinal_position),
             string_agg('r.' || quote_ident(column_name), ', ' order by ordinal_position)
        into cols, sel
        from information_schema.columns
       where table_schema = 'public' and table_name = p_tbl
         and column_name <> 'id';
      execute format(
        'update public.%I t set (%s) = (select %s from'
        || ' jsonb_populate_record(null::public.%I, $1) r) where t.id = $2',
        p_tbl, cols, sel, p_tbl) using p_old, p_id;
      get diagnostics n = row_count;
      if n > 0 then return 'updated'; end if;

      execute format(
        'insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)',
        p_tbl, p_tbl) using p_old;
      get diagnostics n = row_count;
      return case when n > 0 then 'reinserted' else 'nothing' end;
    end $fn$`)

  /** EVERY column, both ways: what is missing and what is extra */
  await c.query(`
    create or replace function ${DIFF}(p_tbl text, p_id uuid, p_old jsonb)
    returns jsonb language plpgsql as $fn$
    declare cur jsonb; d jsonb;
    begin
      execute format('select to_jsonb(t) from public.%I t where t.id = $1', p_tbl)
        into cur using p_id;
      if cur is null then return jsonb_build_object('__row', 'missing'); end if;
      select coalesce(jsonb_object_agg(k, jsonb_build_object('want', w, 'got', g)),
                      '{}'::jsonb)
        into d
        from (select coalesce(a.key, b.key) as k, a.value as w, b.value as g
                from jsonb_each(p_old) a
                full join jsonb_each(cur) b on a.key = b.key
               where a.value is distinct from b.value) x;
      return d;
    end $fn$`)
}

export async function beginCapture(
  c: Queryable,
  opts: {
    functions: string[]; file?: string; notes?: Record<string, unknown>;
    /** roles whose writes to capture as well; the app's pool cannot be tagged */
    roles?: string[];
  },
): Promise<Journal> {
  const file = opts.file ?? JOURNAL

  /**
   * THE ROLE ALLOW-LIST IS REFUSED, not ignored -- and refused BEFORE
   * anything is created.
   *
   * It existed so a browser journey could capture the app's writes, and on a
   * shared bench that meant capturing every service_role write for the
   * length of the journey: somebody else's work undone with the test's. Ola
   * withdrew it on 20 November.
   *
   * A refusal at the call site rather than a silently empty list -- and
   * first, because a refused call that had already created the capture table
   * leaves the bench looking like a run is in flight. The self-test caught
   * exactly that.
   */
  if ((opts.roles ?? []).length > 0) {
    throw new Error(
      'beginCapture: a role allow-list is no longer accepted. It captured'
      + ' every write by those roles on a shared bench, which is not scoping.'
      + ' A browser journey needs a genuinely separate database or'
      + ' request-level capture; neither exists, so there is no safe'
      + ' broad-capture mode to ask for.')
  }

  await c.query(`
    create table if not exists public.${AUDIT} (
      seq     bigserial primary key,
      tbl     text        not null,
      row_id  uuid        not null,
      op      text        not null,
      old_row jsonb,
      backend integer,
      at      timestamptz not null default now(),
      unique (tbl, row_id)
    )`)
  await c.query(`truncate public.${AUDIT}`)
  const runId = randomUUID()
  const roles: string[] = []
  await installCaptureHelpers(c, runId)


  const watched: string[] = []
  for (const t of WATCH) {
    const ok = await c.query(
      `select count(*)::int as n from information_schema.columns
        where table_schema='public' and table_name=$1 and column_name='id'
          and data_type='uuid'`, [t])
    if (((ok.rows[0] ?? {}) as { n: number }).n === 0) continue
    await c.query(`drop trigger if exists __tactix_test_watch_t on public.${t}`)
    await c.query(
      `create trigger __tactix_test_watch_t
         after insert or update or delete on public.${t}
         for each row execute function ${WATCH_FN}()`)
    watched.push(t)
  }

  const functions: { name: string; def: string }[] = []
  for (const name of opts.functions) {
    const r = await c.query(
      `select pg_get_functiondef(p.oid) as def from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname='public' and p.proname=$1`, [name])
    const def = ((r.rows[0] ?? {}) as { def?: string }).def
    if (!def) throw new Error(`cannot record ${name}: it has no single definition`)
    functions.push({ name, def })
  }

  const unkeyed = []
  for (const t of UNKEYED) unkeyed.push(await digestOf(c, t))

  const journal: Journal = {
    startedAt: new Date().toISOString(), functions, watched, unkeyed, runId, roles,
    notes: opts.notes,
  }
  writeJournal(journal, file)
  return journal
}

/**
 * CLEAR THIS CONNECTION'S TAG, and do it before the connection closes.
 *
 * Under the session-mode pooler a `SET` can outlive the client that made it:
 * a fresh client was observed picking up a connection still carrying a
 * `tactix.capture` value from a process that had already exited. Left alone
 * that is a live tag in the pool, and the next client to land on it would
 * have its writes recorded as the test's and undone with them.
 *
 * Cleared, the residue is the empty string, which can never equal a run id.
 * Call it in a `finally`, on every connection that was tagged.
 */
export async function releaseCapture(c: Queryable): Promise<void> {
  await c.query(`select set_config('tactix.capture', '', false)`)
}

/** Take the capture off, so a restore is not itself captured. */
export async function stopCapture(c: Queryable, j: Journal): Promise<void> {
  for (const t of j.watched) {
    await c.query(`drop trigger if exists __tactix_test_watch_t on public.${t}`)
  }
}

/** Remove the capture apparatus. Only after a verified restore. */
export async function dropCapture(c: Queryable, j?: Journal): Promise<void> {
  for (const t of j?.watched ?? WATCH) {
    await c.query(`drop trigger if exists __tactix_test_watch_t on public.${t}`)
  }
  await c.query(`drop function if exists ${PUT_BACK}(text, uuid, jsonb)`)
  await c.query(`drop function if exists ${DIFF}(text, uuid, jsonb)`)
  await c.query(`drop function if exists ${WATCH_FN}() cascade`)
  await c.query(`drop table if exists public.${AUDIT}`)
}

/* --------------------------------------------------------------- restore */

interface Captured {
  seq: number; tbl: string; row_id: string; op: string; old_row: unknown
  backend: number | null
}

/**
 * Put the bench back and PROVE it, column by column.
 *
 * Throws RestoreFailed on any difference, leaving the journal file and the
 * capture table where they are. The caller may only clear them when this
 * returns.
 */
export async function restoreFromCapture(
  c: Queryable, j: Journal,
): Promise<string[]> {
  const out: string[] = []
  const bad: string[] = []
  const val = async (sql: string, p: unknown[] = []) => {
    const r = await c.query(sql, p)
    return Object.values((r.rows[0] ?? {}) as Record<string, unknown>)[0]
  }

  await stopCapture(c, j)
  out.push(`capture: trigger removed from ${j.watched.length} tables,`
    + ' so nothing below records itself')

  const rows = (await c.query(
    `select seq, tbl, row_id, op, old_row, backend from public.${AUDIT}
      order by seq desc`))
    .rows as Captured[]
  const made = rows.filter((r) => r.op === 'insert')
  const changed = rows.filter((r) => r.op !== 'insert')
  out.push(`capture: ${rows.length} rows -- ${made.length} created by the test,`
    + ` ${changed.length} changed or removed`)
  /* the backends those writes came from: evidence, not a boundary */
  const backends = [...new Set(rows.map((r) => r.backend).filter((b) => b !== null))]
  if (backends.length > 0) {
    out.push(`capture: written by ${backends.length} backend(s)`
      + ` [${backends.join(', ')}] -- only connections carrying this run's tag`
      + ' can be in here, so this is the run\'s own')
  }
  for (const t of j.watched) {
    const n = rows.filter((r) => r.tbl === t).length
    if (n > 0) {
      const i = rows.filter((r) => r.tbl === t && r.op === 'insert').length
      out.push(`   ${t}: ${n} (${i} created, ${n - i} changed)`)
    }
  }

  /**
   * 1. THE FUNCTIONS, before the rows -- the window gate among them, so
   *    nothing below runs against a replaced definition.
   */
  for (const f of j.functions) {
    await c.query(f.def)
    const now = String(await val(
      `select pg_get_functiondef(p.oid) from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname='public' and p.proname=$1`, [f.name]))
    if (now.trim() !== f.def.trim()) {
      bad.push(`function ${f.name}: put back but NOT identical to the capture`)
    } else {
      out.push(`function ${f.name}: byte-identical to the definition captured`)
    }
  }

  /**
   * 2. THE ROWS THE TEST CREATED, newest first, so a child goes before its
   *    parent. A foreign key can still refuse one, so it is several passes
   *    until nothing more can go, and then a failure rather than a shrug.
   */
  let left = [...made]
  let removed = 0
  for (let pass = 0; pass < 6 && left.length > 0; pass++) {
    const again: Captured[] = []
    for (const r of left) {
      try {
        await c.query(`delete from public.${r.tbl} where id = $1`, [r.row_id])
        removed++
      } catch { again.push(r) }
    }
    if (again.length === left.length) break
    left = again
  }
  if (left.length > 0) {
    bad.push(`${left.length} rows the test created could not be deleted: `
      + left.map((r) => `${r.tbl}/${r.row_id}`).join(', '))
  }
  out.push(`created rows: ${removed} of ${made.length} removed, by captured id`)

  /**
   * 3. THE ROWS IT CHANGED, every column of each, oldest capture last so the
   *    earliest state wins -- and then every column compared.
   *
   * players_on_loan_guard raises ON_LOAN on any hand-written change to a man
   * out on loan, which is the whole point of it and which refused this
   * restore the first time. The announcement is made deliberately, for the
   * length of the restore, on a connection that is closed straight
   * afterwards.
   */
  await c.query(`select set_config('tactix.loan_move', 'on', false)`)
  let same = 0
  let reinserted = 0
  try {
    /**
     * SEVERAL PASSES, because a row the test DELETED is put back by
     * re-inserting it, and a re-insert can be refused by a foreign key until
     * the row it points at is back. Updates never need a second pass; a pair
     * of deletions can. Each pass must make progress or the loop stops and
     * the verification below reports what is still missing.
     */
    let waiting = [...changed]
    for (let p = 0; p < 6 && waiting.length > 0; p++) {
      const again: Captured[] = []
      let moved = 0
      for (const r of waiting) {
        try {
          const how = String(await val(`select ${PUT_BACK}($1, $2, $3::jsonb)`,
            [r.tbl, r.row_id, JSON.stringify(r.old_row)]))
          if (how === 'reinserted') reinserted++
          moved++
        } catch { again.push(r) }
      }
      if (moved === 0) break
      waiting = again
    }
    if (waiting.length > 0) {
      bad.push(`${waiting.length} captured rows could not be written back: `
        + waiting.map((r) => `${r.tbl}/${r.row_id}`).join(', '))
    }

    /**
     * AND THE TWO FLAGS A CLUB CHANGE CLEARS ON ITS WAY PAST (112).
     *
     * PUT_BACK writes every column of the captured row in ONE update, and
     * that update moves the player back to the club he started at. Two
     * BEFORE UPDATE triggers on `players` fire on exactly that --
     * players_not_for_sale_guard (108) and players_loan_listing_clears
     * (112) -- and both set their flag to false in `new`. So the restore's
     * own write is partly undone by the game's own rules, and the column
     * comparison below then reports, correctly, that the bench was not put
     * back.
     *
     * THE TRIGGERS ARE RIGHT AND ARE NOT TOUCHED. A club change really
     * should clear an advert; the restore is simply a club change the
     * database cannot tell from a transfer. So the flags are re-asserted in
     * a SECOND write that leaves club_id alone, which is a write neither
     * trigger's WHEN clause matches.
     *
     * ONLY THE ROWS THAT NEED IT, and only these two columns: a blanket
     * second pass of PUT_BACK would re-fire shortlist_news for every man it
     * touched and leave notifications nobody sent.
     *
     * not_for_sale IS LEFT ALONE, deliberately. It has the same problem and
     * has had since 108, but re-asserting it fires shortlist_news and
     * writes a "he is open to offers" notice to every watcher. No harness
     * reaches it today -- every player picker in sim/loans.ts requires
     * `not_for_sale = false` -- so it is recorded here rather than fixed
     * blind. If a run ever does trip it, the comparison below will say so.
     */
    let reflagged = 0
    for (const r of changed) {
      if (r.tbl !== 'players') continue
      const old = (r.old_row ?? {}) as Record<string, unknown>
      if (!old.loan_listed) continue
      await c.query(
        'update players set loan_listed = $2, loan_listed_at = $3 where id = $1',
        [r.row_id, true, old.loan_listed_at ?? null])
      reflagged++
    }
    if (reflagged > 0) {
      out.push(`loan list: ${reflagged} advert(s) re-asserted after the club`
        + ' change that cleared them -- see the note in restoreFromCapture')
    }
    for (const r of changed) {
      const d = await val(`select ${DIFF}($1, $2, $3::jsonb)`,
        [r.tbl, r.row_id, JSON.stringify(r.old_row)]) as Record<string, unknown>
      const keys = Object.keys(d ?? {})
      if (keys.length === 0) { same++; continue }
      bad.push(`${r.tbl}/${r.row_id} differs after restore on `
        + `${keys.join(', ')}: ${JSON.stringify(d).slice(0, 400)}`)
    }
  } finally {
    await c.query(`select set_config('tactix.loan_move', 'off', false)`)
  }
  out.push(`changed rows: ${same} of ${changed.length} identical on EVERY column`
    + (reinserted > 0 ? ` (${reinserted} had been deleted and were put back whole)` : ''))

  /* 4. the tables with no id, by digest */
  for (const u of j.unkeyed) {
    const now = await digestOf(c, u.table)
    if (now.rows !== u.rows || now.digest !== u.digest) {
      bad.push(`${u.table}: ${u.rows} rows/${u.digest.slice(0, 8)} before,`
        + ` ${now.rows}/${now.digest.slice(0, 8)} now -- it has no id column,`
        + ' so it cannot be put back row by row')
    } else {
      out.push(`${u.table}: unchanged (${u.rows} rows, digest ${u.digest.slice(0, 8)})`)
    }
  }

  if (bad.length > 0) {
    throw new RestoreFailed([
      'THE BENCH WAS NOT RESTORED. The journal and the capture table are kept.',
      ...bad,
      '',
      'Nothing has been cleared. Fix the cause, then:',
      '  npx --yes tsx sim/loan-harness-repair.ts --apply',
    ])
  }
  out.push('restored: every captured row matches the state recorded at the start'
    + ' of THIS run, column by column')
  return out
}

/**
 * THE FILE IS GONE BUT THE CAPTURE TABLE IS NOT. The rows can still be put
 * back exactly -- they carry their own old values -- but the function
 * definitions were only ever in the file, so this cannot and does not claim
 * to have restored them. The caller is told to look at them separately.
 */
export async function restoreRowsOnly(c: Queryable): Promise<string[]> {
  const n = await captureRows(c)
  if (n === null) return [`public.${AUDIT} is not there; there is nothing to put back`]
  const lines = await restoreFromCapture(c, {
    startedAt: 'unknown', functions: [], watched: WATCH, unkeyed: [],
    runId: 'unknown', roles: [],
  })
  await dropCapture(c)
  return [
    ...lines,
    'NOTE: no function definition was recorded, because the journal file was',
    'gone. Check transfer_window_open by hand -- section 2 below does.',
  ]
}
