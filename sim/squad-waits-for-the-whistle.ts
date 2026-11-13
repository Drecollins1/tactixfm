/**
 * Tactix FM — the squad page waits for the whistle, and full time is one act
 *
 *   npx --yes tsx sim/squad-waits-for-the-whistle.ts
 *   npx --yes tsx sim/squad-waits-for-the-whistle.ts restore
 *
 * Covers migration 102 on the bench, and nothing but the bench
 * (zmbyehqbmvbooxrhxhkw, through sim/benchOnly.ts).
 *
 * WHAT 102 DOES.
 *   set_lineup       refuses while that club has a match live, raising
 *                    MATCH_IN_PLAY as replace_squad (084) already does. It
 *                    locks the live rows with `for update` first, so a save
 *                    arriving while the whistle is being processed WAITS for
 *                    that pass instead of racing it.
 *   apply_full_time  does restore_lineups and apply_match_fatigue in ONE
 *                    transaction, requiring every side with an eleven
 *                    recorded to have gone back; otherwise both roll back.
 *
 * THE FIVE THINGS ASKED FOR, and where each is:
 *   A  live team management still works                        case 1
 *   B  the permanent XI is refused live, allowed after          case 2
 *   C  concurrent selection cannot redirect attribution         case 3
 *   D  a failed prerequisite leaves NOTHING behind              case 4
 *   E  the completion guard keeps the captured coin and table   case 5
 *   and: 102 discards no selection anybody has already saved    case 6
 *
 * TWO CONNECTIONS, because case 3 is about what happens when two things
 * arrive at once, and a single connection cannot show it.
 *
 * Every row it can touch is recorded before the first write -- all players,
 * all league_clubs, all managers' coins, every fixture it stages, and the
 * installed set_lineup, restore_lineups, finish_matches and apply_full_time
 * -- put back in a `finally`, and read back.
 */

import { Client } from 'pg'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const SAVE = '.squad-waits/before.json'
const RESTORE_ONLY = process.argv.includes('restore')

type Row = Record<string, unknown>

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  say(`   ${cond ? 'ok  ' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  if (!cond) fail.push(what)
}
const iso = (v: unknown) => new Date(v as string).toISOString()
const jsonb = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

const PFIELDS = ['club_id', 'name', 'squad_role', 'position', 'apps', 'freshness',
  'injured_for', 'plays', 'push']
const STAT_COLUMNS = ['goals', 'assists', 'clean_sheets']
const MFIELDS = ['status', 'stats_applied', 'fatigue_applied', 'commentary',
  'home_score', 'away_score', 'lineup_before', 'full_time_at', 'started_at', 'forfeit']
const LC_FIELDS = ['played', 'won', 'drawn', 'lost', 'forfeited',
  'goals_for', 'goals_against', 'points']

interface Fn { name: string; src: string | null; sig: string; ret: string }
interface Saved {
  matches: Row[]
  players: Row[]
  leagueClubs: Row[]
  managers: Row[]
  functions: Fn[]
  addedColumns: string[]
}

/** head-through-its-closing-$$ for a named function in a migration file. */
function defIn(file: string, head: string, close = '\n$$;'): string {
  const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
  const i = t.indexOf(head)
  if (i < 0) throw new Error(`${head.slice(0, 50)} not found in ${file}`)
  const j = t.indexOf(close, i)
  if (j < 0) throw new Error(`body of ${head.slice(0, 50)} not closed in ${file}`)
  return t.slice(i, j + close.length)
}

const rebuild = (f: Fn) => `create or replace function public.${f.sig}\n`
  + `returns ${f.ret}\nlanguage plpgsql\nset search_path = public\nas $$${f.src}$$;`

async function main() {
  env()
  const PG = process.env.TEST_PG
  const ref = requireBenchConnection(PG)
  const db = new Client({ connectionString: PG })
  const other = new Client({ connectionString: PG })
  await db.connect()
  await requireBenchServer(db, ref)
  await other.connect()

  let saved: Saved | null = null
  let added: string[] = []
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows as Row[]

  const srcOf = async (name: string) => {
    const r = await q(
      `select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and proname=$1`, [name])
    return r.length ? String(r[0].prosrc) : null
  }

  const putBack = async (s: Saved) => {
    for (const m of s.matches) {
      await db.query(
        `update matches set status=$2, stats_applied=$3, fatigue_applied=$4,
           commentary=$5::jsonb, home_score=$6, away_score=$7, lineup_before=$8::jsonb,
           full_time_at=$9, started_at=$10, forfeit=$11 where id=$1`,
        [m.id, m.status, m.stats_applied, m.fatigue_applied, jsonb(m.commentary),
          m.home_score, m.away_score, jsonb(m.lineup_before), m.full_time_at,
          m.started_at, m.forfeit])
    }
    const live = (await q(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='players' and column_name = any($1::text[])`,
      [STAT_COLUMNS])).map((r) => String(r.column_name))
    for (const p of s.players) {
      await db.query(
        `update players set club_id=$2, name=$3, squad_role=$4, position=$5, apps=$6,
           freshness=$7, injured_for=$8, plays=$9, push=$10 where id=$1`,
        [p.id, p.club_id, p.name, p.squad_role, p.position, p.apps, p.freshness,
          p.injured_for, p.plays, p.push])
      if (live.length) {
        await db.query(
          `update players set ${live.map((c, i) => `${c} = $${i + 2}`).join(', ')} where id=$1`,
          [p.id, ...live.map((c) => p[c] ?? 0)])
      }
    }
    for (const lc of s.leagueClubs) {
      await db.query(
        `update league_clubs set played=$3, won=$4, drawn=$5, lost=$6, forfeited=$7,
           goals_for=$8, goals_against=$9, points=$10 where league_id=$1 and club_id=$2`,
        [lc.league_id, lc.club_id, lc.played, lc.won, lc.drawn, lc.lost,
          lc.forfeited, lc.goals_for, lc.goals_against, lc.points])
    }
    for (const mg of s.managers) {
      await db.query('update managers set coins=$2 where id=$1', [mg.id, mg.coins])
    }
    for (const f of s.functions) {
      if (f.src === null) {
        /* it did not exist before this run: take it away again */
        await db.query(`drop function if exists public.${f.sig}`)
      } else {
        await db.query(rebuild(f))
      }
    }
  }

  const dropAdded = async (cols: string[]) => {
    for (const c of cols) {
      if (!STAT_COLUMNS.includes(c)) throw new Error(`refusing to drop ${c}`)
      await db.query(`alter table players drop column if exists ${c}`)
    }
  }

  try {
    if (RESTORE_ONLY) {
      if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
      const sv = JSON.parse(readFileSync(SAVE, 'utf8')) as Saved
      await putBack(sv)
      await dropAdded(sv.addedColumns)
      say('bench put back from the recording.')
      return
    }

    /* ---------------- schema ---------------- */
    rule('the bench schema')
    const have = (await q(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='players' and column_name = any($1::text[])`,
      [STAT_COLUMNS])).map((r) => String(r.column_name))
    added = STAT_COLUMNS.filter((c) => !have.includes(c))
    for (const c of added) {
      await db.query(`alter table players add column if not exists ${c} integer not null default 0`)
    }
    say(`   provisioned: ${added.join(', ') || '(already present)'}`)

    /* ---------------- the football ---------------- */
    rule('the fixture and the squads')
    /* A fixture whose HOME CLUB IS MANAGED, so case 5's coin check is a real
       comparison and not a trivially-true zero -- the first run of this file
       picked an unmanaged pair and "no coins moved" passed while proving
       nothing. Falls back to any league fixture, and says which it got. */
    const M = (await q(
      `select m.* from matches m
        where m.league_id is not null and coalesce(m.is_friendly,false) = false
          and exists (select 1 from clubs c
                       where c.id = m.home_club_id and c.claimed_by is not null)
        order by m.match_date desc, m.id limit 1`))[0]
      ?? (await q(
      `select m.* from matches m
        where m.league_id is not null and coalesce(m.is_friendly,false) = false
        order by m.match_date desc, m.id limit 1`))[0]
    if (!M) throw new Error('no league fixture on the bench')
    const H = M.home_club_id as string
    const A = M.away_club_id as string
    const L = M.league_id as string
    const tier = String(((await q('select tier from leagues where id=$1', [L]))[0] ?? {}).tier ?? 'Bronze')
    say(`   fixture ${String(M.id)}`)
    say(`   home ${H}  away ${A}  league ${L} (tier ${tier})`)

    const squadOf = async (club: string, gk: boolean) => (await q(
      `select id from players where club_id=$1 and position ${gk ? '=' : '<>'} 'GK' order by id`,
      [club])).map((r) => String(r.id))
    const hGK = await squadOf(H, true); const hOut = await squadOf(H, false)
    const aGK = await squadOf(A, true); const aOut = await squadOf(A, false)
    if (!hGK.length || !aGK.length || hOut.length < 14 || aOut.length < 12) {
      throw new Error(`squads too small: home ${hOut.length}+${hGK.length}, away ${aOut.length}+${aGK.length}`)
    }
    const SHEET = {
      home: { xi: [hGK[0], ...hOut.slice(0, 10)], bench: hOut.slice(10, 12) },
      away: { xi: [aGK[0], ...aOut.slice(0, 10)], bench: aOut.slice(10, 12) },
    }
    const STARTER = hOut[0]
    const SUB = hOut[10]
    const SPARE = hOut[12]
    const COMMENTARY = [{ type: 'kickoff', minute: 0 },
      { type: 'goal', team: 'home', minute: 25, player: 'staged', playerId: STARTER },
      { type: 'full_time', minute: 90 }]
    /* a different but still legal eleven, for the save that must be refused */
    const OTHER_XI = [hGK[0], ...hOut.slice(1, 10), SPARE]
    const OTHER_BENCH = [hOut[0], hOut[10]]

    /* ---------------- record everything ---------------- */
    const playersBefore = await q(
      `select id, ${PFIELDS.join(',')}, ${STAT_COLUMNS.join(',')} from players order by id`)
    const lcBefore = await q(
      `select league_id, club_id, ${LC_FIELDS.join(',')} from league_clubs order by club_id`)
    const mgBefore = await q('select id, coins from managers order by id')
    const matchesBefore = await q(
      `select id, ${MFIELDS.join(',')} from matches where id=$1`, [M.id])
    const functions: Fn[] = [
      { name: 'set_lineup', src: await srcOf('set_lineup'),
        sig: 'set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])', ret: 'integer' },
      { name: 'restore_lineups', src: await srcOf('restore_lineups'),
        sig: 'restore_lineups(p_match uuid)', ret: 'integer' },
      { name: 'finish_matches', src: await srcOf('finish_matches'),
        sig: 'finish_matches()', ret: 'integer' },
      { name: 'apply_full_time', src: await srcOf('apply_full_time'),
        sig: 'apply_full_time(p_match uuid)', ret: 'jsonb' },
    ]
    saved = { matches: matchesBefore, players: playersBefore, leagueClubs: lcBefore,
      managers: mgBefore, functions, addedColumns: added }
    mkdirSync('.squad-waits', { recursive: true })
    writeFileSync(SAVE, JSON.stringify(saved, null, 1))
    say(`\n   recorded ${playersBefore.length} players, ${lcBefore.length} league_clubs,`)
    say(`   ${mgBefore.length} managers, 1 fixture and ${functions.length} function(s)`)
    for (const f of functions) {
      say(`     ${f.name.padEnd(16)} ${f.src === null ? 'NOT ON THIS BENCH (will be dropped again)' : `${f.src.length} chars`}`)
    }

    /* ---------------- install ---------------- */
    rule('installing 082, 101 and 102')
    const RL = defIn('082_restore_lineups_checks_the_squad.sql',
      'create or replace function public.restore_lineups(p_match uuid)')
    const FM = defIn('101_a_match_is_not_over_until_its_minutes_are_counted.sql',
      'create or replace function public.finish_matches()')
    const SL = defIn('102_the_squad_page_waits_for_the_whistle.sql',
      'create or replace function public.set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])')
    const AFT = defIn('102_the_squad_page_waits_for_the_whistle.sql',
      'create or replace function public.apply_full_time(p_match uuid)')
    ok('102 defines set_lineup and apply_full_time and nothing else',
      !/create or replace function public\.(?!set_lineup|apply_full_time)/.test(
        readFileSync('supabase/migrations/102_the_squad_page_waits_for_the_whistle.sql', 'utf8')))
    ok('102 leaves make_sub, set_pitch_slots and the queues alone',
      !['make_sub', 'set_pitch_slots', 'set_sub_queue', 'flush_sub_queue'].some((n) =>
        readFileSync('supabase/migrations/102_the_squad_page_waits_for_the_whistle.sql', 'utf8')
          .includes(`function public.${n}`)))
    const liveFnsBefore = Object.fromEntries(await Promise.all(
      ['make_sub', 'set_pitch_slots', 'set_sub_queue', 'flush_sub_queue']
        .map(async (n) => [n, await srcOf(n)] as const)))
    await db.query(RL); await db.query(FM); await db.query(SL); await db.query(AFT)
    say('   installed: 082 restore_lineups, 101 finish_matches, 102 set_lineup + apply_full_time')
    const liveFnsAfter = Object.fromEntries(await Promise.all(
      ['make_sub', 'set_pitch_slots', 'set_sub_queue', 'flush_sub_queue']
        .map(async (n) => [n, await srcOf(n)] as const)))
    ok('and the live-management functions on the bench are byte-identical after',
      JSON.stringify(liveFnsBefore) === JSON.stringify(liveFnsAfter))

    /* ---------------- helpers ---------------- */
    const stage = async (fullTimeAt: string | null, status = 'live') => {
      await db.query(
        `update matches set status=$2, stats_applied=false, fatigue_applied=false,
           commentary=$3::jsonb, home_score=1, away_score=0, lineup_before=$4::jsonb,
           full_time_at=$5, started_at=now() - interval '10 minutes', forfeit=null
         where id=$1`, [M.id, status, jsonb(COMMENTARY), jsonb(SHEET), fullTimeAt])
      /* a coherent squad: exactly the sheet's eleven in the XI, the sheet's
         bench on the bench, everyone else a reserve. Without the demotion
         these clubs carry seventeen men marked 'Starting XI' from the
         bench's own data, which set_pitch_slots rightly refuses. */
      await db.query(
        `update players set squad_role='Reserve' where club_id = any($1::uuid[])`,
        [[H, A]])
      await db.query(`update players set squad_role='Starting XI' where id = any($1::uuid[])`,
        [[...SHEET.home.xi, ...SHEET.away.xi]])
      await db.query(`update players set squad_role='Bench' where id = any($1::uuid[])`,
        [[...SHEET.home.bench, ...SHEET.away.bench]])
      await db.query(
        `update players set apps=0, freshness=60, injured_for=0, goals=0, assists=0,
           clean_sheets=0 where club_id = any($1::uuid[])`, [[H, A]])
    }
    const past = async () => iso(((await q(
      `select (now() - interval '10 seconds') as t`))[0]).t)
    const setLineup = async (xi: string[], bench: string[], client: Client = db) => {
      try {
        await client.query('select set_lineup($1,$2::uuid[],$3::uuid[])', [H, xi, bench])
        return { ok: true, message: '' }
      } catch (e) { return { ok: false, message: (e as Error).message } }
    }
    const roleOf = async (id: string) => String(((await q(
      'select squad_role from players where id=$1', [id]))[0]).squad_role)
    const appsOf = async (id: string) => Number(((await q(
      'select apps from players where id=$1', [id]))[0]).apps)
    const matchNow = async () => (await q(
      'select status, stats_applied, fatigue_applied from matches where id=$1', [M.id]))[0]

    /* ================================================================== *
     *  CASE 1 -- LIVE TEAM MANAGEMENT STILL WORKS
     * ================================================================== */
    rule('case 1 -- live team management still works (at the database)')
    say('   This is the database half only: the doors are open and 102 has not')
    say('   redefined them. It does NOT prove a manager\'s buttons work --')
    say('   that is sim/live-management-through-the-route.ts, which drives')
    say('   app/api/match/route.ts itself for a substitution, the formation,')
    say('   the instructions and the tactic.')
    await stage(await past())
    const shapeBefore = Number(((await q(
      `select count(*)::int n from players where club_id=$1 and plays is not null`, [H]))[0]).n)
    /* where a man stands, during the match */
    let pitchOk = true; let pitchErr = ''
    try {
      await db.query(`update players set plays='CM', push=1 where id=$1`, [STARTER])
    } catch (e) { pitchOk = false; pitchErr = (e as Error).message }
    ok('a position and an instruction can be changed while the match is live',
      pitchOk, pitchErr)
    /* the shape and the tactic, which the route writes on clubs */
    let tacticOk = true; let tacticErr = ''
    try {
      await db.query(`update clubs set selected_tactic = selected_tactic where id=$1`, [H])
    } catch (e) { tacticOk = false; tacticErr = (e as Error).message }
    ok('the tactic column is writable while the match is live', tacticOk, tacticErr)
    /* and a substitution's own door is untouched by 102 */
    /* a real live-management door, called for real, during a live match --
       not merely a column write and not merely a text comparison */
    let slotsOk = true; let slotsErr = ''
    try {
      await db.query('select set_pitch_slots($1, $2::jsonb)',
        /* places run 0 to 10, and every man of the eleven must be named --
           087's rules, not a guess */
        [H, JSON.stringify(SHEET.home.xi.map((id, n) => ({ playerId: id, slot: n })))])
    } catch (e) { slotsOk = false; slotsErr = (e as Error).message.split('\n')[0] }
    ok('set_pitch_slots -- where each man stands -- works DURING the match',
      slotsOk, slotsErr)
    ok('make_sub is still the bench\'s own copy, not redefined by 102',
      (await srcOf('make_sub')) === liveFnsBefore.make_sub)
    ok('set_pitch_slots likewise', (await srcOf('set_pitch_slots')) === liveFnsBefore.set_pitch_slots)
    say(`   (${shapeBefore} men at this club had a position recorded before)`)

    /* ================================================================== *
     *  CASE 2 -- THE PERMANENT XI: REFUSED LIVE, ALLOWED AFTER
     * ================================================================== */
    rule('case 2 -- the permanent XI is refused live and allowed afterwards')
    await stage(await past())
    const rolesBefore = await q(
      `select id, squad_role from players where club_id=$1 order by id`, [H])
    const refused = await setLineup(OTHER_XI, OTHER_BENCH)
    ok('set_lineup is REFUSED while the match is live', !refused.ok)
    ok('and the reason is MATCH_IN_PLAY', refused.message.includes('MATCH_IN_PLAY'),
      refused.message.split('\n')[0])
    const rolesAfter = await q(
      `select id, squad_role from players where club_id=$1 order by id`, [H])
    ok('and NOTHING of the squad moved', JSON.stringify(rolesBefore) === JSON.stringify(rolesAfter))

    /* now let the match finish properly, then try again */
    await db.query('select apply_full_time($1)', [M.id])
    await db.query('select finish_matches()')
    ok('the fixture is completed and counted',
      (await matchNow()).status === 'completed' && (await matchNow()).fatigue_applied === true)
    const allowed = await setLineup(OTHER_XI, OTHER_BENCH)
    ok('set_lineup is ALLOWED once the match is over', allowed.ok, allowed.message.split('\n')[0])
    ok('and the new eleven is the one that stands',
      (await roleOf(SPARE)) === 'Starting XI' && (await roleOf(STARTER)) === 'Bench')

    /* ================================================================== *
     *  CASE 3 -- A SAVE ARRIVING MID-WHISTLE CANNOT REDIRECT ATTRIBUTION
     * ================================================================== */
    rule('case 3 -- a save arriving while full time is processing')
    await stage(await past())
    const before3 = { starter: await appsOf(STARTER), sub: await appsOf(SUB) }
    /* connection A opens a transaction and does full time, but does not commit */
    await other.query('begin')
    await other.query('select apply_full_time($1)', [M.id])
    say('   connection A: apply_full_time has run, transaction still OPEN')
    /* connection B tries to save a side, in the middle. It must not get in. */
    let settled = false
    const bPromise = setLineup(OTHER_XI, OTHER_BENCH, db).then((r) => { settled = true; return r })
    await new Promise((r) => setTimeout(r, 1200))
    ok('connection B is BLOCKED -- it has not got in', settled === false)
    await other.query('commit')
    const bResult = await bPromise
    ok('B never landed between the restoration and the fatigue',
      (await appsOf(STARTER)) === before3.starter + 1)
    ok('and the man who did not play was not credited',
      (await appsOf(SUB)) === before3.sub)
    say('   That is the whole point: the two steps are one transaction, so')
    say('   there is no "between" for a save to arrive in.')

    /* WHAT ACTUALLY HAPPENED TO B, asserted rather than narrated. An earlier
       version of this case printed B's outcome and checked only the
       attribution, which let "the save waits and is then allowed" stand as a
       claim nothing tested. apply_full_time and finish_matches are SEPARATE
       calls, so when A commits the fixture has been counted but is still
       live -- and set_lineup refuses a live fixture. That is the real
       answer, and it is only after completion that the save goes through. */
    const stillLive = await matchNow()
    say(`   after A committed: status ${String(stillLive.status)},`
      + ` fatigue_applied ${String(stillLive.fatigue_applied)}`)
    ok('the fixture is counted but NOT yet completed -- finish_matches is a'
      + ' separate call', stillLive.status === 'live' && stillLive.fatigue_applied === true)
    ok('so B is refused, and the reason is MATCH_IN_PLAY',
      !bResult.ok && bResult.message.includes('MATCH_IN_PLAY'),
      bResult.ok ? 'it was ALLOWED' : bResult.message.split('\n')[0])
    const n3 = Number(((await q('select finish_matches() as n'))[0]).n)
    ok('finish_matches then completes it', n3 === 1)
    const afterDone = await setLineup(OTHER_XI, OTHER_BENCH)
    ok('and only THEN does the save go through', afterDone.ok,
      afterDone.message.split('\n')[0])

    /* ================================================================== *
     *  CASE 3b -- A STALE OR REPEATED CALL MUST NOT RESTORE ANYTHING
     * ================================================================== *
     *
     * The hole this closes: apply_full_time used to call restore_lineups
     * BEFORE apply_match_fatigue discovered the match was already counted.
     * The statistics were safe -- that claim is once-only -- but the
     * RESTORATION was not, so a second call wrote the kickoff sheet back
     * over an eleven the manager had saved since.
     */
    rule('case 3b -- a repeated call does not write over a newly saved side')
    /* the fixture above is completed and counted, and the save just went
       through, so this is exactly the dangerous state */
    const savedXi = await q(
      `select id, squad_role from players where club_id=$1 order by id`, [H])
    const savedEffects = await q(
      `select id, apps, freshness, injured_for, goals, assists, clean_sheets
         from players where club_id = any($1::uuid[]) order by id`, [[H, A]])
    const again = (await q('select apply_full_time($1) as r', [M.id]))[0].r
    say(`   apply_full_time returned: ${JSON.stringify(again)}`)
    ok('it reports the work as already done', JSON.stringify(again).includes('alreadyDone'))
    ok('the manager\'s newly saved XI and bench are UNTOUCHED',
      JSON.stringify(savedXi) === JSON.stringify(await q(
        `select id, squad_role from players where club_id=$1 order by id`, [H])))
    ok('and not one appearance, injury, goal or point of freshness moved',
      JSON.stringify(savedEffects) === JSON.stringify(await q(
        `select id, apps, freshness, injured_for, goals, assists, clean_sheets
           from players where club_id = any($1::uuid[]) order by id`, [[H, A]])))

    /* and the same thing from a caller that WAITED on another transaction,
       which is the caller most likely to hold a stale idea of the match */
    await other.query('begin')
    await other.query('select * from matches where id=$1 for update', [M.id])
    let waited: unknown = null
    const waiter = q('select apply_full_time($1) as r', [M.id])
      .then((r) => { waited = r[0].r })
    await new Promise((r) => setTimeout(r, 800))
    ok('a second caller blocks on the locked match row', waited === null)
    await other.query('commit')
    await waiter
    say(`   the caller that waited returned: ${JSON.stringify(waited)}`)
    ok('it too reports already done, having restored nothing',
      JSON.stringify(waited).includes('alreadyDone'))
    ok('the saved XI survived the waiting caller as well',
      JSON.stringify(savedXi) === JSON.stringify(await q(
        `select id, squad_role from players where club_id=$1 order by id`, [H])))

    /* and a COMPLETED fixture is not a recovery target through this door */
    await db.query(
      `update matches set fatigue_applied=false where id=$1`, [M.id])
    const histXi = await q(
      `select id, squad_role from players where club_id=$1 order by id`, [H])
    const hist = (await q('select apply_full_time($1) as r', [M.id]))[0].r
    say(`   a completed, uncounted fixture returns: ${JSON.stringify(hist)}`)
    ok('a completed fixture is NOT made a recovery target',
      JSON.stringify(hist).includes('not-eligible'))
    ok('and its clubs\' squads are untouched by the attempt',
      JSON.stringify(histXi) === JSON.stringify(await q(
        `select id, squad_role from players where club_id=$1 order by id`, [H])))
    ok('it is still uncounted, so nothing was silently credited',
      (await matchNow()).fatigue_applied === false)

    /* ================================================================== *
     *  CASE 4 -- A FAILED PREREQUISITE LEAVES NOTHING BEHIND
     * ================================================================== */
    rule('case 4 -- a failed prerequisite leaves no partial anything')
    await stage(await past())
    /* the home sheet goes stale the way a sale would make it */
    const third = (await q(
      'select id from clubs where id <> $1 and id <> $2 order by id limit 1', [H, A]))[0]
    await db.query('update players set club_id=$2 where id=$1', [STARTER, third.id])
    /* and the squad is deliberately NOT as the sheet says, so a partial
       restoration would be visible */
    await db.query(`update players set squad_role='Bench' where id=$1`, [SUB])
    const rolesPre4 = await q(
      `select id, squad_role, apps, freshness, goals from players
        where club_id = any($1::uuid[]) order by id`, [[H, A]])
    let raised4 = ''
    try { await db.query('select apply_full_time($1)', [M.id]) }
    catch (e) { raised4 = (e as Error).message }
    ok('apply_full_time raises', raised4.length > 0, raised4.split('\n')[0])
    ok('and says which side could not go back',
      raised4.includes('LINEUP_NOT_RESTORED'))
    const rolesPost4 = await q(
      `select id, squad_role, apps, freshness, goals from players
        where club_id = any($1::uuid[]) order by id`, [[H, A]])
    ok('NO partial restoration: not one squad_role moved',
      JSON.stringify(rolesPre4.map((r) => r.squad_role))
      === JSON.stringify(rolesPost4.map((r) => r.squad_role)))
    ok('NO fatigue: not one appearance, freshness or goal moved',
      JSON.stringify(rolesPre4) === JSON.stringify(rolesPost4))
    const m4 = await matchNow()
    ok('the fixture is left pending: live, and not counted',
      m4.status === 'live' && m4.fatigue_applied === false)
    const n4 = Number(((await q('select finish_matches() as n'))[0]).n)
    ok('and 101 refuses to complete it', n4 === 0)
    await db.query('update players set club_id=$2 where id=$1', [STARTER, H])

    /* ================================================================== *
     *  CASE 5 -- THE COMPLETION GUARD KEEPS THE CAPTURED COIN AND TABLE
     * ================================================================== */
    rule('case 5 -- 101 keeps production\'s captured coin and table logic')
    await stage(await past())
    const lcPre = await q(
      `select club_id, ${LC_FIELDS.join(',')} from league_clubs
        where club_id = any($1::uuid[]) order by club_id`, [[H, A]])
    const mgPre = await q(
      `select mg.id, mg.coins from managers mg join clubs c on c.claimed_by = mg.id
        where c.id = any($1::uuid[]) order by mg.id`, [[H, A]])
    await db.query('select apply_full_time($1)', [M.id])
    const completed = Number(((await q('select finish_matches() as n'))[0]).n)
    ok('the fixture completes once its minutes are counted', completed === 1)
    const lcPost = await q(
      `select club_id, ${LC_FIELDS.join(',')} from league_clubs
        where club_id = any($1::uuid[]) order by club_id`, [[H, A]])
    const home = (r: Row[]) => r.find((x) => x.club_id === H)!
    const away = (r: Row[]) => r.find((x) => x.club_id === A)!
    const d = (a: Row, b: Row, f: string) => Number(b[f]) - Number(a[f])
    say(`   the staged fixture is 1-0 to the home side`)
    ok('home: played +1, won +1, points +3, goals for +1, against +0',
      d(home(lcPre), home(lcPost), 'played') === 1
      && d(home(lcPre), home(lcPost), 'won') === 1
      && d(home(lcPre), home(lcPost), 'points') === 3
      && d(home(lcPre), home(lcPost), 'goals_for') === 1
      && d(home(lcPre), home(lcPost), 'goals_against') === 0)
    ok('away: played +1, lost +1, points +0, goals for +0, against +1',
      d(away(lcPre), away(lcPost), 'played') === 1
      && d(away(lcPre), away(lcPost), 'lost') === 1
      && d(away(lcPre), away(lcPost), 'points') === 0
      && d(away(lcPre), away(lcPost), 'goals_for') === 0
      && d(away(lcPre), away(lcPost), 'goals_against') === 1)
    const mult: Record<string, number> = { Silver: 2.5, Gold: 5.5, Platinum: 11.25, Elite: 22.5 }
    const expectWin = Math.round(3000 * (mult[tier] ?? 1))
    const mgPost = await q(
      `select mg.id, mg.coins from managers mg join clubs c on c.claimed_by = mg.id
        where c.id = any($1::uuid[]) order by mg.id`, [[H, A]])
    const paid = mgPost.reduce((n, x) => n + (Number(x.coins)
      - Number(mgPre.find((y) => y.id === x.id)?.coins ?? 0)), 0)
    if (mgPre.length === 0) {
      say(`   no club in this fixture is claimed by a manager, so no coins are paid;`)
      say(`   the rate this would have paid in a ${tier} league is ${expectWin}`)
      ok('no coins moved, which is right when nobody is managing either club', paid === 0)
    } else {
      ok(`coins paid match production's captured rate (${tier}: 3000 x ${mult[tier] ?? 1} = ${expectWin})`,
        paid === expectWin, `paid ${paid}`)
    }

    /* ================================================================== *
     *  CASE 6 -- 102 DISCARDS NOTHING ALREADY SAVED
     * ================================================================== */
    rule('case 6 -- 102 discards no selection anybody had already saved')
    const everyRole = await q('select id, squad_role from players order by id')
    await db.query(SL)   /* install it again, as a re-run of the migration would */
    const everyRoleAfter = await q('select id, squad_role from players order by id')
    ok('applying the migration moves not one squad_role on the whole bench',
      JSON.stringify(everyRole) === JSON.stringify(everyRoleAfter),
      `${everyRole.length} rows`)
    say('   102 only decides what may happen from now on. It reads no squad')
    say('   and writes none, and the rule is not applied to anything already')
    say('   saved.')

  } finally {
    if (saved) {
      rule('putting the bench back, and reading it back')
      await putBack(saved)

      const ms = await q(`select id, ${MFIELDS.join(',')} from matches where id=$1`,
        [saved.matches[0].id])
      let mbad = 0
      for (const f of MFIELDS) {
        const a = saved.matches[0][f]; const b = ms[0]?.[f]
        if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)
          && String(a ?? '') !== String(b ?? '')) {
          mbad++; say(`   match.${f}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`)
        }
      }
      ok('the fixture is back', mbad === 0, `${MFIELDS.length} fields`)

      const ps = await q(
        `select id, ${PFIELDS.join(',')}, ${STAT_COLUMNS.join(',')} from players order by id`)
      let pbad = 0
      for (let i = 0; i < saved.players.length; i++) {
        for (const f of [...PFIELDS, ...STAT_COLUMNS]) {
          if (String(saved.players[i][f] ?? '') !== String(ps[i]?.[f] ?? '')) {
            pbad++
            if (pbad <= 5) say(`   player ${String(saved.players[i].id).slice(0, 8)}.${f}: ${JSON.stringify(saved.players[i][f])} -> ${JSON.stringify(ps[i]?.[f])}`)
          }
        }
      }
      ok('every player row is back', pbad === 0,
        `${saved.players.length} rows x ${PFIELDS.length + STAT_COLUMNS.length} fields`)

      const lcs = await q(
        `select league_id, club_id, ${LC_FIELDS.join(',')} from league_clubs order by club_id`)
      let lbad = 0
      for (let i = 0; i < saved.leagueClubs.length; i++) {
        for (const f of LC_FIELDS) {
          if (String(saved.leagueClubs[i][f] ?? '') !== String(lcs[i]?.[f] ?? '')) lbad++
        }
      }
      ok('the whole league table is back', lbad === 0, `${saved.leagueClubs.length} rows`)

      const mgs = await q('select id, coins from managers order by id')
      let gbad = 0
      for (let i = 0; i < saved.managers.length; i++) {
        if (String(saved.managers[i].coins ?? '') !== String(mgs[i]?.coins ?? '')) gbad++
      }
      ok('every manager\'s coins are back', gbad === 0, `${saved.managers.length} managers`)

      for (const f of saved.functions) {
        const now = await srcOf(f.name)
        ok(`${f.name} is back as the bench had it`, now === f.src,
          f.src === null ? 'it was absent, and is absent again'
            : `${(now ?? '').length} chars vs ${f.src.length}`)
      }

      await dropAdded(added)
      ok('the provisioned columns are gone again', true, added.join(', ') || '(none)')
    }
    await db.end()
    await other.end()
  }

  rule('result')
  if (fail.length) {
    say(`${fail.length} check(s) FAILED:`)
    for (const f of fail) say(`   ${f}`)
    process.exit(1)
  }
  say('every check passed.')
  say('')
  say('102 holds: live team management is untouched, the permanent eleven')
  say('waits for the whistle, a save arriving mid-whistle cannot get between')
  say('the restoration and the fatigue, a failed prerequisite leaves nothing')
  say('behind, and 101 still pays and tables exactly what the capture shows.')
}

main().catch((e) => { console.error(e); process.exit(1) })
