/**
 * Tactix FM — which database am I actually about to write to? (chat 61)
 *
 * Imported by every harness in sim/ that writes, and called BEFORE the first
 * write. It answers one question and refuses to guess at it.
 *
 * WHY IT EXISTS. Two of these harnesses checked only that TEST_PG was *set*.
 * A connection string is a password-shaped blob that nobody reads, and the
 * difference between the bench and production is twenty characters in the
 * middle of it. `sim/forfeit.ts` builds its tables in a private schema inside
 * a transaction it always rolls back -- which is a fine guarantee about WHAT
 * it writes and no guarantee at all about WHERE: a rollback on production is
 * still a connection to production, still a `create schema`, and one edit
 * away from being a rollback that someone deletes.
 *
 * Ola, 10 November: "A private schema does not replace checking which
 * database the connection reaches. Fail before any write if the target is
 * wrong or unknown."
 *
 * SO THERE ARE TWO CHECKS, and the second is the one that matters.
 *
 *   1. THE ADDRESS. The connection string must name the bench project and
 *      must not name production. Cheap, and catches the paste into the wrong
 *      file. It only checks what we MEANT to dial.
 *
 *   2. WHO ANSWERED. On the open connection, before anything is written: the
 *      database must carry the marker table that says it exists to be written
 *      to and deleted from, and the cluster must be the same cluster that
 *      marker was created on. Production will never carry the marker, and a
 *      pooler, a restored copy or a re-pointed hostname that answers for a
 *      different cluster fails even when the address was right.
 *
 * NEITHER CHECK CAN BE SATISFIED BY PRODUCTION, and `unknown` fails like
 * `wrong` does: a ref that cannot be parsed is not a ref that passed.
 */

/** The live game. Nothing here may ever reach it. */
export const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
/** The rehearsal database, which may be written to freely. */
export const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

/**
 * The marker table, as sim/pgTarget.ts has always spelled it, so a database
 * already declared a test database by the rollover harnesses is one here too.
 * It holds one row per cluster fingerprint it has been seen on.
 */
export const MARKER = '__tactix_test_only'

/** Only the part of node-postgres this needs. */
interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>
}

/**
 * The project ref a Supabase connection string addresses, or null when it
 * cannot be read. Both shapes are in use:
 *
 *   postgresql://postgres:pw@db.<ref>.supabase.co:5432/postgres      direct
 *   postgresql://postgres.<ref>:pw@aws-0-eu-west-2.pooler.supabase.com:5432/...
 *
 * Parsed with the URL parser rather than a regex over the whole string,
 * because a password may contain anything at all -- including, in principle,
 * the twenty characters of a project ref, which a naive `includes` would then
 * read as the target.
 */
export function refOfConnection(conn: string): string | null {
  let u: URL
  try { u = new URL(conn) } catch { return null }

  // pooler: the ref is the part of the username after the dot
  const user = decodeURIComponent(u.username || '')
  const dotted = user.match(/^postgres\.([a-z0-9]{20})$/)
  if (dotted) return dotted[1]

  // direct: db.<ref>.supabase.co
  const host = u.hostname.match(/^db\.([a-z0-9]{20})\.supabase\.(co|net)$/)
  if (host) return host[1]

  return null
}

/** The same, for the https URL the JS client is given. */
export function refOfHttpUrl(url: string): string | null {
  try {
    const m = new URL(url).hostname.match(/^([a-z0-9]{20})\.supabase\.(co|net)$/)
    return m ? m[1] : null
  } catch { return null }
}

/**
 * A refusal THROWS rather than exiting, so that sim/bench-guard.ts can prove
 * each refusal happens without spawning a process per case. `verifyBenchTarget`
 * is what turns one into the exit code a harness wants.
 */
export class BenchRefusal extends Error {
  readonly lines: string[]
  constructor(lines: string[]) {
    super(lines[0] ?? 'refused')
    this.name = 'BenchRefusal'
    this.lines = lines
  }
}

function die(lines: string[]): never {
  throw new BenchRefusal(lines)
}

/**
 * CHECK ONE: the address. Synchronous, so it can run before a client is even
 * constructed. Returns the verified ref; never returns on failure.
 *
 * A harness that is allowed to run against something other than the bench --
 * there is none today -- would pass `expect`. It cannot be production: that
 * is refused here whatever is asked for, because there is no legitimate
 * reason for a file in sim/ to write to the live game.
 */
export function assertBenchConnection(conn: string | undefined, expect = BENCH_REF): string {
  if (!conn) {
    die([
      'TEST_PG is not set, so there is no database to check.',
      'It lives in .env.test.local and names the bench project.',
    ])
  }
  if (expect === PRODUCTION_REF) {
    die(['A harness asked to run against production. That is never allowed.'])
  }
  const ref = refOfConnection(conn)
  if (ref === null) {
    die([
      'TEST_PG does not name a Supabase project this can recognise, so the',
      'target is UNKNOWN. An unknown target fails exactly like a wrong one.',
      'Expected either db.<ref>.supabase.co or a user of postgres.<ref>.',
    ])
  }
  if (ref === PRODUCTION_REF) {
    die([`TEST_PG names PRODUCTION (${PRODUCTION_REF}). That is the live game.`])
  }
  if (ref !== expect) {
    die([
      `TEST_PG names ${ref}, and this harness writes only to ${expect}.`,
      'If that project really is a rehearsal database, say so deliberately',
      'rather than by having a harness accept whatever it is handed.',
    ])
  }
  return ref
}

/** The same gate for a Supabase https URL, when a harness uses the JS client. */
export function assertBenchHttpUrl(url: string | undefined, expect = BENCH_REF): string {
  if (!url) die(['No Supabase URL is set, so there is no database to check.'])
  const ref = refOfHttpUrl(url)
  if (ref === null) die([`Cannot read a project ref from ${url}: UNKNOWN target.`])
  if (ref === PRODUCTION_REF) die([`That URL is PRODUCTION (${PRODUCTION_REF}).`])
  if (ref !== expect) die([`That URL is ${ref}; this harness writes only to ${expect}.`])
  return ref
}

/**
 * CHECK TWO: who answered, asked of the connection itself before any write.
 *
 * `pg_control_system()` returns the cluster's own 64-bit system identifier,
 * assigned at initdb and unique to that cluster. It is the closest thing
 * Postgres has to "which database did I actually reach" -- a hostname can be
 * re-pointed and a pooler can route anywhere, but the identifier belongs to
 * the data directory that answered.
 *
 * It is RECORDED, not hard-coded: the first verified run writes the
 * identifier it saw into the marker table on the bench, and every run after
 * that requires a match. So this is not a number anybody has to maintain, and
 * a connection that lands on a different cluster -- a restore, a clone, a
 * second project -- fails even though its address was right.
 *
 * On a managed database the function may be denied to our role. That is
 * reported rather than ignored: the marker check still stands on its own, and
 * the caller is told which of the two checks actually ran.
 */
export async function assertBenchServer(
  db: Queryable,
  ref: string,
): Promise<{ marker: true; fingerprint: string | null; note: string }> {
  /* the marker: the database declaring, in its own schema, what it is for */
  const m = await db.query(
    `select count(*)::int n from information_schema.tables
      where table_schema = 'public' and table_name = $1`, [MARKER])
  const has = ((m.rows[0] ?? {}) as { n?: number }).n ?? 0
  if (!has) {
    die([
      `The database at ${ref} has no public.${MARKER} table, so it has not`,
      'declared itself a rehearsal database. Production never will.',
      '',
      'If it really is one, create the marker on it and run this again:',
      '',
      `  create table public.${MARKER} (`,
      '    fingerprint text primary key,',
      '    first_seen timestamptz default now(),',
      '    note text);',
    ])
  }

  /* the cluster that answered */
  let read: string | null = null
  try {
    const r = await db.query('select system_identifier::text as id from pg_control_system()')
    read = ((r.rows[0] ?? {}) as { id?: string }).id ?? null
  } catch { /* denied to this role; handled below */ }

  if (read === null) {
    return {
      marker: true,
      fingerprint: null,
      note: `marker present on ${ref}; cluster fingerprint not readable by this role`,
    }
  }
  const fingerprint: string = read

  /**
   * Does the marker know this cluster? The table may predate this check and
   * hold no fingerprint column at all, in which case there is nothing to
   * compare and the marker alone is what we have -- said plainly rather than
   * silently treated as a pass.
   */
  let known: string[]
  try {
    const r = await db.query(`select fingerprint::text as f from public.${MARKER}`)
    known = (r.rows as { f?: string }[]).map((x) => String(x.f ?? '')).filter(Boolean)
  } catch {
    /**
     * The marker predates this check. Not a failure -- the marker itself still
     * proves this is not production -- but the cluster check cannot run, and
     * that is said rather than passed over. One statement closes it:
     *
     *   alter table public.__tactix_test_only
     *     add column if not exists fingerprint text,
     *     add column if not exists first_seen timestamptz default now();
     *
     * Deliberately NOT done from here. A guard that quietly alters the
     * database it is guarding is not a guard.
     */
    return {
      marker: true,
      fingerprint,
      note: `marker present on ${ref}, but it has no fingerprint column, so the`
        + ' cluster check did not run (see sim/benchOnly.ts for the one statement)',
    }
  }

  if (known.length === 0) {
    /**
     * FIRST VERIFIED RUN. The address checked out and the marker is there, so
     * this cluster is the bench; record it. This is a write, and it is the
     * only write this file ever makes -- one row, on a database that has just
     * told us in its own schema that it exists to be written to.
     */
    const id = fingerprint
    /**
     * `where not exists` rather than `on conflict`, because the marker table
     * may have been created by hand with no unique index on the column -- and
     * a guard that fails on the shape of the table it is reading is worse
     * than no guard at all.
     */
    await db.query(
      `insert into public.${MARKER} (fingerprint, note)
        select $1, $2
        where not exists (select 1 from public.${MARKER} where fingerprint = $1)`,
      [id, `recorded by sim/benchOnly.ts as the bench (${ref})`],
    )
    return {
      marker: true,
      fingerprint,
      note: `marker present on ${ref}; cluster ${fingerprint} recorded as the bench (first run)`,
    }
  }

  if (!known.includes(fingerprint)) {
    die([
      `The address named ${ref}, but the cluster that answered is not the one`,
      'the marker was created on.',
      '',
      `  answered:  ${fingerprint}`,
      `  expected:  ${known.join(', ')}`,
      '',
      'A hostname can be re-pointed and a pooler can route anywhere, so this',
      'is the check that decides. Nothing has been written.',
    ])
  }

  return {
    marker: true,
    fingerprint,
    note: `marker present on ${ref}; cluster ${fingerprint} matches the recorded bench`,
  }
}

/**
 * Both checks, for a harness that just wants one line at the top. Takes an
 * already-connected client because check two has to be asked of the real
 * connection, not of the string that produced it.
 */
function report(e: unknown): never {
  if (!(e instanceof BenchRefusal)) throw e
  console.error('')
  console.error('REFUSING TO RUN -- nothing has been connected to or written.')
  for (const l of e.lines) console.error(`  ${l}`)
  console.error('')
  process.exit(2)
}

/**
 * CALL THIS BEFORE CONSTRUCTING THE CLIENT. The address check costs nothing
 * and needs no connection, so there is no reason for a harness to have dialled
 * the wrong database before finding out -- and a connection to production is
 * worth avoiding even when no statement follows it.
 */
export function requireBenchConnection(conn: string | undefined, expect = BENCH_REF): string {
  try { return assertBenchConnection(conn, expect) } catch (e) { report(e) }
}

/** And this on the open connection, before the first write. */
export async function requireBenchServer(db: Queryable, ref: string): Promise<void> {
  try {
    const out = await assertBenchServer(db, ref)
    console.log(`target verified: ${out.note}`)
  } catch (e) { report(e) }
}

/**
 * Both, for a harness that already has its client open. Kept because it reads
 * well at a call site -- but `requireBenchConnection` before the client is
 * built is the better shape, and that is what the harnesses here do.
 */
export async function verifyBenchTarget(
  db: Queryable,
  conn: string | undefined,
): Promise<string> {
  const ref = requireBenchConnection(conn)
  await requireBenchServer(db, ref)
  return ref
}
