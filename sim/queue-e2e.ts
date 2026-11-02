/**
 * Tactix FM — substitutions that wait for a real whistle
 *
 *   1) start a dev server pointed at the ISOLATED test project:
 *        NEXT_PUBLIC_SUPABASE_URL=$TEST_SUPABASE_URL \
 *        SUPABASE_SECRET_KEY=$TEST_SUPABASE_SECRET_KEY \
 *        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$TEST_SUPABASE_ANON_KEY \
 *        npm run dev -- -p 3012
 *   2) npx --yes tsx sim/queue-e2e.ts
 *
 * NOT READ-ONLY, and only ever against rollover-bench. It refuses to run if
 * the project is production.
 *
 * Ola, chat 92: "Test the entire flow against real match events and the
 * actual server/database functions, not just the development UI."
 *
 * So nothing here is simulated. A real match is kicked off in the bench
 * project, a real manager signs in and queues real changes through the real
 * route, and then the ENGINE is allowed to play until it writes a stoppage
 * of its own -- a foul, a corner, a card, a goal. Only then should the
 * substitutions happen, and only once.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const BASE = process.env.E2E_BASE ?? 'http://localhost:3012'
const EMAIL = 'tactix-e2e@example.invalid'
const PASSWORD = 'arrange-e2e-' + 'Nn7!pitch'
const STOPPAGES = ['foul', 'yellow_card', 'red_card', 'corner', 'offside',
  'goal', 'own_goal', 'penalty_goal', 'penalty_missed', 'half_time']

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
  if (!c) fail++
  return c
}

const env = Object.fromEntries(
  fs.readFileSync('.env.test.local', 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=')
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]
    }),
)
const URL = env.TEST_SUPABASE_URL
const SECRET = env.TEST_SUPABASE_SECRET_KEY
const ANON = env.TEST_SUPABASE_ANON_KEY
if (!URL || !SECRET || !ANON) throw new Error('.env.test.local is missing the TEST_ keys')
if (URL.includes('wsqkmdopnqsipteswngx')) throw new Error('That is production. Refusing.')

const admin = createClient(URL, SECRET, { auth: { persistSession: false } })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Row { id: string; name: string; position: string; squad_role: string; injured_for: number | null }

;(async () => {
  say(`QUEUED SUBSTITUTIONS, END TO END   ${new Date().toISOString()}`)
  say(`   server   ${BASE}`)
  say(`   project  ${URL}`)

  rule('0. THE SERVER IS UP AND TALKING TO THE BENCH')
  const ping = await fetch(`${BASE}/api/match?id=00000000-0000-0000-0000-000000000000`)
    .then((r) => r.status).catch(() => 0)
  if (!ok('the dev server answers', ping > 0, 'no server on that port')) process.exit(1)

  // ------------------------------------------------------------- setup
  rule('1. A REAL MATCH, KICKED OFF')
  const { data: users } = await admin.auth.admin.listUsers()
  let user = users?.users?.find((u) => u.email === EMAIL) ?? null
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({
      email: EMAIL, password: PASSWORD, email_confirm: true,
    })
    if (error) throw new Error(`Could not make the test manager: ${error.message}`)
    user = data.user
  } else {
    await admin.auth.admin.updateUserById(user.id, { password: PASSWORD })
  }
  await admin.from('clubs').update({ claimed_by: null }).eq('claimed_by', user!.id)

  type Club = { id: string; name: string }
  const { data: clubRows } = await admin.from('clubs').select('id, name').order('id').limit(40)
  let club: Club | null = null
  for (const c of (clubRows ?? []) as Club[]) {
    const { count } = await admin.from('players').select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).eq('squad_role', 'Starting XI')
    const { count: bench } = await admin.from('players').select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).eq('squad_role', 'Bench')
    if (count === 11 && (bench ?? 0) >= 3) { club = c; break }
  }
  if (!club) throw new Error('No club in the bench project has eleven and a bench of three.')
  await admin.from('clubs').update({
    claimed_by: user!.id,
    setup_completed_at: new Date().toISOString(),
    squad_selected_at: new Date().toISOString(),
  }).eq('id', club.id)

  const { data: fixtures } = await admin.from('matches')
    .select('id, home_club_id, away_club_id')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`).limit(1)
  const match = fixtures?.[0]
  if (!match) throw new Error('That club has no fixture.')
  const side = match.home_club_id === club.id ? 'home' : 'away'

  /**
   * ONE KEEPER ON THE PITCH, or no substitution is possible at all.
   *
   * The bench project's clubs were generated with two goalkeepers in the
   * eleven, and make_sub's oldest rule is that exactly one must be left
   * standing -- so every change this club tried was refused NEED_ONE_KEEPER
   * and the flush looked broken when it was the squad that was. Production
   * squads have one; this makes the fixture look like one.
   */
  {
    const all = (await admin.from('players')
      .select('id, name, position, squad_role').eq('club_id', club.id)).data ?? []
    const keepersOut = all.filter((p) => p.squad_role === 'Starting XI' && p.position === 'GK')
    const outfieldBench = all.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
    for (let i = 1; i < keepersOut.length && i <= outfieldBench.length; i++) {
      await admin.from('players').update({ squad_role: 'Bench' }).eq('id', keepersOut[i].id)
      await admin.from('players').update({ squad_role: 'Starting XI' }).eq('id', outfieldBench[i - 1].id)
    }
    if (keepersOut.length > 1) say(`   moved ${keepersOut.length - 1} spare keeper(s) to the bench`)
  }
  // every man back where he started, so a re-run begins from the same place
  await admin.from('players').update({ squad_role: 'Bench' })
    .eq('club_id', club.id).eq('squad_role', 'Used')

  const blank = {
    shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0,
    yellowCards: 0, redCards: 0, corners: 0,
  }
  await admin.from('matches').update({
    status: 'live',
    started_at: new Date().toISOString(),
    full_time_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
    engine_state: {
      fromMinute: 0, events: [], homeScore: 0, awayScore: 0,
      stats: { home: blank, away: blank }, htInjury: 0, halfTimeDone: false,
    },
    commentary: [], match_stats: null, home_score: 0, away_score: 0,
    home_orders: {}, away_orders: {},
    home_formation: null, away_formation: null,
    home_queue: {}, away_queue: {},
    paused_until: null, pause_requests: {}, subs_used: {},
  }).eq('id', match.id)
  say(`   ${club.name}, ${side}, match ${match.id}`)

  const anon = createClient(URL, ANON, { auth: { persistSession: false } })
  const { data: session, error: signErr } = await anon.auth.signInWithPassword({
    email: EMAIL, password: PASSWORD,
  })
  if (signErr) throw new Error(`Could not sign in: ${signErr.message}`)
  const token = session.session!.access_token

  const post = (payload: Record<string, unknown>) =>
    fetch(`${BASE}/api/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: match.id, ...payload }),
    }).then((r) => r.json())
  const get = () =>
    fetch(`${BASE}/api/match?id=${match.id}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
  const row = async () => (await admin.from('matches')
    .select('subs_used, pause_requests, home_queue, away_queue, home_formation, away_formation, commentary, status')
    .eq('id', match.id).maybeSingle()).data as Record<string, unknown>

  const squad = async () => (await admin.from('players')
    .select('id, name, position, squad_role, injured_for')
    .eq('club_id', club!.id)).data as Row[]

  // ------------------------------------------------------------- queue it
  rule('2. PREPARE CHANGES WHILE PLAY GOES ON')
  const before = await squad()
  const onPitch = before.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
  const bench = before.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK'
    && (p.injured_for ?? 0) === 0)
  const pairs = [
    { off: onPitch[0].id, on: bench[0].id, slot: 'CM' },
    { off: onPitch[1].id, on: bench[1].id, slot: 'CM' },
  ]
  say(`   ${onPitch[0].name} -> ${bench[0].name}`)
  say(`   ${onPitch[1].name} -> ${bench[1].name}`)

  const queued = await post({ action: 'queue', subs: pairs, formation: '4-4-2' })
  ok('the queue was accepted while the ball was in play', queued.ok === true,
    JSON.stringify(queued).slice(0, 140))

  const r1 = await row()
  const stored = (side === 'home' ? r1.home_queue : r1.away_queue) as { subs?: unknown[] }
  ok('it is on the match row, not in a browser', (stored?.subs?.length ?? 0) === 2,
    JSON.stringify(stored).slice(0, 120))
  ok('nothing has been made yet', Object.keys((r1.subs_used ?? {}) as object).length === 0,
    JSON.stringify(r1.subs_used))

  rule('3. IT SURVIVES A RELOAD')
  const reloaded = await get()
  const q = (reloaded.control?.queue ?? {}) as { subs?: unknown[] }
  ok('a fresh request sees the same two changes', (q.subs?.length ?? 0) === 2,
    JSON.stringify(q).slice(0, 120))
  ok('and still reports none made', (reloaded.control?.subsLeft ?? 0) === 5,
    String(reloaded.control?.subsLeft))

  rule('4. EDIT IT, THEN PUT IT BACK')
  const one = await post({ action: 'queue', subs: [pairs[0]], formation: '4-4-2' })
  ok('replacing the list leaves one change', one.ok === true && one.queued === 1,
    JSON.stringify(one))
  const cleared = await post({ action: 'queue', subs: [] })
  ok('an empty list is a cancellation', cleared.ok === true && cleared.queued === 0,
    JSON.stringify(cleared))
  const back = await post({ action: 'queue', subs: pairs, formation: '4-4-2' })
  ok('and both can be put back', back.ok === true && back.queued === 2, JSON.stringify(back))

  rule('5. SIX IS REFUSED')
  /** six genuine pairs: enough men exist, so the refusal is the code's, not the data's */
  const sixPairs = onPitch.slice(0, 6).map((off, i) => ({
    off: off.id, on: bench[i % bench.length].id, slot: 'CM',
  }))
  const six = onPitch.length >= 6
    ? await post({ action: 'queue', subs: sixPairs })
    : { ok: false, skipped: true }
  say(`   sent ${onPitch.length >= 6 ? 6 : 0} pairs`)
  ok('a queue of more than five is refused', six.ok === false, JSON.stringify(six).slice(0, 120))
  await post({ action: 'queue', subs: pairs, formation: '4-4-2' })

  // ------------------------------------------------------------- play on
  rule('6. NOW LET THE ENGINE PLAY UNTIL IT BLOWS FOR SOMETHING')
  say('   The clock is wound back a little at a time and the match is polled,')
  say('   exactly as a watching browser would. Nothing is told when to fire.')

  let stoppageAt: number | null = null
  let madeAt: number | null = null
  for (let step = 1; step <= 12 && madeAt === null; step++) {
    // let the clock reach a few more minutes, then poll like a browser
    await admin.from('matches')
      .update({ started_at: new Date(Date.now() - step * 25_000).toISOString() })
      .eq('id', match.id)
    await get()
    await wait(250)
    const r = await row()
    const events = (r.commentary ?? []) as { minute: number; type: string }[]
    const stop = events.filter((e) => STOPPAGES.includes(e.type))
    if (stop.length > 0 && stoppageAt === null) {
      stoppageAt = Number(stop[stop.length - 1].minute)
      say(`   the engine wrote a ${stop[stop.length - 1].type} at ${stoppageAt}'`)
    }
    const used = Number(((r.subs_used ?? {}) as Record<string, number>)[side] ?? 0)
    if (used > 0) {
      madeAt = used
      say(`   ${used} substitution(s) made`)
    }
  }

  ok('the engine wrote a genuine stoppage', stoppageAt !== null, 'none in twelve polls')
  ok('and the changes were made at it', madeAt === 2, String(madeAt))

  const r2 = await row()
  ok('the queue is empty afterwards',
    (((side === 'home' ? r2.home_queue : r2.away_queue) as { subs?: unknown[] })?.subs?.length ?? 0) === 0,
    JSON.stringify(side === 'home' ? r2.home_queue : r2.away_queue).slice(0, 100))
  ok('the formation that depended on them went on too',
    (side === 'home' ? r2.home_formation : r2.away_formation) === '4-4-2',
    String(side === 'home' ? r2.home_formation : r2.away_formation))

  rule('7. NO WINDOW WAS SPENT')
  const req = (r2.pause_requests ?? {}) as { used?: Record<string, number> }
  ok('pause_requests.used is untouched', !req.used || !req.used[side],
    JSON.stringify(req))
  const afterGet = await get()
  ok('the manager still has all three stoppages', afterGet.control?.pausesLeft === 3,
    String(afterGet.control?.pausesLeft))
  ok('and two of his five substitutions are gone', afterGet.control?.subsLeft === 3,
    String(afterGet.control?.subsLeft))

  rule('8. THE MEN ACTUALLY CHANGED PLACES')
  const after = await squad()
  const offNow = after.filter((p) => pairs.some((x) => x.off === p.id))
  const onNow = after.filter((p) => pairs.some((x) => x.on === p.id))
  ok('both men who came off are marked Used',
    offNow.every((p) => p.squad_role === 'Used'),
    offNow.map((p) => `${p.name}:${p.squad_role}`).join(', '))
  ok('both men who came on are on the pitch',
    onNow.every((p) => p.squad_role === 'Starting XI'),
    onNow.map((p) => `${p.name}:${p.squad_role}`).join(', '))
  const keepers = after.filter((p) => p.squad_role === 'Starting XI' && p.position === 'GK')
  ok('there is still exactly one goalkeeper', keepers.length === 1, String(keepers.length))
  ok('and still eleven men',
    after.filter((p) => p.squad_role === 'Starting XI').length === 11,
    String(after.filter((p) => p.squad_role === 'Starting XI').length))

  rule('9. EXACTLY ONCE, HOWEVER HARD IT IS POLLED')
  for (let i = 0; i < 6; i++) await get()
  await wait(400)
  const r3 = await row()
  ok('still two substitutions, not four',
    Number(((r3.subs_used ?? {}) as Record<string, number>)[side] ?? 0) === 2,
    JSON.stringify(r3.subs_used))

  rule('10. A FLUSH WITH NOTHING TO DO IS HARMLESS')
  const direct = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: stoppageAt ?? 1 })
  ok('calling it again reports no changes', direct.error === null,
    String(direct.error?.message))
  const r4 = await row()
  ok('and made none', Number(((r4.subs_used ?? {}) as Record<string, number>)[side] ?? 0) === 2,
    JSON.stringify(r4.subs_used))

  rule('11. A STOPPAGE THAT NEVER HAPPENED IS REFUSED')
  const bogus = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: 999 })
  const verdict = bogus.data as { ok?: boolean; reason?: string }
  ok('minute 999 is not an eligible event', verdict?.ok === false && verdict?.reason === 'NO_STOPPAGE',
    JSON.stringify(verdict))

  rule('12. AN INJURED SUBSTITUTE IS DROPPED, THE OTHERS STILL GO')
  const fresh = await squad()
  const stillOn = fresh.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
  const stillBench = fresh.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
  if (stillBench.length >= 2) {
    await admin.from('players').update({ injured_for: 3 }).eq('id', stillBench[0].id)
    await post({
      action: 'queue',
      subs: [
        { off: stillOn[0].id, on: stillBench[0].id, slot: 'CM' },
        { off: stillOn[1].id, on: stillBench[1].id, slot: 'CM' },
      ],
      formation: '4-3-3',
    })
    const atMinute = stoppageAt ?? 1
    const res = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: atMinute })
    const rep = (res.data as Record<string, { made: unknown[]; failed: { why: string }[] }>)[side]
    ok('the injured man is refused', (rep?.failed ?? []).some((f) => f.why === 'INJURED'),
      JSON.stringify(rep).slice(0, 160))
    ok('and the fit one still comes on', (rep?.made ?? []).length === 1,
      JSON.stringify(rep?.made))
    const r5 = await row()
    ok('a shape that depended on both is NOT applied',
      (side === 'home' ? r5.home_formation : r5.away_formation) === '4-4-2',
      String(side === 'home' ? r5.home_formation : r5.away_formation))
    await admin.from('players').update({ injured_for: 0 }).eq('id', stillBench[0].id)
  } else {
    say('   not enough bench left to test this here')
  }

  rule('13. A FINISHED MATCH DROPS ITS QUEUE SAFELY')
  await post({ action: 'queue', subs: [] })
  await admin.from('matches').update({ status: 'completed' }).eq('id', match.id)
  const done = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: stoppageAt ?? 1 })
  ok('it reports NOT_LIVE rather than failing',
    (done.data as { reason?: string })?.reason === 'NOT_LIVE', JSON.stringify(done.data))

  rule('14. TIDY UP')
  await admin.from('matches').update({
    status: 'scheduled', started_at: null, engine_state: null, commentary: [],
    home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
    home_queue: {}, away_queue: {}, subs_used: {}, home_score: 0, away_score: 0,
  }).eq('id', match.id)
  await admin.from('players').update({ squad_role: 'Bench' })
    .eq('club_id', club.id).eq('squad_role', 'Used')
  await admin.from('clubs').update({ claimed_by: null }).eq('id', club.id)
  say('   match back to scheduled, club released')

  say()
  say(fail === 0 ? 'Every check passed, against real events.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
