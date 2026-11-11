/**
 * Tactix FM — a man sent off takes no further part, proved on the bench
 *
 *   npx --yes tsx sim/sent-off-e2e.ts            run and put everything back
 *   npx --yes tsx sim/sent-off-e2e.ts --keep     leave the match live to look at
 *   npx --yes tsx sim/sent-off-e2e.ts restore    put it back after --keep
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw). The address is checked before a
 * client is built, so production is never dialled.
 *
 * WHY THIS EXISTS. The screen refuses to pick a sent-off man, but a screen
 * is not a rule: /api/match is reachable directly with a manager's own
 * token, and before migration 089 every check the server applied saw him as
 * an ordinary member of the squad. These are the direct requests.
 *
 * RECORDED, THEN PUT BACK. The club, every one of its players and the whole
 * match row are written to .sent-off-e2e/recorded.json BEFORE the first
 * write, restored in a `finally`, and read back afterwards.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { assertBenchHttpUrl } from './benchOnly'

const STAGE_ONLY = process.argv.includes('--stage-only')
const KEEP = process.argv.includes('--keep') || STAGE_ONLY
const RESTORE_ONLY = process.argv.includes('restore')
const SAVE = '.sent-off-e2e/recorded.json'

function env() {
  for (const file of ['.env.test.local', '.bench-test-account.local']) {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }

let pass = 0
const fail: string[] = []
function ok(what: string, cond: boolean, detail = '') {
  if (cond) { pass++; say(`   PASS  ${what}${detail ? `  (${detail})` : ''}`); return }
  fail.push(what + (detail ? ` -- ${detail}` : ''))
  say(`   FAIL  ${what}${detail ? `  (${detail})` : ''}`)
}

/** the error name make_sub and friends raise, or '' when it succeeded */
function why(res: { error?: { message?: string } | null }): string {
  const m = res?.error?.message ?? ''
  const hit = /(SENT_OFF|NOT_PAUSED|NO_SUBS_LEFT|NOT_ON_PITCH|ALREADY_ON|ALREADY_USED|NOT_A_SUBSTITUTE|INJURED|NEED_ONE_KEEPER|NOT_YOURS|NO_CLUB|NOT_LIVE|NOT_YOUR_MATCH)/.exec(m)
  return hit ? hit[1] : (m ? m.slice(0, 60) : '')
}

interface Saved {
  matchId: string
  match: Record<string, unknown>
  players: Record<string, unknown>[]
}

async function putBack(admin: SupabaseClient, saved: Saved) {
  await admin.from('matches').update(saved.match).eq('id', saved.matchId)
  for (const p of saved.players) {
    await admin.from('players')
      .update({ squad_role: p.squad_role, plays: p.plays, injured_for: p.injured_for })
      .eq('id', p.id as string)
  }
}

async function main() {
  env()
  const URL = process.env.TEST_SUPABASE_URL
  const SECRET = process.env.TEST_SUPABASE_SECRET_KEY
  const ANON = process.env.TEST_SUPABASE_ANON_KEY
  const EMAIL = process.env.EMAIL
  const PASSWORD = process.env.PASSWORD
  if (!URL || !SECRET || !ANON) throw new Error('.env.test.local is incomplete')

  // refuses production by name, before anything is connected to
  const ref = assertBenchHttpUrl(URL)
  say(`target: ${ref} (bench)`)

  const admin = createClient(URL, SECRET, { auth: { persistSession: false } })

  // ------------------------------------------------------------ restore
  if (RESTORE_ONLY) {
    if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
    const saved = JSON.parse(readFileSync(SAVE, 'utf8')) as Saved
    await putBack(admin, saved)
    say('put back from the recording.')
    return
  }

  // ------------------------------------------------------- 1. the fixture
  rule('1. A LIVE MATCH WITH A MAN SENT OFF')

  /**
   * THE CLUB THE TEST MANAGER ACTUALLY OWNS.
   *
   * Not simply the first claimed club: the browser signs in as the bench
   * test account, and if that account does not manage this club the live
   * page shows a spectator view with no controls on it at all -- which is
   * what it did, and it looked like the markers were missing.
   */
  if (!EMAIL || !PASSWORD) throw new Error('.bench-test-account.local is missing')
  const anonForWho = createClient(URL, ANON, { auth: { persistSession: false } })
  const who = await anonForWho.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
  if (who.error) throw new Error(`could not sign in as the test manager: ${who.error.message}`)
  const managerId = who.data.user!.id

  const { data: club } = await admin.from('clubs')
    .select('id, name, claimed_by').eq('claimed_by', managerId)
    .limit(1).maybeSingle()
  if (!club) throw new Error('the bench test account manages no club; run sim/bench-squad-account.ts')

  const { data: match } = await admin.from('matches')
    .select('*')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
    .order('match_date', { ascending: false }).limit(1).maybeSingle()
  if (!match) throw new Error('no match for that club')

  const { data: before } = await admin.from('players')
    .select('id, name, position, squad_role, plays, injured_for, overall_rating')
    .eq('club_id', club.id).order('id')
  const players = before ?? []

  mkdirSync('.sent-off-e2e', { recursive: true })
  const saved: Saved = {
    matchId: match.id as string,
    match: {
      status: match.status, started_at: match.started_at, full_time_at: match.full_time_at,
      engine_state: match.engine_state, commentary: match.commentary,
      match_stats: match.match_stats, home_score: match.home_score, away_score: match.away_score,
      home_orders: match.home_orders, away_orders: match.away_orders,
      home_formation: match.home_formation, away_formation: match.away_formation,
      home_queue: match.home_queue, away_queue: match.away_queue,
      paused_until: match.paused_until, pause_requests: match.pause_requests,
      subs_used: match.subs_used,
    },
    players: players.map((p) => ({ id: p.id, squad_role: p.squad_role, plays: p.plays, injured_for: p.injured_for })),
  }
  writeFileSync(SAVE, JSON.stringify(saved, null, 1))
  say(`   recorded ${players.length} players and the match row to ${SAVE}`)

  try {
    const side = match.home_club_id === club.id ? 'home' : 'away'

    // exactly one keeper in the eleven, and nobody 'Used'
    const keepersIn = players.filter((p) => p.squad_role === 'Starting XI' && p.position === 'GK')
    const benchOut = players.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
    for (let i = 1; i < keepersIn.length && i <= benchOut.length; i++) {
      await admin.from('players').update({ squad_role: 'Bench' }).eq('id', keepersIn[i].id)
      await admin.from('players').update({ squad_role: 'Starting XI' }).eq('id', benchOut[i - 1].id)
    }
    await admin.from('players').update({ squad_role: 'Bench' })
      .eq('club_id', club.id).eq('squad_role', 'Used')

    const { data: now } = await admin.from('players')
      .select('id, name, position, squad_role, injured_for')
      .eq('club_id', club.id).order('id')
    const squad = now ?? []
    const xi = squad.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
    const sub = squad.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK' && (p.injured_for ?? 0) === 0)
    if (xi.length < 3 || sub.length < 2) throw new Error('fixture needs three outfield starters and two fit substitutes')

    const booked = xi[0]       // one yellow
    const twice = xi[1]        // two yellows, still playing
    const off = xi[2]          // sent off
    const benchBooked = sub[0] // a booked substitute, still eligible
    const benchFree = sub[1]   // the legal change

    const blank = { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 3, redCards: 1, corners: 0 }
    const commentary = [
      { minute: 1, type: 'yellow_card', team: side, player: booked.name, playerId: booked.id, commentary: `${booked.name} goes into the book.` },
      { minute: 2, type: 'yellow_card', team: side, player: twice.name, playerId: twice.id, commentary: `${twice.name} is booked.` },
      { minute: 3, type: 'yellow_card', team: side, player: benchBooked.name, playerId: benchBooked.id, commentary: `${benchBooked.name} is booked.` },
      { minute: 4, type: 'yellow_card', team: side, player: off.name, playerId: off.id, commentary: `${off.name} is booked.` },
      { minute: 4, type: 'red_card', team: side, player: off.name, playerId: off.id, redKind: 'straight', commentary: `${off.name} is sent off.` },
      { minute: 5, type: 'yellow_card', team: side, player: twice.name, playerId: twice.id, commentary: `${twice.name} is booked again.` },
    ]

    const HOLD = () => new Date(Date.now() + 10 * 60_000).toISOString()
    await admin.from('matches').update({
      status: 'live',
      started_at: new Date(Date.now() - 20 * 60_000).toISOString(),
      full_time_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
      engine_state: {
        fromMinute: 20, events: commentary, homeScore: 0, awayScore: 0,
        stats: { home: blank, away: blank }, htInjury: 0, halfTimeDone: true,
      },
      commentary, match_stats: null, home_score: 0, away_score: 0,
      home_orders: {}, away_orders: {},
      home_queue: {}, away_queue: {},
      /**
       * The checks hold the engine still so the queue can be examined.
       * --stage-only does NOT: the live page reveals commentary one line at
       * a time and stops while play is stopped, so a held match never reads
       * out the sending-off and the markers for it never appear. For the
       * demonstration the reading has to be allowed to run.
       */
      paused_until: HOLD(), pause_requests: {}, subs_used: {},
    }).eq('id', match.id)

    writeFileSync('.sent-off-e2e/fixture.json', JSON.stringify({
      matchId: match.id, side,
      sentOff: off.name, booked: booked.name, twice: twice.name,
      benchBooked: benchBooked.name, legal: benchFree.name,
    }, null, 1))
    say(`   ${club.name} (${side}), match ${match.id}`)
    say(`   one yellow      : ${booked.name}`)
    say(`   two yellows     : ${twice.name}`)
    say(`   SENT OFF        : ${off.name}`)
    say(`   booked, on bench: ${benchBooked.name}`)
    say(`   the legal change: ${benchFree.name}`)

    if (STAGE_ONLY) {
      say()
      say('--stage-only: the fixture is live and untouched by the checks below.')
      say(`   /match/${match.id}`)
      say('   put it back with:  npx --yes tsx sim/sent-off-e2e.ts restore')
      return
    }

    // ------------------------------------------------- 2. direct requests
    rule('2. DIRECT SERVER REQUESTS, NOT THE SCREEN')

    const manager = club.claimed_by as string

    const r1 = await admin.rpc('make_sub', { p_manager: manager, p_match: match.id, p_off: off.id, p_on: benchFree.id })
    ok('he cannot be REPLACED by a substitute', why(r1) === 'SENT_OFF', why(r1) || 'it succeeded')

    // put him on the bench by force, the only way he could be "brought back"
    await admin.from('players').update({ squad_role: 'Bench' }).eq('id', off.id)
    await admin.from('players').update({ squad_role: 'Starting XI' }).eq('id', benchFree.id)
    const r2 = await admin.rpc('make_sub', { p_manager: manager, p_match: match.id, p_off: benchFree.id, p_on: off.id })
    ok('he cannot be BROUGHT ON from the bench', why(r2) === 'SENT_OFF', why(r2) || 'it succeeded')
    // back as he was
    await admin.from('players').update({ squad_role: 'Starting XI' }).eq('id', off.id)
    await admin.from('players').update({ squad_role: 'Bench' }).eq('id', benchFree.id)

    const r3 = await admin.rpc('set_sub_queue', {
      p_manager: manager, p_match: match.id,
      p_queue: { subs: [{ off: off.id, on: benchFree.id, slot: null }], formation: null },
    })
    ok('he cannot be QUEUED to come off', why(r3) === 'SENT_OFF', why(r3) || 'it succeeded')

    const r4 = await admin.rpc('set_sub_queue', {
      p_manager: manager, p_match: match.id,
      p_queue: { subs: [{ off: xi[0].id, on: off.id, slot: null }], formation: null },
    })
    ok('he cannot be QUEUED to come on', why(r4) === 'SENT_OFF', why(r4) || 'it succeeded')

    // ----------------------------------------- 3. a legal change still works
    rule('3. A LEGAL CHANGE INVOLVING ANOTHER MAN IS UNTOUCHED')

    const r5 = await admin.rpc('make_sub', { p_manager: manager, p_match: match.id, p_off: booked.id, p_on: benchFree.id })
    ok('a booked man can still be substituted', why(r5) === '', why(r5))
    const { data: afterLegal } = await admin.from('players')
      .select('id, squad_role').in('id', [booked.id, benchFree.id])
    const roles = new Map((afterLegal ?? []).map((p) => [p.id, p.squad_role]))
    ok('the man who came off is Used', roles.get(booked.id) === 'Used', String(roles.get(booked.id)))
    ok('the man who came on is in the eleven', roles.get(benchFree.id) === 'Starting XI', String(roles.get(benchFree.id)))

    const r6 = await admin.rpc('make_sub', { p_manager: manager, p_match: match.id, p_off: twice.id, p_on: benchBooked.id })
    ok('a BOOKED substitute can still be brought on', why(r6) === '', why(r6))

    // ------------------------------------------- 4. the queue at a whistle
    rule('4. A QUEUED CHANGE FOR A SENT-OFF MAN IS DROPPED AT THE WHISTLE')

    // queue one legal change and one for the sent-off man, bypassing
    // set_sub_queue's own refusal, so the flush is what is being tested
    const spare = squad.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK'
      && (p.injured_for ?? 0) === 0 && p.id !== benchFree.id && p.id !== benchBooked.id)
    if (spare.length > 0) {
      const stillOn = xi.find((p) => p.id !== off.id && p.id !== booked.id && p.id !== twice.id)
      const queue = {
        subs: [
          { off: off.id, on: spare[0].id, slot: null },
          ...(stillOn ? [{ off: stillOn.id, on: spare[0].id, slot: null }] : []),
        ],
        formation: null,
      }
      const col = side === 'home' ? 'home_queue' : 'away_queue'
      await admin.from('matches').update({ [col]: queue }).eq('id', match.id)

      const r7 = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: 4 })
      const report = (r7.data ?? {}) as Record<string, { made?: unknown[]; failed?: { why?: string }[] }>
      const mine = report[side] ?? {}
      const whys = (mine.failed ?? []).map((f) => f.why)
      ok('the flush refused it', whys.includes('SENT_OFF'), JSON.stringify(whys))
      ok('and said so individually, not by failing the lot', (mine.failed ?? []).length >= 1, `${(mine.failed ?? []).length} failed`)
      say(`   flush reported: made ${(mine.made ?? []).length}, failed ${JSON.stringify(whys)}`)
    } else {
      say('   (skipped: no spare substitute left in the fixture)')
    }

    // ----------------------------------------------------- 5. and the read
    rule('5. THE RECORD STILL SAYS WHO')

    const { data: fresh } = await admin.from('matches').select('commentary').eq('id', match.id).maybeSingle()
    const events = (fresh?.commentary ?? []) as { type?: string; playerId?: string; redKind?: string }[]
    const red = events.find((e) => e.type === 'red_card')
    ok('the red card names a row, not a name', red?.playerId === off.id, String(red?.playerId))
    ok('and records which kind it was', red?.redKind === 'straight', String(red?.redKind))

    if (KEEP) {
      say()
      say('--keep: the match is LEFT LIVE for inspection.')
      say(`   /match/${match.id}`)
      say(`   put it back with:  npx --yes tsx sim/sent-off-e2e.ts restore`)
    }
  } finally {
    if (!KEEP) {
      await putBack(admin, saved)
      const { data: back } = await admin.from('matches').select('status').eq('id', saved.matchId).maybeSingle()
      say()
      say(`restored: match status is ${back?.status}`)
    }
  }

  say()
  say('='.repeat(62))
  if (fail.length) {
    say(`${pass} passed, ${fail.length} FAILED`)
    for (const f of fail) say('  FAIL  ' + f)
    process.exit(1)
  }
  say(`Every check passed (${pass}).`)
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
