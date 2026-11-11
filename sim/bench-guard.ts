/**
 * Tactix FM — the guard that stands in front of every writing harness
 *
 *   npx --yes tsx sim/bench-guard.ts
 *
 * WRITES NOTHING AND CONNECTS TO NOTHING. Every case here is a string, and
 * the server half is driven by a fake that records the queries it was asked
 * rather than running them -- so this can be run anywhere, by anyone,
 * including on a machine with no bench credentials at all.
 *
 * WHY IT EXISTS. sim/forfeit.ts and sim/apply-to-bench.ts checked only that
 * TEST_PG was *set*. apply-to-bench.ts applies two migrations for real. The
 * fix is sim/benchOnly.ts, and a guard nobody tests is a comment.
 *
 * Ola, 10 November: "Fail before any write if the target is wrong or
 * unknown." Both halves of that are asserted here: a wrong target, and an
 * unknown one, and in each case that nothing was written.
 */
import {
  BenchRefusal, MARKER, PRODUCTION_REF, BENCH_REF,
  assertBenchConnection, assertBenchHttpUrl, assertBenchServer,
  refOfConnection, refOfHttpUrl,
} from './benchOnly'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

/** Did it refuse? Returns the refusal's first line, or null if it allowed it. */
const refused = (fn: () => unknown): string | null => {
  try { fn(); return null } catch (e) {
    if (e instanceof BenchRefusal) return e.lines[0] ?? ''
    throw e
  }
}

const PW = 'not-a-real-password'
const pooler = (ref: string) =>
  `postgresql://postgres.${ref}:${PW}@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`
const direct = (ref: string) =>
  `postgresql://postgres:${PW}@db.${ref}.supabase.co:5432/postgres`

say('THE BENCH GUARD')
say('nothing is connected to and nothing is written by this file')

/* ------------------------------------------------------------------- 1 */
rule('1. READING THE PROJECT OUT OF A CONNECTION STRING')
ok('the pooler form, where the ref is in the username',
  refOfConnection(pooler(BENCH_REF)) === BENCH_REF, String(refOfConnection(pooler(BENCH_REF))))
ok('the direct form, where it is in the hostname',
  refOfConnection(direct(BENCH_REF)) === BENCH_REF, String(refOfConnection(direct(BENCH_REF))))
ok('an https url, for a harness using the JS client',
  refOfHttpUrl(`https://${BENCH_REF}.supabase.co`) === BENCH_REF)

/**
 * THE CASE A NAIVE CHECK GETS WRONG. `conn.includes(BENCH_REF)` is true for
 * a production connection whose PASSWORD happens to contain those twenty
 * characters -- and a password is random, so it can contain anything. The ref
 * is read from the parsed username and hostname, never from the whole string.
 */
const trap = `postgresql://postgres.${PRODUCTION_REF}:${BENCH_REF}@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`
ok('A PRODUCTION STRING WHOSE PASSWORD CONTAINS THE BENCH REF reads as production',
  refOfConnection(trap) === PRODUCTION_REF, String(refOfConnection(trap)))
ok('and it is refused', refused(() => assertBenchConnection(trap)) !== null)

/* ------------------------------------------------------------------- 2 */
rule('2. WHAT IS REFUSED')
const cases: [name: string, conn: string | undefined][] = [
  ['production, pooler form', pooler(PRODUCTION_REF)],
  ['production, direct form', direct(PRODUCTION_REF)],
  ['some other supabase project', pooler('abcdefghijklmnopqrst')],
  ['a connection string with no project in it', `postgresql://postgres:${PW}@localhost:5432/postgres`],
  ['something that is not a url at all', 'the bench, I promise'],
  ['the empty string', ''],
  ['nothing set at all', undefined],
]
for (const [name, conn] of cases) {
  const why = refused(() => assertBenchConnection(conn))
  ok(`refused: ${name}`, why !== null, 'IT WAS ALLOWED')
  if (why) say(`         "${why}"`)
}
ok('and the bench itself is allowed',
  refused(() => assertBenchConnection(pooler(BENCH_REF))) === null)

/**
 * UNKNOWN FAILS LIKE WRONG. Said as its own assertion because it is the one
 * a guard most easily gets wrong: a ref that cannot be parsed must not fall
 * through to "well, it isn't production".
 */
const unknown = (() => {
  try { assertBenchConnection('postgresql://u:p@example.com:5432/db'); return null } catch (e) {
    return e instanceof BenchRefusal ? e.lines.join(' ') : null
  }
})()
ok('an UNKNOWN target is refused, not treated as not-production',
  unknown !== null && /UNKNOWN/.test(unknown), String(unknown))

/* and production cannot be reached even by asking for it on purpose */
ok('a harness cannot opt into production by passing it as the expectation',
  refused(() => assertBenchConnection(pooler(PRODUCTION_REF), PRODUCTION_REF)) !== null)

rule('3. THE SAME FOR AN HTTPS URL')
ok('production is refused',
  refused(() => assertBenchHttpUrl(`https://${PRODUCTION_REF}.supabase.co`)) !== null)
ok('an unreadable one is refused', refused(() => assertBenchHttpUrl('not a url')) !== null)
ok('and the bench is allowed',
  refused(() => assertBenchHttpUrl(`https://${BENCH_REF}.supabase.co`)) === null)

async function main() {
  /* ------------------------------------------------------------------- 4 */
  rule('4. WHO ANSWERED, ASKED OF THE CONNECTION')
  /**
   * A fake that answers like a server and records every statement, so the
   * decisive assertion can be made: when the target is wrong, NOTHING WAS
   * WRITTEN. Not "the test rolled back" -- nothing was sent.
   */
  interface Fake {
    query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>
    readonly sent: string[]
    readonly wrote: string[]
  }
  const fakeDb = (opts: {
    marker?: boolean
    fingerprintCol?: boolean
    known?: string[]
    answers?: string
    sysDenied?: boolean
  }): Fake => {
    const sent: string[] = []
    const wrote: string[] = []
    return {
      sent, wrote,
      async query(sql: string) {
        sent.push(sql)
        if (/^\s*(insert|update|delete|alter|create|drop)/i.test(sql)) wrote.push(sql)
        if (sql.includes('information_schema.tables')) {
          return { rows: [{ n: opts.marker === false ? 0 : 1 }] }
        }
        if (sql.includes('pg_control_system')) {
          if (opts.sysDenied) throw new Error('permission denied for function pg_control_system')
          return { rows: [{ id: opts.answers ?? '7692131729119822239' }] }
        }
        if (sql.includes(`from public.${MARKER}`) && sql.includes('fingerprint')) {
          if (opts.fingerprintCol === false) throw new Error('column "fingerprint" does not exist')
          return { rows: (opts.known ?? []).map((f) => ({ f })) }
        }
        if (sql.includes(`insert into public.${MARKER}`)) return { rows: [] }
        return { rows: [] }
      },
    }
  }

  const noMarker = fakeDb({ marker: false })
  const whyNoMarker = await (async () => {
    try { await assertBenchServer(noMarker, BENCH_REF); return null } catch (e) {
      return e instanceof BenchRefusal ? e.lines[0] : 'wrong error'
    }
  })()
  ok('a database with no marker table is refused', whyNoMarker !== null, String(whyNoMarker))
  ok('AND NOTHING WAS WRITTEN TO IT', noMarker.wrote.length === 0,
    JSON.stringify(noMarker.wrote))

  const wrongCluster = fakeDb({ known: ['1111111111111111111'], answers: '2222222222222222222' })
  const whyCluster = await (async () => {
    try { await assertBenchServer(wrongCluster, BENCH_REF); return null } catch (e) {
      return e instanceof BenchRefusal ? e.lines.join(' ') : 'wrong error'
    }
  })()
  ok('A MARKED DATABASE ON THE WRONG CLUSTER IS REFUSED -- the address was right',
    whyCluster !== null, String(whyCluster))
  ok('and nothing was written to that one either', wrongCluster.wrote.length === 0,
    JSON.stringify(wrongCluster.wrote))
  say('   -> this is the check a re-pointed hostname or a pooler route cannot pass')

  const right = fakeDb({ known: ['7692131729119822239'] })
  const good = await assertBenchServer(right, BENCH_REF)
  ok('the recorded cluster is accepted', good.fingerprint === '7692131729119822239')
  ok('and that costs no write either', right.wrote.length === 0, JSON.stringify(right.wrote))

  const first = fakeDb({ known: [] })
  const firstOut = await assertBenchServer(first, BENCH_REF)
  ok('a marked bench with no fingerprint yet records one', first.wrote.length === 1,
    JSON.stringify(first.wrote))
  ok('and says so, so a first run is never mistaken for a verified one',
    /first run/.test(firstOut.note), firstOut.note)

  const old = fakeDb({ fingerprintCol: false })
  const oldOut = await assertBenchServer(old, BENCH_REF)
  ok('a marker with no fingerprint column still passes on the marker alone',
    oldOut.fingerprint !== null && /did not run/.test(oldOut.note), oldOut.note)
  ok('and it says which check did not run rather than claiming both did',
    /cluster check did not run/.test(oldOut.note), oldOut.note)

  const denied = fakeDb({ sysDenied: true })
  const deniedOut = await assertBenchServer(denied, BENCH_REF)
  ok('a role that cannot read the cluster id degrades to the marker, and says so',
    deniedOut.fingerprint === null && /not readable/.test(deniedOut.note), deniedOut.note)

  say()
  say(fail === 0 ? 'ALL CHECKS PASSED. Nothing was connected to, nothing written.'
    : `${fail} FAILED.`)
  if (fail) process.exit(1)

}
main()
