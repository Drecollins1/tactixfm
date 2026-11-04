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

/**
 * WHY THIS RUN IS REPEATABLE  (3 Nov 2026 — Ola: "Make queue-e2e.ts
 * deterministic and reliably green. Don't dismiss failures as test problems
 * without demonstrating why.")
 *
 * It used to report 3 failures most runs, 9 once and 0 never, always in the
 * sections that assert the queue is STILL WAITING. The feature was right and
 * the test was racing it. The mechanism, measured rather than guessed:
 *
 *   1. SECONDS_PER_MINUTE is 4 (lib/playMatch.ts). A match minute is four
 *      real seconds, and sections 2-5 are a dozen HTTP round-trips to a dev
 *      server -- several match minutes of football.
 *   2. Every GET /api/match advances the engine: route.ts line 126 calls
 *      advance() -> keepMoving() -> advanceLive().
 *   3. advanceLive plays up to minuteNow() and then, if it wrote anything and
 *      the side has a queue, flushes it at the last stoppage in what it just
 *      wrote (lib/liveMatch.ts, "THE WHISTLE EMPTIES THE QUEUE").
 *
 * So the single get() in section 3 legitimately played the minutes that had
 * gone by, hit a foul or a corner in them, and made the substitutions -- the
 * feature working exactly as designed, read as a failure by a line that
 * expected two changes still waiting. Section 6 then exited on its first
 * poll, because subs_used was already > 0, leaving its re-queued pair
 * untouched: that is the 3 failures, and a slower network is the 9.
 *
 * Winding the clock FORWARD does not hold it, which I also measured: with
 * started_at 30 minutes ahead, one GET still wrote 8 commentary moments.
 * minuteNow() clamps a negative age with Math.max(0, ...), so the clock reads
 * minute 0, and `state.fromMinute > target` is `0 > 0` -- false. It plays.
 *
 * What DOES hold it is the engine's own brake. keepMoving() returns false
 * while paused_until is in the future and no side has asked to resume, so
 * nothing advances and nothing flushes. Setting it directly never touches
 * pause_requests, so no window is spent and section 7 still means what it
 * says. The engine is held for every section that inspects a waiting queue,
 * released only for section 6, and held again afterwards.
 */
const HOLD = () => new Date(Date.now() + 3600_000).toISOString()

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
    // held still until section 6 -- see "WHY THIS RUN IS REPEATABLE" above
    paused_until: HOLD(), pause_requests: {}, subs_used: {},
  }).eq('id', match.id)
  say(`   ${club.name}, ${side}, match ${match.id}`)
  say('   the engine is held at kick-off so the queue can be examined')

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

  /** hold the engine still / let it play, using its own brake */
  const hold = () => admin.from('matches')
    .update({ paused_until: HOLD() }).eq('id', match.id)
  const release = () => admin.from('matches')
    .update({ paused_until: null, started_at: new Date().toISOString() }).eq('id', match.id)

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
  say('   The brake comes off, the clock is wound back a little at a time and')
  say('   the match is polled, exactly as a watching browser would. Nothing is')
  say('   told when to fire.')

  /**
   * The engine plays from here. started_at is reset to now as the brake comes
   * off, so the minutes it plays are the ones this loop asks for and not the
   * real seconds that sections 2-5 happened to take.
   *
   * Three match minutes a step, up to 25 steps: 75 minutes of football, which
   * stays inside the 90 and is far more than a foul, a corner, a card or a
   * goal needs. It breaks on the first step that makes the changes, which in
   * practice is the first or second.
   */
  await release()

  let stoppageAt: number | null = null
  let madeAt: number | null = null
  for (let step = 1; step <= 25 && madeAt === null; step++) {
    // let the clock reach three more minutes, then poll like a browser
    await admin.from('matches')
      .update({ started_at: new Date(Date.now() - step * 3 * 4_000).toISOString() })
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

  // held again, so everything below reads one settled match
  await hold()

  ok('the engine wrote a genuine stoppage', stoppageAt !== null,
    'none in 75 match minutes')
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

  /**
   * 079 CHANGED THIS DELIBERATELY (chat 95). It used to read "an injured
   * substitute is dropped, the others still go" -- true of any queue. It is
   * now true only of a queue with NO formation.
   *
   * A queue that carries a formation is one instruction: this shape, with
   * these men. Ola: "do not partially execute that dependent plan and leave
   * me playing an unintended formation." So one injured man now holds the
   * whole plan, and nothing is made.
   */
  rule('12. A DEPENDENT PLAN IS ALL OR NOTHING; AN INDEPENDENT ONE IS NOT')
  const fresh = await squad()
  const stillOn = fresh.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
  const stillBench = fresh.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
  if (stillBench.length >= 2) {
    const atMinute = stoppageAt ?? 1
    const madeBefore = Number(((await row()).subs_used as Record<string, number>)?.[side] ?? 0)
    await admin.from('players').update({ injured_for: 3 }).eq('id', stillBench[0].id)

    // (a) with a formation: one instruction, so nothing is half-done
    await post({
      action: 'queue',
      subs: [
        { off: stillOn[0].id, on: stillBench[0].id, slot: 'CM' },
        { off: stillOn[1].id, on: stillBench[1].id, slot: 'CM' },
      ],
      formation: '4-3-3',
    })
    const res = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: atMinute })
    const rep = (res.data as Record<string, { made: unknown[]; failed: { why: string }[]; held?: boolean }>)[side]
    ok('the injured man is refused', (rep?.failed ?? []).some((f) => f.why === 'INJURED'),
      JSON.stringify(rep).slice(0, 160))
    ok('the dependent plan makes NOTHING', (rep?.made ?? []).length === 0 && rep?.held === true,
      JSON.stringify(rep).slice(0, 160))
    ok('and none of it counted against the five',
      Number(((await row()).subs_used as Record<string, number>)?.[side] ?? 0) === madeBefore,
      JSON.stringify((await row()).subs_used))
    const r5 = await row()
    ok('the shape it depended on is NOT applied',
      (side === 'home' ? r5.home_formation : r5.away_formation) === '4-4-2',
      String(side === 'home' ? r5.home_formation : r5.away_formation))

    // (b) the same pair with no formation: independent, so the fit one goes
    await post({
      action: 'queue',
      subs: [
        { off: stillOn[0].id, on: stillBench[0].id, slot: 'CM' },
        { off: stillOn[1].id, on: stillBench[1].id, slot: 'CM' },
      ],
    })
    const res2 = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: atMinute })
    const rep2 = (res2.data as Record<string, { made: unknown[]; failed: { why: string }[]; held?: boolean }>)[side]
    ok('without a formation the fit one still comes on', (rep2?.made ?? []).length === 1,
      JSON.stringify(rep2?.made))
    ok('and it was not held', rep2?.held === false, String(rep2?.held))

    await admin.from('players').update({ injured_for: 0 }).eq('id', stillBench[0].id)
  } else {
    say('   not enough bench left to test this here')
  }

  rule('13. A SHAPE ON ITS OWN IS NOT QUEUED AT ALL')
  /**
   * Ola, 3 Nov: "Independent formation-only changes must still work and apply
   * from the next match minute, as previously agreed."
   *
   * They do not go near the queue. confirmProposal only queues when the
   * proposal has substitutes in it; a shape on its own goes through
   * `action: 'formation'`, which writes it to the match row at once, and the
   * engine plays the next minute in it. This is the path the Option 1 fix
   * leaves completely alone, and the reason cancelling a plan can safely be
   * a cancellation.
   */
  const alone = await post({ action: 'formation', formation: '4-3-3' })
  ok('a shape on its own is accepted', alone.ok === true, JSON.stringify(alone).slice(0, 140))
  const r6 = await row()
  ok('it is on the match row at once, for the next minute',
    (side === 'home' ? r6.home_formation : r6.away_formation) === '4-3-3',
    String(side === 'home' ? r6.home_formation : r6.away_formation))
  ok('and it put nothing in the queue',
    (((side === 'home' ? r6.home_queue : r6.away_queue) as { subs?: unknown[] })?.subs?.length ?? 0) === 0,
    JSON.stringify(side === 'home' ? r6.home_queue : r6.away_queue).slice(0, 100))

  rule('14. CANCELLING THE LAST CHANGE CANCELS THE SHAPE WITH IT')
  /**
   * Ola, 3 Nov, option 1. This is the defect found on 3 November and the fix
   * for it, both demonstrated against the real functions.
   *
   * THE DEFECT FIRST. flush_sub_queue wraps every line of its work in
   * `if jsonb_array_length(v_subs) > 0`, so a queue holding a shape and no
   * substitutes is never applied and never cleared -- and the flush still
   * answers ok. hasQueue() in lib/liveMatch.ts reads a queue as "subs
   * waiting", so the engine never even tries. The shape sits there for the
   * rest of the match while the manager plays the old one, and is told
   * nothing. That is what the old onCancelSub wrote when the last
   * substitution in a combined plan was cancelled.
   */
  const fresh2 = await squad()
  const on2 = fresh2.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
  const bench2 = fresh2.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK'
    && (p.injured_for ?? 0) === 0)
  const shapeBefore = String((side === 'home' ? r6.home_formation : r6.away_formation) ?? '')

  await post({ action: 'queue', subs: [], formation: '3-5-2' })
  const orphanFlush = await admin.rpc('flush_sub_queue',
    { p_match: match.id, p_minute: stoppageAt ?? 1 })
  const r7 = await row()
  const orphan = (side === 'home' ? r7.home_queue : r7.away_queue) as
    { subs?: unknown[]; formation?: string }
  ok('the old shape-only queue is reported ok by the flush',
    (orphanFlush.data as { ok?: boolean })?.ok === true, JSON.stringify(orphanFlush.data).slice(0, 100))
  ok('yet the shape was never applied -- the defect',
    (side === 'home' ? r7.home_formation : r7.away_formation) === shapeBefore,
    String(side === 'home' ? r7.home_formation : r7.away_formation))
  ok('and it was never cleared either -- the defect',
    orphan?.formation === '3-5-2', JSON.stringify(orphan).slice(0, 100))

  /**
   * THE FIX. The client now sends the whole queue away when the list it is
   * filtering comes back empty, so that row can no longer be written from the
   * Live Match screen. These three posts are exactly what onCancelSub sends,
   * in order: two changes queued with a shape, one cancelled (one left, shape
   * stays), then the last one cancelled (nothing left, shape goes too).
   */
  if (bench2.length >= 2 && on2.length >= 2) {
    const two = [
      { off: on2[0].id, on: bench2[0].id, slot: 'CM' },
      { off: on2[1].id, on: bench2[1].id, slot: 'CM' },
    ]
    await post({ action: 'queue', subs: two, formation: '4-4-2' })
    await post({ action: 'queue', subs: [two[0]], formation: '4-4-2' })
    const mid = (await row())
    const midQ = (side === 'home' ? mid.home_queue : mid.away_queue) as
      { subs?: unknown[]; formation?: string }
    ok('cancelling one of two leaves the other, and the shape with it',
      (midQ?.subs?.length ?? 0) === 1 && midQ?.formation === '4-4-2',
      JSON.stringify(midQ).slice(0, 120))

    // the last one cancelled: what the fixed onCancelSub sends
    await post({ action: 'queue', subs: [], formation: null })
    const endQ = ((await row())[side === 'home' ? 'home_queue' : 'away_queue']) as
      { subs?: unknown[]; formation?: string | null }
    ok('cancelling the last one leaves no shape behind',
      (endQ?.subs?.length ?? 0) === 0 && !endQ?.formation,
      JSON.stringify(endQ).slice(0, 120))
    ok('and the side is still playing the shape it was',
      String(((await row())[side === 'home' ? 'home_formation' : 'away_formation']) ?? '') === shapeBefore,
      String((await row())[side === 'home' ? 'home_formation' : 'away_formation']))
  } else {
    say('   not enough men left to test this here')
  }

  rule('15. A FINISHED MATCH DROPS ITS QUEUE SAFELY')
  await post({ action: 'queue', subs: [] })
  await admin.from('matches').update({ status: 'completed' }).eq('id', match.id)
  const done = await admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: stoppageAt ?? 1 })
  ok('it reports NOT_LIVE rather than failing',
    (done.data as { reason?: string })?.reason === 'NOT_LIVE', JSON.stringify(done.data))

  rule('16. TIDY UP')
  await admin.from('matches').update({
    status: 'scheduled', started_at: null, engine_state: null, commentary: [],
    home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
    home_queue: {}, away_queue: {}, subs_used: {}, home_score: 0, away_score: 0,
    paused_until: null, pause_requests: {}, ready: {},
  }).eq('id', match.id)
  await admin.from('players').update({ squad_role: 'Bench' })
    .eq('club_id', club.id).eq('squad_role', 'Used')
  await admin.from('clubs').update({ claimed_by: null }).eq('id', club.id)
  say('   match back to scheduled, club released')

  say()
  say(fail === 0 ? 'Every check passed, against real events.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
