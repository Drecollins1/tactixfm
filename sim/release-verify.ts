/**
 * Tactix FM — the verification queries from RELEASE-110.md section 2, step 5,
 * run against the bench so the release notes contain nothing untested.
 *
 *   npx --yes tsx sim/release-verify.ts
 *
 * Read-only. Bench only. On production these same queries are what says the
 * apply landed; here they say the queries themselves are right, which is a
 * smaller claim and still worth making -- a verification step that has a
 * typo in it passes everything.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(file, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const MARKERS = ['110-1', '110-2', '110-3', '110-4', '110-5', '110-6', '110-7',
  '110-8', '110-8b', '110-9', '110-10', '110-11', '110-12', '110-13', '110-14',
  '110-15', '110-16', '110-17', '110-17a', '110-18', '110-19', '110-20',
  '110-21', '110-21a']

const NEW_FNS = ['propose_loan', 'answer_loan', 'loan_close', 'return_loan_early',
  'return_loans_at_rollover', 'expire_loans', 'squad_load', 'playable',
  'loan_fee_cap', 'rollover_gate_at', 'loan_returns_at', 'loan_lock',
  'loan_match_in_play']

const SPLICED = ['complete_offer', 'make_offer', 'respond_offer', 'sell_player',
  'buy_player', 'offer_for_star', 'promote_prospect', 'set_not_for_sale',
  'player_state', 'replace_squad']

let pass = 0
let fail = 0
const say = (s = '') => console.log(s)
const ok = (name: string, cond: boolean, got = '') => {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  const val = async (sql: string, p: unknown[] = []) => {
    const r = await c.query(sql, p)
    return Object.values((r.rows[0] ?? {}) as Record<string, unknown>)[0]
  }
  try {
    await requireBenchServer(c, ref)
    say('\nRELEASE-110.md STEP 5, AGAINST THE BENCH')
    say('----------------------------------------')

    /* every marker, as a whole comment -- never as a bare substring, which
       is how "110-17" was once found inside "110-17a" and reported present
       while the splice had not run */
    const found = Number(await val(
      `select count(*)::int from unnest($1::text[]) as m(mark)
         join pg_proc p on p.pronamespace = 'public'::regnamespace
          and position('/* ' || m.mark || ' */' in p.prosrc) > 0`, [MARKERS]))
    ok(`all ${MARKERS.length} splice markers present as whole comments`,
      found === MARKERS.length, `found ${found}`)

    const tools = Number(await val(
      `select count(*)::int from pg_proc
        where pronamespace='public'::regnamespace
          and proname in ('one_def','splice_once')`))
    ok('the migration left none of its own tools behind', tools === 0, `${tools} left`)

    ok('the guard is attached', Number(await val(
      `select count(*)::int from pg_trigger where tgname='players_on_loan_guard'`)) === 1)
    ok('both columns are on players', Number(await val(
      `select count(*)::int from information_schema.columns
        where table_schema='public' and table_name='players'
          and column_name in ('owner_club_id','loan_until')`)) === 2)

    ok('loans has row level security on', await val(
      `select relrowsecurity from pg_class where oid='public.loans'::regclass`) === true)
    const loansAcl = String(await val(
      `select coalesce(array_to_string(relacl, ' '), '') from pg_class
        where oid='public.loans'::regclass`))
    ok('and is granted to service_role only',
      /service_role=/.test(loansAcl)
      && !/\banon=/.test(loansAcl) && !/\bauthenticated=/.test(loansAcl),
      loansAcl)

    /* the new functions must not be callable from a browser */
    const loose = (await c.query(
      `select p.proname,
              coalesce(array_to_string(p.proacl, ' '), 'DEFAULT') as acl
         from pg_proc p
        where p.pronamespace='public'::regnamespace
          and p.proname = any($1::text[])`, [NEW_FNS])).rows as
      { proname: string; acl: string }[]
    const bad = loose.filter((r) => r.acl === 'DEFAULT'
      || /\banon=/.test(r.acl) || /\bauthenticated=/.test(r.acl))
    ok(`none of the ${NEW_FNS.length} new functions is reachable by anon or authenticated`,
      bad.length === 0, bad.map((b) => `${b.proname}:${b.acl}`).join(' | '))
    ok('and each is granted to service_role',
      loose.every((r) => /service_role=/.test(r.acl)),
      loose.filter((r) => !/service_role=/.test(r.acl)).map((r) => r.proname).join(', '))
    ok(`all ${NEW_FNS.length} new functions exist`, loose.length === NEW_FNS.length,
      `${loose.length} found`)

    /* the ten spliced ones: present, and their ACLs are whatever they were --
       this run can only check they were not reset to the default, which is
       what a drop-and-recreate would have done */
    const sp = (await c.query(
      `select p.proname, pg_get_userbyid(p.proowner) as owner,
              coalesce(array_to_string(p.proacl, ' '), 'DEFAULT') as acl
         from pg_proc p
        where p.pronamespace='public'::regnamespace and p.proname = any($1::text[])
        order by p.proname`, [SPLICED])).rows as
      { proname: string; owner: string; acl: string }[]
    ok(`all ${SPLICED.length} spliced functions are still there`,
      sp.length === SPLICED.length, `${sp.length} found`)
    for (const r of sp) say(`         ${r.proname.padEnd(18)} owner=${r.owner}  acl=${r.acl}`)

    const gate = (await c.query(
      `select (select end_date from seasons where is_active) as season_ends,
              public.loan_returns_at() as men_come_home`)).rows[0] as Record<string, unknown>
    say(`   season ends ${String(gate.season_ends)}`)
    say(`   men come home ${String(gate.men_come_home)}`)
    /**
     * NOT "before the end_date". That was the first version of this check and
     * it is false on the bench, whose active season deliberately ends
     * 2026-11-15T10:00:00Z -- so the gate, at 21:00Z the same day, is AFTER
     * it. On production end_date is ~00:59 WAT Monday and the gate falls
     * before it. The relation is not an invariant; the SHAPE is.
     *
     * The gate is 22:00 WAT on a Sunday, whatever the end_date looks like,
     * and that is what rollover_gate_at computes. Section B of sim/loans.ts
     * checks it against lib/rolloverGate.ts across eight instants; this
     * checks the one that is live.
     */
    const shape = (await c.query(
      `select to_char(public.loan_returns_at() at time zone 'Africa/Lagos',
                      'Dy HH24:MI') as wat`)).rows[0] as { wat: string }
    ok('men come home at 22:00 WAT on a Sunday', shape.wat === 'Sun 22:00', shape.wat)

    say()
    say(`${pass} passed, ${fail} failed`)
    process.exit(fail === 0 ? 0 : 1)
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
