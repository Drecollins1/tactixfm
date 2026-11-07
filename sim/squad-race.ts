/**
 * THE RACE, WITH TWO REAL DATABASE SESSIONS.
 *
 * PGlite is one connection in one process, so it can prove what the function
 * computes and nothing at all about what two of them do at once. This opens
 * two sessions on the bench and interleaves them by hand.
 *
 * The kickoff claim is held open in an uncommitted transaction. In production
 * that claim is its own statement and commits in under a millisecond; holding
 * it open does not change the SEMANTICS being tested -- whether the squad
 * write contends on the match row -- it only makes a sub-millisecond window
 * wide enough to stand in.
 *
 * 003 is run through the same case as a control. If 003 refuses too, this file
 * is not testing the race.
 */
import fs from 'node:fs'
import { join } from 'node:path'
import { Client } from 'pg'
import { buildNewSquad } from '../lib/newSquad'

/** the repo root, so this runs the same from anywhere */
const ROOT = join(import.meta.dirname ?? __dirname, '..')

const env = Object.fromEntries(
  fs.readFileSync(join(ROOT, '.env.test.local'), 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }),
)
const url = String(env.TEST_PG)
if (url.includes('wsqkmdopnqsipteswngx')) throw new Error('that is production')
if (!url.includes('zmbyehqbmvbooxrhxhkw')) throw new Error('not the bench')

const TAG = 'RACE-TEST-'
let failures = 0
const ok = (n: string, pass: boolean, got = '') => {
  console.log('      ' + (pass ? 'PASS' : 'FAIL') + '  ' + n + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function fnBlock(file: string, name: string): string {
  const text = fs.readFileSync(join(ROOT, 'supabase', 'migrations', file), 'utf8')
  const start = text.toLowerCase().indexOf('create or replace function public.' + name)
  const open = text.indexOf('as $', start)
  const tag = text.slice(open + 3, text.indexOf('$', open + 4) + 1)
  const close = text.indexOf(tag, open + 3 + tag.length)
  return text.slice(start, close + tag.length) + ';'
}
const F084 = fnBlock('084_a_squad_is_not_replaced_mid_match.sql', 'replace_squad')
const F003 = fnBlock('003_replace_squad.sql', 'replace_squad')

/**
 * 084 WITH THE LOCK LOOP CUT OUT -- the version I wrote first, which had the
 * check but took no lock. 003 alone is not a fair control: it has no check at
 * all, so it proves nothing about whether a check on its own is enough. This
 * does. It is the same function in every other respect.
 */
const F084_NOLOCK = (() => {
  const from = F084.indexOf('  for v_match in')
  const to = F084.indexOf('end loop;', from) + 'end loop;'.length
  if (from < 0 || to < 0) throw new Error('could not find the lock loop to cut')
  return F084.slice(0, from) + F084.slice(to)
})()
if (F084_NOLOCK.includes('for update')) throw new Error('the cut left a lock behind')

const squad = () => JSON.stringify(buildNewSquad('Bronze', '4-4-2'))

interface Scene { club: string; foe: string; match: string }

/** a club with twenty-five men already in it, and a fixture waiting */
async function scene(c: Client, label: string): Promise<Scene> {
  const r = await c.query<Scene>(
    'with l as (select league_id, season_id from matches limit 1),' +
    ' a as (insert into clubs (id, name, league_tier, claimed_by, selected_formation)' +
    "       values (gen_random_uuid(), $1, 'Bronze', gen_random_uuid(), '4-4-2') returning id)," +
    ' b as (insert into clubs (id, name, league_tier)' +
    "       values (gen_random_uuid(), $2, 'Bronze') returning id)," +
    ' m as (insert into matches (id, status, home_club_id, away_club_id, match_date, league_id, season_id, round)' +
    "       select gen_random_uuid(), 'scheduled', a.id, b.id, now() - interval '1 minute'," +
    '              l.league_id, l.season_id, 1 from a, b, l returning id, home_club_id, away_club_id)' +
    ' select m.home_club_id as club, m.away_club_id as foe, m.id as match from m',
    [TAG + label + '-A', TAG + label + '-B'],
  )
  const s = r.rows[0]
  for (const id of [s.club, s.foe]) {
    await c.query(
      'insert into players (club_id, name, age, position, overall_rating, potential_rating, squad_role)' +
      " select $1, 'OLD ' || g, 24," +
      "        case when g = 1 then 'GK' when g = 12 then 'GK' else 'CM' end, 60, 70," +
      "        case when g <= 11 then 'Starting XI' when g <= 18 then 'Bench' else 'Reserve' end" +
      '   from generate_series(1, 25) g', [id],
    )
  }
  return s
}

interface Look { n: number; fresh: number; stamped: boolean; xi: number }
const look = async (c: Client, club: string): Promise<Look> => (await c.query<Look>(
  'select (select count(*)::int from players where club_id = $1) as n,' +
  "       (select count(*)::int from players where club_id = $1 and name not like 'OLD %') as fresh," +
  '       (select squad_selected_at is not null from clubs where id = $1) as stamped,' +
  "       (select count(*)::int from players where club_id = $1 and squad_role = 'Starting XI') as xi",
  [club])).rows[0]

/** is this session waiting on a lock right now? */
async function blocked(c: Client, pid: number): Promise<boolean> {
  const r = await c.query<{ ev: string | null }>(
    'select wait_event_type as ev from pg_stat_activity where pid = $1', [pid])
  return r.rows[0]?.ev === 'Lock'
}

void (async () => {
  const kick = new Client({ connectionString: url })
  const sq = new Client({ connectionString: url })
  const watch = new Client({ connectionString: url })
  await Promise.all([kick.connect(), sq.connect(), watch.connect()])
  const sqPid = (await sq.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0].pid
  const kickPid = (await kick.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0].pid

  const cleanup = async () => {
    await watch.query("delete from players where club_id in (select id from clubs where name like '" + TAG + "%')")
    await watch.query("delete from matches where home_club_id in (select id from clubs where name like '" + TAG + "%')" +
      " or away_club_id in (select id from clubs where name like '" + TAG + "%')")
    await watch.query("delete from clubs where name like '" + TAG + "%'")
  }
  await cleanup()

  try {
    // ================= R1: a kickoff claim already in flight =================
    const versions: [string, string][] = [
      ['084, with the lock', F084],
      ['084 WITHOUT the lock -- the check on its own', F084_NOLOCK],
      ['003, as production has it', F003],
    ]
    for (let v = 0; v < versions.length; v++) {
      const [version, body] = versions[v]
      console.log('\n   R1. a kickoff claim is in flight when the squad write arrives   [' + version + ']')
      await watch.query(body)
      const s = await scene(watch, 'r1-' + v)

      await kick.query('begin')
      const claim = await kick.query(
        "update matches set status = 'in_progress' where id = $1 and status = 'scheduled' returning id", [s.match])
      ok('the kickoff claimed the fixture (uncommitted)', claim.rowCount === 1, String(claim.rowCount))

      let verdict = ''
      const call = sq.query<{ n: number }>('select replace_squad($1, $2::jsonb) as n', [s.club, squad()])
        .then((r) => { verdict = 'gave ' + r.rows[0].n })
        .catch((e) => { verdict = String(e.message) })

      await sleep(1500)
      const waiting = await blocked(watch, sqPid)
      const mid = await look(watch, s.club)
      if (body === F084) {
        ok('the squad write is WAITING on the match row', waiting, 'wait_event_type was not Lock')
        ok('and nothing has been written yet', mid.fresh === 0 && mid.n === 25, JSON.stringify(mid))
      } else {
        ok('it did NOT wait', !waiting, 'it waited, so this is not the race')
        ok('IT HAS ALREADY DELETED THE SIDE', mid.fresh === 25, 'it did not -- ' + JSON.stringify(mid))
      }

      await kick.query('commit')
      await call
      const after = await look(watch, s.club)
      if (body === F084) {
        ok('once the claim committed it refused: MATCH_IN_PLAY', verdict.includes('MATCH_IN_PLAY'), verdict)
        ok('the men on the pitch are the same twenty-five', after.n === 25 && after.fresh === 0, JSON.stringify(after))
        ok('and the one-time slot is still free for later', after.stamped === false, JSON.stringify(after))
      } else {
        ok('it swapped the squad under the match', verdict === 'gave 25' && after.fresh === 25,
          verdict + ' / ' + JSON.stringify(after))
      }
    }

    // ================= R2: the squad write gets there first =================
    console.log('\n   R2. the squad write gets there first, then the kickoff   [084]')
    await watch.query(F084)
    {
      const s = await scene(watch, 'r2')
      await sq.query('begin')
      const gave = await sq.query<{ n: number }>('select replace_squad($1, $2::jsonb) as n', [s.club, squad()])
      ok('the squad went in (uncommitted)', Number(gave.rows[0].n) === 25, JSON.stringify(gave.rows[0]))

      let claimed = -1
      const claim = kick.query(
        "update matches set status = 'in_progress' where id = $1 and status = 'scheduled' returning id", [s.match])
        .then((r) => { claimed = r.rowCount ?? 0 })
        .catch((e) => { claimed = -2; console.log('      claim error ' + e.message) })

      await sleep(1500)
      ok('the kickoff is WAITING on the same row', await blocked(watch, kickPid), 'it did not wait')
      ok('it has not started yet', claimed === -1, String(claimed))

      await sq.query('commit')
      await claim
      const after = await look(watch, s.club)
      const st = await watch.query<{ status: string }>('select status from matches where id = $1', [s.match])
      ok('and then it kicked off', claimed === 1 && st.rows[0].status === 'in_progress',
        claimed + ' / ' + st.rows[0].status)
      ok('with the new twenty-five', after.n === 25 && after.fresh === 25, JSON.stringify(after))
      ok('and a legal eleven', after.xi === 11, JSON.stringify(after))
    }

    // ============== R3: two allocations at the same instant =================
    console.log('\n   R3. two squad allocations fired at the same instant, twelve times   [084]')
    {
      let onlyOne = 0, both = 0, neither = 0, wrongCount = 0
      const seen = new Set<string>()
      for (let i = 0; i < 12; i++) {
        const s = await scene(watch, 'r3-' + i)
        const [a, b] = await Promise.allSettled([
          sq.query<{ n: number }>('select replace_squad($1, $2::jsonb) as n', [s.club, squad()]),
          kick.query<{ n: number }>('select replace_squad($1, $2::jsonb) as n', [s.club, squad()]),
        ])
        const wins = [a, b].filter((r) => r.status === 'fulfilled').length
        const losses = [a, b].filter((r) => r.status === 'rejected'
          && String((r as PromiseRejectedResult).reason?.message).includes('ALREADY_SELECTED')).length
        for (const r of [a, b]) {
          if (r.status === 'rejected') seen.add(String((r as PromiseRejectedResult).reason?.message).split(':')[0])
        }
        if (wins === 1 && losses === 1) onlyOne++
        else if (wins === 2) both++
        else neither++
        const st = await look(watch, s.club)
        if (st.n !== 25 || st.fresh !== 25 || st.xi !== 11 || !st.stamped) {
          wrongCount++
          console.log('      left ' + JSON.stringify(st))
        }
      }
      ok('exactly one of the two won, every time', onlyOne === 12,
        'one ' + onlyOne + ', both ' + both + ', neither ' + neither)
      ok('the loser was told ALREADY_SELECTED', seen.size > 0 && [...seen].every((m) => m.includes('ALREADY_SELECTED')),
        [...seen].join(' | '))
      ok('and every club was left with one squad of twenty-five and an eleven', wrongCount === 0, wrongCount + ' wrong')
    }

    // ============== R4: a live match, no interleaving needed ================
    console.log('\n   R4. the fixture is already live   [084]')
    {
      const s = await scene(watch, 'r4')
      await watch.query("update matches set status='live' where id = $1", [s.match])
      let verdict = ''
      await sq.query('select replace_squad($1, $2::jsonb)', [s.club, squad()])
        .then(() => { verdict = 'gave it' })
        .catch((e) => { verdict = String(e.message) })
      ok('refused: MATCH_IN_PLAY', verdict.includes('MATCH_IN_PLAY'), verdict)
      const after = await look(watch, s.club)
      ok('squad untouched, slot still free', after.n === 25 && after.fresh === 0 && !after.stamped, JSON.stringify(after))

      await watch.query("update matches set status='completed' where id = $1", [s.match])
      const late = await sq.query<{ n: number }>('select replace_squad($1, $2::jsonb) as n', [s.club, squad()])
      const done = await look(watch, s.club)
      ok('and lands once the match is over', Number(late.rows[0].n) === 25 && done.fresh === 25, JSON.stringify(done))
    }
  } finally {
    try { await kick.query('rollback') } catch { /* nothing open */ }
    try { await sq.query('rollback') } catch { /* nothing open */ }
    await watch.query(F084)   // never leave 003 on the bench
    await cleanup()
    const left = await watch.query<{ n: number }>(
      "select count(*)::int as n from clubs where name like '" + TAG + "%'")
    console.log('\n   test clubs left behind: ' + left.rows[0].n)
    const src = await watch.query<{ lock: boolean }>(
      "select prosrc like '%for update%' as lock from pg_proc p" +
      " join pg_namespace x on x.oid = p.pronamespace" +
      " where x.nspname = 'public' and p.proname = 'replace_squad'")
    console.log('   replace_squad on the bench holds the lock: ' + src.rows[0].lock)
    await Promise.all([kick.end(), sq.end(), watch.end()])
  }

  console.log()
  console.log(failures === 0 ? 'Every check passed.' : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
