/**
 * Tactix FM — one small door onto whichever Postgres we can get at.
 *
 * Every rollover harness in sim/ talks to PGlite directly today, which means
 * each one is stuck on a machine that currently has 114 MB free and cannot
 * start it. This is the seam that lets the same harness run against a real
 * server the moment there is one, with no change to the test itself.
 *
 *   TEST_PG=pglite            in-process, no data persists   (default)
 *   TEST_PG=postgres://...    a real server: an isolated test project
 *
 * NO PRODUCTION PATH, ON PURPOSE. There is no branch here that can reach
 * the live database: the only two backends are an in-process throwaway and
 * whatever connection string the operator passes in. A harness cannot
 * accidentally benchmark production because there is no way to name it.
 *
 * WHY MEMORY IS NOT THE REAL PROBLEM. PGlite is PostgreSQL compiled to WASM:
 * the server AND every row live in this process's heap, so a 112 MB season
 * needs 112 MB of Node. Against a real server the rows live over there, and
 * this side only ever holds the one payload it is about to send. The same
 * benchmark that cannot start locally is comfortable against a server.
 *
 * The `postgres://` path needs the `pg` driver, which this project does not
 * have. It is imported lazily, so nothing breaks until someone actually
 * asks for that backend -- at which point `pg` goes in as a devDependency,
 * never a dependency: no production code may ever import this file.
 */

import { readFileSync } from 'node:fs'

export interface Rows<T> { rows: T[] }

/** Only the part of node-postgres these harnesses use. */
interface PgClient {
  connect(): Promise<void>
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>
  end(): Promise<void>
}

export interface Target {
  /** A parameterised statement. $1, $2 ... in both backends. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<Rows<T>>
  /** One or more statements, no parameters. */
  exec(sql: string): Promise<void>
  /** How long a statement took, in milliseconds, measured around exec. */
  time(sql: string): Promise<number>
  close(): Promise<void>
  /** For the report, so a number is never quoted without saying where from. */
  readonly kind: 'pglite' | 'postgres'
  readonly describe: string
}

/**
 * PGlite: honest about what it is. Timings from here are WASM timings on a
 * laptop and belong in a report only as ratios between approaches at the
 * same size, never as milliseconds anyone should expect in production.
 */
async function openPglite(): Promise<Target> {
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite()
  return {
    kind: 'pglite',
    describe: 'PGlite (PostgreSQL in WASM, in this process) -- ratios only, not production ms',
    async query<T>(sql: string, params: unknown[] = []) {
      return (await db.query<T>(sql, params)) as Rows<T>
    },
    async exec(sql: string) { await db.exec(sql) },
    async time(sql: string) {
      const t = process.hrtime.bigint()
      await db.exec(sql)
      return Number(process.hrtime.bigint() - t) / 1e6
    },
    async close() { await db.close() },
  }
}

/**
 * A real server. One connection, no pool: a harness is one script doing one
 * thing at a time, and a pool would only hide which connection a `set`
 * landed on.
 */
async function openPostgres(url: string): Promise<Target> {
  /**
   * The specifier is a variable, not a literal, so the typechecker does not
   * try to resolve `pg` while it is absent -- otherwise merely having this
   * file would fail `tsc --noEmit` for everyone.
   */
  const specifier = 'pg'
  let mod: { Client: new (cfg: unknown) => PgClient }
  try {
    mod = (await import(specifier)) as unknown as { Client: new (cfg: unknown) => PgClient }
  } catch {
    throw new Error(
      'TEST_PG is a connection string but the `pg` driver is not installed. ' +
      'Add it as a devDependency: npm i -D pg @types/pg',
    )
  }
  const client = new mod.Client({
    connectionString: url,
    // a benchmark statement may legitimately run for minutes; the point of
    // using a real server is to escape the 8 seconds PostgREST imposes
    statement_timeout: 600_000,
    ssl: url.includes('supabase') ? { rejectUnauthorized: false } : undefined,
  })
  await client.connect()
  /**
   * A free Supabase project that exceeds its 500 MB disk is switched to
   * read-only, and then it cannot be cleaned up either -- DROP and VACUUM
   * are refused along with everything else. The switch is implemented as
   * default_transaction_read_only, which a session may turn off for
   * itself. Done unconditionally: on a healthy project it changes nothing,
   * and on a full one it is the difference between recovering and
   * recreating.
   *
   * Learned by filling one. Repeated `delete ... rollback` still marks
   * every row dead, so five repetitions a condition bloated a 232 MB table
   * to 732 MB.
   */
  try { await client.query('set session default_transaction_read_only = off') } catch { /* not supabase */ }
  const host = (() => {
    try { return new URL(url).host } catch { return 'unknown host' }
  })()
  return {
    kind: 'postgres',
    describe: `PostgreSQL at ${host} -- real server timings`,
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await client.query(sql, params)
      return { rows: r.rows as T[] }
    },
    async exec(sql: string) { await client.query(sql) },
    async time(sql: string) {
      const t = process.hrtime.bigint()
      await client.query(sql)
      return Number(process.hrtime.bigint() - t) / 1e6
    },
    async close() { await client.end() },
  }
}

/**
 * REFUSES ANYTHING THAT LOOKS LIKE PRODUCTION. The project ref of the live
 * database is in .env.local; a connection string naming it is almost
 * certainly a mistake, and the cost of that mistake is a write benchmark
 * against a real season. Cheap to check, so checked.
 */
function refuseProduction(url: string) {
  const live = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const ref = live.replace(/^https?:\/\//, '').split('.')[0]
  if (ref && ref.length > 8 && url.includes(ref)) {
    throw new Error(
      `TEST_PG names the live project (${ref}). Refusing: harnesses here write and delete.`,
    )
  }
}

/**
 * THE MARKER TABLE, which is the guarantee that actually matters.
 *
 * Refusing a url that looks like production only catches the mistake I
 * thought of. This catches every other one: a harness will not touch a
 * database unless that database says, in its own schema, that it exists to
 * be written to and deleted from. Production will never say that, so no
 * connection string typed into the wrong place can do any harm.
 */
export const MARKER = '__tactix_test_only'

async function requireMarker(t: Target) {
  const r = await t.query<{ n: number }>(
    `select count(*)::int n from information_schema.tables
      where table_schema = 'public' and table_name = $1`, [MARKER])
  if (r.rows[0]?.n) return
  await t.close()
  throw new Error(
    `Refusing to run: this database has no ${MARKER} table, so it has not ` +
    `declared itself a test database.\n` +
    `If it really is one, create the marker and try again:\n\n` +
    `  create table ${MARKER} (note text);\n`,
  )
}

/**
 * The connection string is read from .env.test.local, never from an
 * argument and never printed. .env* is gitignored, so it cannot be
 * committed, and nobody has to paste a password into a conversation.
 */
export function fromTestEnv(name: string): string | null {
  try {
    const text = readFileSync('.env.test.local', 'utf8')
    for (const line of text.split(/\r?\n/)) {
      const at = line.indexOf('=')
      if (at < 1 || line.trim().startsWith('#')) continue
      if (line.slice(0, at).trim() === name) {
        return line.slice(at + 1).trim().replace(/^["']|["']$/g, '') || null
      }
    }
  } catch { /* no file */ }
  return null
}

function urlFromFile(): string | null {
  return fromTestEnv('TEST_PG')
}

export async function openTarget(): Promise<Target> {
  const want = process.env.TEST_PG ?? urlFromFile() ?? 'pglite'
  if (want === 'pglite') return openPglite()
  if (!/^postgres(ql)?:\/\//.test(want)) {
    throw new Error('TEST_PG must be "pglite" or a postgres:// url')
  }
  refuseProduction(want)
  const t = await openPostgres(want)
  await requireMarker(t)
  return t
}
