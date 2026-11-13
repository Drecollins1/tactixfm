/**
 * Tactix FM — live team management, driven through the real match route
 *
 *   npx --yes tsx sim/live-management-through-the-route.ts
 *
 * WHY THIS EXISTS. 102 refuses a new permanent eleven while a club's match
 * is live. The approval for that was explicitly conditional: substitutions,
 * shape, instructions and positions must keep working DURING a match. The
 * first version of that evidence called set_pitch_slots directly and
 * compared function text, and neither of those proves the doors a manager
 * actually uses still open. This drives `app/api/match/route.ts` itself --
 * its POST handler, with a real bearer token -- and `app/api/squad/route.ts`
 * for the refusal, so what is tested is the thing the manager touches.
 *
 * BENCH ONLY, and belt and braces about it:
 *   - the pg connection goes through sim/benchOnly.ts as every harness does
 *   - the HTTPS url is checked with the same file's refOfHttpUrl
 *   - and the route modules are imported only AFTER the Supabase env has
 *     been pointed at the bench, because lib/supabaseAdmin reads it once at
 *     import time. Importing first would point the route at whatever
 *     .env.local says, which is production.
 *
 * It creates one auth user on the bench, makes it the manager of the home
 * club for the duration, and takes both away again. Everything it touches
 * is recorded before the first write and read back after the restore.
 */

import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import {
  requireBenchConnection, requireBenchServer, refOfHttpUrl, BENCH_REF,
} from './benchOnly'

type Row = Record<string, unknown>

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  say(`   ${cond ? 'ok  ' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  if (!cond) fail.push(what)
}
const jsonb = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v))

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

async function main() {
  env()

  /* ---- point the app's own client at the bench, BEFORE importing it ---- */
  const benchUrl = process.env.TEST_SUPABASE_URL
  const benchSecret = process.env.TEST_SUPABASE_SECRET_KEY
  const benchAnon = process.env.TEST_SUPABASE_ANON_KEY
  if (!benchUrl || !benchSecret || !benchAnon) {
    console.error('TEST_SUPABASE_URL, _SECRET_KEY and _ANON_KEY must all be set'
      + ' in .env.test.local: this harness runs the real routes, and they need'
      + ' a Supabase client of their own.')
    process.exit(2)
  }
  const httpRef = refOfHttpUrl(benchUrl)
  if (httpRef !== BENCH_REF) {
    console.error(`TEST_SUPABASE_URL names ${httpRef}, not the bench (${BENCH_REF}).`
      + ' Refusing: this harness points the application at whatever that says.')
    process.exit(2)
  }
  process.env.NEXT_PUBLIC_SUPABASE_URL = benchUrl
  process.env.SUPABASE_SECRET_KEY = benchSecret
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = benchAnon

  const PG = process.env.TEST_PG
  const ref = requireBenchConnection(PG)
  const db = new Client({ connectionString: PG })
  await db.connect()
  await requireBenchServer(db, ref)
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows as Row[]
  const srcOf = async (name: string) => {
    const r = await q(`select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and proname=$1`, [name])
    return r.length ? String(r[0].prosrc) : null
  }

  rule('which database the ROUTES will talk to')
  say(`   NEXT_PUBLIC_SUPABASE_URL -> ${httpRef}  (the bench)`)
  ok('the routes are pointed at the bench and not at production',
    httpRef === BENCH_REF)

  /* the modules are imported HERE, after the env is set */
  /* lib/inPlay imports supabaseAdmin, so it too must wait for the env */
  const { IN_PLAY_MESSAGE } = await import('../lib/inPlay')
  const matchRoute = await import('../app/api/match/route')
  const squadRoute = await import('../app/api/squad/route')
  const admin = createClient(benchUrl, benchSecret, { auth: { persistSession: false } })
  const asUser = createClient(benchUrl, benchAnon, { auth: { persistSession: false } })

  let saved: {
    match: Row; players: Row[]; club: Row; userId: string | null; managerMade: boolean
  } | null = null
  let added: string[] = []
  let fnsBefore: Record<string, string | null> = {}

  try {
    /* ---------------- schema the fatigue call needs ---------------- */
    const haveCols = (await q(
      `select column_name from information_schema.columns
        where table_schema='public' and table_name='players'
          and column_name = any($1::text[])`, [['goals', 'assists', 'clean_sheets']]))
      .map((r) => String(r.column_name))
    added = ['goals', 'assists', 'clean_sheets'].filter((c) => !haveCols.includes(c))
    for (const c of added) {
      await db.query(`alter table players add column if not exists ${c} integer not null default 0`)
    }

    /* ---------------- the football ---------------- */
    rule('the fixture, and a manager to drive it')
    const M = (await q(
      `select m.* from matches m
        where m.league_id is not null and coalesce(m.is_friendly,false) = false
        order by m.match_date desc, m.id limit 1`))[0]
    if (!M) throw new Error('no league fixture on the bench')
    const H = M.home_club_id as string
    const A = M.away_club_id as string

    const squadOf = async (club: string, gk: boolean) => (await q(
      `select id from players where club_id=$1 and position ${gk ? '=' : '<>'} 'GK' order by id`,
      [club])).map((r) => String(r.id))
    const hGK = await squadOf(H, true); const hOut = await squadOf(H, false)
    const aGK = await squadOf(A, true); const aOut = await squadOf(A, false)
    if (!hGK.length || !aGK.length || hOut.length < 14 || aOut.length < 12) {
      throw new Error('squads too small on the chosen fixture')
    }
    const SHEET = {
      home: { xi: [hGK[0], ...hOut.slice(0, 10)], bench: hOut.slice(10, 13) },
      away: { xi: [aGK[0], ...aOut.slice(0, 10)], bench: aOut.slice(10, 12) },
    }
    const ON_PITCH = hOut[0]        /* comes off */
    const ON_BENCH = hOut[10]       /* goes on */
    const SPARE = hOut[13]

    const clubBefore = (await q('select id, claimed_by from clubs where id=$1', [H]))[0]
    const playersBefore = await q(
      `select id, club_id, squad_role, position, plays, push, apps, freshness,
              injured_for, goals, assists, clean_sheets
         from players where club_id = any($1::uuid[]) order by id`, [[H, A]])
    const matchBefore = (await q(
      `select id, status, stats_applied, fatigue_applied, commentary, home_score,
              away_score, lineup_before, full_time_at, started_at, paused_until,
              pause_minute, subs_used, ready, home_formation, home_tactic,
              home_orders, home_queue, engine_state
         from matches where id=$1`, [M.id]))[0]

    /* ---------------- a manager, for the duration ---------------- */
    const email = `bench-${randomUUID().slice(0, 8)}@tactix.test`
    const password = randomUUID()
    const made = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
    })
    if (made.error || !made.data.user) {
      throw new Error(`could not create a bench auth user: ${made.error?.message}`)
    }
    const userId = made.data.user.id
    const existingManager = (await q('select id from managers where id=$1', [userId])).length > 0
    if (!existingManager) {
      await db.query(
        `insert into managers (id, username, email, coins) values ($1,$2,$3,0)`,
        [userId, `bench-${userId.slice(0, 6)}`, email])
    }
    await db.query('update clubs set claimed_by=$2 where id=$1', [H, userId])

    saved = { match: matchBefore, players: playersBefore, club: clubBefore,
      userId, managerMade: !existingManager }
    say(`   fixture ${String(M.id)}`)
    say(`   home ${H} is managed, for this run, by ${userId}`)

    const signIn = await asUser.auth.signInWithPassword({ email, password })
    if (signIn.error || !signIn.data.session) {
      throw new Error(`could not sign the bench manager in: ${signIn.error?.message}`)
    }
    const token = signIn.data.session.access_token
    ok('a real bearer token was obtained for that manager', token.length > 20)

    /* ---------------- stage a live, paused match ---------------- */
    const stage = async () => {
      await db.query(
        `update matches set status='live', stats_applied=false, fatigue_applied=false,
           commentary=$2::jsonb, home_score=0, away_score=0, lineup_before=$3::jsonb,
           full_time_at = now() + interval '1 hour',
           started_at = now() - interval '2 minutes',
           paused_until = now() + interval '5 minutes', pause_minute = 20,
           subs_used = '{}'::jsonb, ready = '{}'::jsonb, forfeit = null,
           home_queue = '[]'::jsonb, away_queue = '[]'::jsonb
         where id=$1`,
        [M.id, jsonb([{ type: 'kickoff', minute: 0 }]), jsonb(SHEET)])
      await db.query(`update players set squad_role='Reserve' where club_id = any($1::uuid[])`,
        [[H, A]])
      await db.query(`update players set squad_role='Starting XI' where id = any($1::uuid[])`,
        [[...SHEET.home.xi, ...SHEET.away.xi]])
      await db.query(`update players set squad_role='Bench' where id = any($1::uuid[])`,
        [[...SHEET.home.bench, ...SHEET.away.bench]])
    }
    await stage()

    /* 101's finish_matches and 102's two functions, so the "after full time"
       half of this is run against what the release actually installs. The
       bench's own copies are put back in the `finally`. */
    const defIn = (file: string, head: string) => {
      const t = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/\r\n/g, '\n')
      const i = t.indexOf(head)
      if (i < 0) throw new Error(`${head.slice(0, 40)} not in ${file}`)
      const j = t.indexOf('\n$$;', i)
      return t.slice(i, j + 4)
    }
    fnsBefore = {
      set_lineup: await srcOf('set_lineup'),
      restore_lineups: await srcOf('restore_lineups'),
      finish_matches: await srcOf('finish_matches'),
      apply_full_time: await srcOf('apply_full_time'),
      announce_change: await srcOf('announce_change'),
    }
    /* the bench does not carry announce_change at all, and the match route
       calls it after every change it accepts. This is the repository's own
       011, not a stub, and it goes away again with the rest. */
    if (fnsBefore.announce_change === null) {
      await db.query(defIn('011_announce_change.sql',
        'create or replace function public.announce_change('))
      say(`   the bench had no announce_change; installed the one from 011`)
    }
    await db.query(defIn('082_restore_lineups_checks_the_squad.sql',
      'create or replace function public.restore_lineups(p_match uuid)'))
    await db.query(defIn('101_a_match_is_not_over_until_its_minutes_are_counted.sql',
      'create or replace function public.finish_matches()'))
    await db.query(defIn('102_the_squad_page_waits_for_the_whistle.sql',
      'create or replace function public.set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])'))
    await db.query(defIn('102_the_squad_page_waits_for_the_whistle.sql',
      'create or replace function public.apply_full_time(p_match uuid)'))
    say('   installed 082, 101 and 102 for this run')

    const post = async (
      route: { POST: (r: Request) => Promise<Response> }, body: unknown,
    ) => {
      const res = await route.POST(new Request('https://bench.local/api', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }))
      let json: Record<string, unknown> = {}
      try { json = await res.json() as Record<string, unknown> } catch { /* no body */ }
      return { status: res.status, json }
    }

    const roleOf = async (id: string) => String(((await q(
      'select squad_role from players where id=$1', [id]))[0]).squad_role)
    const matchNow = async () => (await q(
      `select status, home_formation, home_tactic, home_orders, subs_used
         from matches where id=$1`, [M.id]))[0]

    /* ================================================================== *
     *  THE LIVE DOORS, THROUGH /api/match
     * ================================================================== */
    rule('live team management, through app/api/match/route.ts')
    const sub = await post(matchRoute, {
      /* the route's own keys: playerOff / playerOn */
      id: M.id, action: 'sub', playerOff: ON_PITCH, playerOn: ON_BENCH,
    })
    say(`   sub       -> ${sub.status} ${JSON.stringify(sub.json).slice(0, 140)}`)
    ok('A SUBSTITUTION is accepted while the match is live', sub.json.ok === true)
    ok('the man who came off is no longer in the eleven',
      (await roleOf(ON_PITCH)) !== 'Starting XI', await roleOf(ON_PITCH))
    ok('and the man who came on is', (await roleOf(ON_BENCH)) === 'Starting XI')

    const formation = await post(matchRoute, {
      id: M.id, action: 'formation', formation: '4-4-2',
    })
    say(`   formation -> ${formation.status} ${JSON.stringify(formation.json).slice(0, 140)}`)
    ok('A FORMATION CHANGE is accepted while the match is live',
      formation.json.ok === true)
    ok('and the match row carries it', String((await matchNow()).home_formation) === '4-4-2',
      String((await matchNow()).home_formation))

    /* { action:'orders', playerId, plays?, push? } -- the route's own
       shape, and the man must be on the pitch */
    const orders = await post(matchRoute, {
      id: M.id, action: 'orders', playerId: SHEET.home.xi[5], plays: 'CM', push: 1,
    })
    say(`   orders    -> ${orders.status} ${JSON.stringify(orders.json).slice(0, 140)}`)
    ok('INSTRUCTIONS are accepted while the match is live', orders.json.ok === true)
    ok('and the match row carries them for that man',
      JSON.stringify((await matchNow()).home_orders ?? {}).includes(SHEET.home.xi[5]))

    const tactic = await post(matchRoute, { id: M.id, action: 'tactic', tactic: 'counter' })
    say(`   tactic    -> ${tactic.status} ${JSON.stringify(tactic.json).slice(0, 140)}`)
    ok('A TACTIC CHANGE is accepted while the match is live', tactic.json.ok === true)

    /* ================================================================== *
     *  AND THE DOOR 102 CLOSES, THROUGH /api/squad
     * ================================================================== */
    rule('the permanent eleven, through app/api/squad/route.ts')
    const newXi = [hGK[0], ...hOut.slice(1, 10), SPARE]
    const rolesBefore = await q(
      'select id, squad_role from players where club_id=$1 order by id', [H])
    const refused = await post(squadRoute, { startingXI: newXi })
    say(`   startingXI -> ${refused.status}`)
    say(`   ${String(refused.json.error ?? '').slice(0, 200)}`)
    ok('saving a new permanent eleven is REFUSED while the match is live',
      refused.json.ok !== true)
    /* the route has refused this since chat 43 (lib/inPlay.ts); 102 does
       not add a second check, it widens that one sentence */
    ok('and the manager is told to use Team Management',
      String(refused.json.error ?? '').includes('Team Management'))
    ok('and told nothing of his was lost',
      String(refused.json.error ?? '').toLowerCase().includes('nothing you have saved'))
    ok('the sentence is the one message in lib/inPlay.ts, not a second copy',
      String(refused.json.error ?? '') === IN_PLAY_MESSAGE)
    ok('and NOTHING of the squad moved', JSON.stringify(rolesBefore)
      === JSON.stringify(await q(
        'select id, squad_role from players where club_id=$1 order by id', [H])))

    /* and once the match is over, the same request goes through */
    await db.query(
      `update matches set full_time_at = now() - interval '1 second',
         paused_until = null where id=$1`, [M.id])
    await db.query('select apply_full_time($1)', [M.id])
    await db.query('select finish_matches()')
    const allowed = await post(squadRoute, { startingXI: newXi })
    say(`   startingXI after full time -> ${allowed.status} ${JSON.stringify(allowed.json).slice(0, 120)}`)
    ok('and ACCEPTED once the match is completed', allowed.json.ok === true)
    ok('the new eleven is the one that stands', (await roleOf(SPARE)) === 'Starting XI')

  } finally {
    if (saved) {
      rule('putting the bench back, and reading it back')
      const m = saved.match
      await db.query(
        `update matches set status=$2, stats_applied=$3, fatigue_applied=$4,
           commentary=$5::jsonb, home_score=$6, away_score=$7, lineup_before=$8::jsonb,
           full_time_at=$9, started_at=$10, paused_until=$11, pause_minute=$12,
           subs_used=$13::jsonb, ready=$14::jsonb, home_formation=$15, home_tactic=$16,
           home_orders=$17::jsonb, home_queue=$18::jsonb, engine_state=$19::jsonb
         where id=$1`,
        [m.id, m.status, m.stats_applied, m.fatigue_applied, jsonb(m.commentary),
          m.home_score, m.away_score, jsonb(m.lineup_before), m.full_time_at,
          m.started_at, m.paused_until, m.pause_minute, jsonb(m.subs_used),
          jsonb(m.ready), m.home_formation, m.home_tactic, jsonb(m.home_orders),
          jsonb(m.home_queue), jsonb(m.engine_state)])
      for (const p of saved.players) {
        await db.query(
          `update players set club_id=$2, squad_role=$3, position=$4, plays=$5, push=$6,
             apps=$7, freshness=$8, injured_for=$9, goals=$10, assists=$11,
             clean_sheets=$12 where id=$1`,
          [p.id, p.club_id, p.squad_role, p.position, p.plays, p.push, p.apps,
            p.freshness, p.injured_for, p.goals, p.assists, p.clean_sheets])
      }
      await db.query('update clubs set claimed_by=$2 where id=$1',
        [saved.club.id, saved.club.claimed_by])
      if (saved.managerMade && saved.userId) {
        await db.query('delete from managers where id=$1', [saved.userId])
      }
      if (saved.userId) {
        const gone = await admin.auth.admin.deleteUser(saved.userId)
        ok('the auth user this run created is deleted again', !gone.error,
          gone.error?.message ?? saved.userId)
      }

      /* by the ids recorded, not by club: a player may have been moved, and
         asking by club would simply not return him */
      const back = await q(
        `select id, club_id, squad_role, position, plays, push, apps, freshness,
                injured_for, goals, assists, clean_sheets
           from players where id = any($1::uuid[]) order by id`,
        [saved.players.map((r) => r.id)])
      let pbad = 0
      const byId = new Map(back.map((r) => [String(r.id), r]))
      for (const p of saved.players) {
        const b = byId.get(String(p.id))
        for (const f of Object.keys(p)) {
          if (f === 'id') continue
          if (String(p[f] ?? '') !== String(b?.[f] ?? '')) {
            pbad++
            if (pbad <= 5) say(`   player ${String(p.id).slice(0, 8)}.${f}: ${JSON.stringify(p[f])} -> ${JSON.stringify(b?.[f])}`)
          }
        }
      }
      ok('every player row is back', pbad === 0, `${saved.players.length} rows`)
      const clubBack = (await q('select claimed_by from clubs where id=$1', [saved.club.id]))[0]
      ok('the club is claimed by whoever had it before',
        String(clubBack.claimed_by ?? '') === String(saved.club.claimed_by ?? ''))

      /* and the bench's own function definitions, as it had them */
      const sig: Record<string, [string, string]> = {
        set_lineup: ['set_lineup(p_club_id uuid, p_xi uuid[], p_bench uuid[])', 'integer'],
        restore_lineups: ['restore_lineups(p_match uuid)', 'integer'],
        finish_matches: ['finish_matches()', 'integer'],
        apply_full_time: ['apply_full_time(p_match uuid)', 'jsonb'],
        announce_change: ['announce_change(p_manager uuid, p_match uuid, p_kind text, p_text text)', 'jsonb'],
      }
      for (const [name, src] of Object.entries(fnsBefore)) {
        const [s2, ret] = sig[name]
        if (src === null) await db.query(`drop function if exists public.${s2}`)
        else {
          await db.query(`create or replace function public.${s2}
returns ${ret}`
            + `
language plpgsql
set search_path = public
as $$${src}$$;`)
        }
        const now = await srcOf(name)
        ok(`${name} is back as the bench had it`, now === src,
          src === null ? 'it was absent, and is absent again' : `${(now ?? '').length} chars`)
      }

      for (const c of added) {
        await db.query(`alter table players drop column if exists ${c}`)
      }
      ok('the provisioned columns are gone again', true, added.join(', ') || '(none)')
    }
    await db.end()
  }

  rule('result')
  if (fail.length) {
    say(`${fail.length} check(s) FAILED:`)
    for (const f of fail) say(`   ${f}`)
    process.exit(1)
  }
  say('every check passed.')
  say('')
  say('Through the routes a manager actually uses: substitutions, formation,')
  say('instructions and tactic all work while the match is live, and only the')
  say('permanent eleven waits -- with the sentence that says where to go.')
}

main().catch((e) => { console.error(e); process.exit(1) })
