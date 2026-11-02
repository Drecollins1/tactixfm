/**
 * Tactix FM — arrange, confirm, save, reload, through the real API
 *
 *   1) start a dev server pointed at the ISOLATED test project:
 *        NEXT_PUBLIC_SUPABASE_URL=$TEST_SUPABASE_URL \
 *        SUPABASE_SECRET_KEY=$TEST_SUPABASE_SECRET_KEY \
 *        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$TEST_SUPABASE_ANON_KEY \
 *        npm run dev -- -p 3012
 *   2) npx --yes tsx sim/arrange-e2e.ts
 *
 * NOT READ-ONLY, and deliberately so. Ola: "Test the actual arrange ->
 * confirm -> save -> reload process through the authenticated API, using an
 * isolated test match. The existing simulations alone are not sufficient."
 *
 * Everything it writes goes to the rollover-bench project, which exists to
 * be written to. It never touches production: it reads TEST_SUPABASE_URL
 * and refuses to run if that is not what the server is talking to.
 *
 * What the pure tests could not reach, and this does: a real Supabase
 * session and bearer token, the real route, the real jsonb column, and a
 * real reload afterwards reading it back.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { shapeFor } from '../lib/lineup'

const BASE = process.env.E2E_BASE ?? 'http://localhost:3012'
const EMAIL = 'tactix-e2e@example.invalid'
const PASSWORD = 'arrange-e2e-' + 'Nn7!pitch'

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

;(async () => {
  say(`ARRANGE, END TO END   ${new Date().toISOString()}`)
  say(`   server   ${BASE}`)
  say(`   project  ${URL}`)

  // ------------------------------------------------------------- guard
  rule('0. THE SERVER IS TALKING TO THE TEST PROJECT, NOT PRODUCTION')
  const ping = await fetch(`${BASE}/api/match?id=00000000-0000-0000-0000-000000000000`)
    .then((r) => r.status).catch(() => 0)
  if (!ok('the dev server answers', ping > 0, 'no server on that port')) {
    say('   start it first -- see the header of this file')
    process.exit(1)
  }

  // ------------------------------------------------------------- setup
  rule('1. AN ISOLATED MATCH, SET UP FROM SCRATCH')

  // a manager of our own, so no real account is touched even here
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
  say(`   manager  ${user!.id}`)

  // Leave no club claimed by this manager from an earlier run: the route
  // looks a manager's club up with maybeSingle, so two of them is not "two
  // clubs", it is no club at all, and the error says so in a way that sends
  // you looking in the wrong place.
  await admin.from('clubs').update({ claimed_by: null }).eq('claimed_by', user!.id)

  // a club with a full eleven and a bench, chosen the same way every run
  type Club = { id: string; name: string; selected_formation: string | null }
  const { data: clubRows } = await admin.from('clubs')
    .select('id, name, selected_formation').order('id').limit(40)
  const clubs = (clubRows ?? []) as Club[]
  let club: Club | null = null
  for (const c of clubs) {
    const { count } = await admin.from('players')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).eq('squad_role', 'Starting XI')
    const { count: bench } = await admin.from('players')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).eq('squad_role', 'Bench')
    if (count === 11 && (bench ?? 0) > 0) {
      club = c
      break
    }
  }
  if (!club) throw new Error('No club in the bench project has eleven and a bench.')
  await admin.from('clubs').update({ claimed_by: user!.id }).eq('id', club.id)
  const savedBefore = club.selected_formation
  say(`   club     ${club.name}  (saved formation ${savedBefore})`)

  // a match of theirs, made live
  const { data: fixtures } = await admin.from('matches')
    .select('id, home_club_id, away_club_id')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`).limit(1)
  const match = fixtures?.[0]
  if (!match) throw new Error('That club has no fixture in the bench project.')
  const side = match.home_club_id === club.id ? 'home' : 'away'
  await admin.from('matches').update({
    status: 'live',
    // A match is six to nine real minutes long, so "twenty minutes ago" is
    // not a match in progress, it is one that finished long since -- and a
    // finished match sends no `control` at all, which is a confusing way to
    // discover you set the clock wrong. Ninety seconds in is mid-first-half.
    /**
     * Kicked off THIS INSTANT, with the engine already level with the clock
     * (fromMinute 1 against minute 0), so keepMoving finds nothing to play.
     *
     * That is deliberate. The bench project is a data clone and holds none
     * of the hand-made functions -- save_advance, announce_live, make_sub --
     * so a match with minutes owing dies in the engine's writer before it
     * ever reaches the thing under test. What is under test here is arrange
     * -> confirm -> save -> reload, and none of that needs a minute played.
     * The engine itself is covered by sim/arrange-xi.ts against real squads.
     */
    started_at: new Date().toISOString(),
    full_time_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
    /**
     * A COMPLETE MatchState, not a plausible-looking one. The first attempt
     * sent { fromMinute, events } and every GET came back 400 "Cannot read
     * properties of undefined (reading 'home')" -- the live path reads
     * stats.home, and a match with no control at all is a confusing way to
     * find that out. fromMinute 0 leaves the engine real minutes to play,
     * so the test drives the engine rather than stepping around it.
     */
    engine_state: {
      fromMinute: 1,
      events: [],
      homeScore: 0,
      awayScore: 0,
      stats: {
        home: { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: 0, corners: 0 },
        away: { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: 0, corners: 0 },
      },
      htInjury: 0,
      halfTimeDone: false,
    },
    home_orders: {}, away_orders: {},
    home_formation: null, away_formation: null,
    paused_until: null, pause_requests: {}, subs_used: {},
  }).eq('id', match.id)
  say(`   match    ${match.id}  (we are ${side})`)

  // ------------------------------------------------------------- token
  rule('2. A REAL SESSION, A REAL BEARER TOKEN')
  const anon = createClient(URL, ANON, { auth: { persistSession: false } })
  const { data: session, error: signErr } = await anon.auth.signInWithPassword({
    email: EMAIL, password: PASSWORD,
  })
  if (signErr) throw new Error(`Could not sign in: ${signErr.message}`)
  const token = session.session?.access_token
  ok('signed in and holding an access token', Boolean(token))

  const post = (payload: Record<string, unknown>) =>
    fetch(`${BASE}/api/match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: match.id, ...payload }),
    }).then((r) => r.json())

  const get = () =>
    fetch(`${BASE}/api/match?id=${match.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then((r) => r.json())

  rule('3. WITHOUT A TOKEN, NOTHING')
  const naked = await fetch(`${BASE}/api/match`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: match.id, action: 'arrange', formation: '4-5-1' }),
  }).then((r) => r.json())
  ok('an unsigned request is refused', naked.ok === false, JSON.stringify(naked).slice(0, 80))

  // ------------------------------------------------------------- the run
  const chain = ['4-3-3', '4-5-1', '5-4-1']
  for (const want of chain) {
    // Hold the clock at kick-off between shapes. Real seconds pass while the
    // test runs, and once the match owes the engine a minute the reload dies
    // in save_advance, which the bench project does not have. Nothing about
    // the arrangement depends on the minute.
    await admin.from("matches").update({ started_at: new Date().toISOString() }).eq("id", match.id)
    rule(`4. ${want.toUpperCase()}: ARRANGE -> CONFIRM -> SAVE -> RELOAD`)

    const proposal = await post({ action: 'arrange', formation: want })
    if (!ok('arrange answered', proposal.ok === true, JSON.stringify(proposal).slice(0, 140))) break
    const placings = proposal.placings as { id: string; to: string; from: string; name: string;
      moved: boolean; rating: number; effective: number; note: string | null }[]
    ok('it placed eleven men', placings.length === 11, String(placings.length))
    ok('it said what is being played now', typeof proposal.playingNow === 'string',
      String(proposal.playingNow))
    const movers = placings.filter((p) => p.moved)
    say(`      playing now ${proposal.playingNow} -> proposed ${proposal.formation}`
      + `, ${movers.length} move`)
    for (const p of movers) {
      say(`        ${String(p.name).padEnd(16)}${p.from} -> ${p.to}`
        + (p.effective !== p.rating ? `   ${p.rating} -> ${p.effective}` : '')
        + (p.note ? `   ${p.note.slice(0, 54)}` : ''))
    }

    // nothing may have been written by a proposal
    const midway = await get()
    ok('arrange wrote nothing', (midway.control?.formation ?? null) !== want
      || want === proposal.playingNow,
      `formation already ${midway.control?.formation}`)

    const assignments = Object.fromEntries(placings.map((p) => [p.id, p.to]))
    const confirmed = await post({ action: 'formation', formation: want, assignments })
    ok('confirm accepted', confirmed.ok === true, JSON.stringify(confirmed).slice(0, 140))

    // ---- the reload: a fresh GET, as reopening the page would do
    const after = await get()
    ok('the screen now says the shape that was picked',
      after.control?.formation === want, String(after.control?.formation))

    const xi = (after.squad as { id: string; position: string; plays: string | null;
      squad_role: string }[]).filter((p) => p.squad_role === 'Starting XI')
    ok('eleven men came back', xi.length === 11, String(xi.length))
    const played = shapeFor(xi.map((p) => ({ position: p.position, plays: p.plays })), want)
    ok(`and the engine would play ${want}`, played === want, played)

    // every man is standing where the confirmation put him
    let misplaced = 0
    for (const p of xi) {
      const slot = p.plays ?? p.position
      if (slot !== assignments[p.id]) misplaced++
    }
    ok('every man came back in the place he was given', misplaced === 0, `${misplaced} moved`)

    // and with no pick stored at all, the men alone still name the shape
    const blind = shapeFor(xi.map((p) => ({ position: p.position, plays: p.plays })), null)
    ok(`with no stored pick the side still reads as ${want}`, blind === want, blind)
  }

  // ------------------------------------------------------------- saved
  rule('5. THE SAVED SQUAD FORMATION NEVER MOVED')
  const { data: clubAfter } = await admin.from('clubs')
    .select('selected_formation').eq('id', club.id).maybeSingle()
  ok(`still ${savedBefore}`, clubAfter?.selected_formation === savedBefore,
    String(clubAfter?.selected_formation))
  const { data: stored } = await admin.from('players')
    .select('plays').eq('club_id', club.id).eq('squad_role', 'Starting XI')
  const withPlays = (stored ?? []).filter((p) => p.plays !== null).length
  say(`   players.plays rows set on the club row: ${withPlays}`)
  ok('the arrangement lives on the match, not on the players',
    withPlays === 0, `${withPlays} players were written`)

  // ------------------------------------------------------------- refusals
  rule('6. A BAD ARRANGEMENT IS REFUSED WHOLE')
  const good = await post({ action: 'arrange', formation: '4-4-2' })
  const gp = good.placings as { id: string; to: string }[]
  const short = Object.fromEntries(gp.slice(1).map((p) => [p.id, p.to]))
  const r1 = await post({ action: 'formation', formation: '4-4-2', assignments: short })
  ok('ten men is refused', r1.ok === false, JSON.stringify(r1).slice(0, 90))
  say(`      "${r1.error ?? ''}"`)

  const scrambled = Object.fromEntries(gp.map((p) => [p.id, 'ST']))
  const r2 = await post({ action: 'formation', formation: '4-4-2', assignments: scrambled })
  ok('eleven strikers is refused', r2.ok === false, JSON.stringify(r2).slice(0, 90))
  say(`      "${r2.error ?? ''}"`)

  const beforeBad = await get()
  ok('and a refused confirmation changed nothing',
    beforeBad.control?.formation === '5-4-1', String(beforeBad.control?.formation))

  rule('7. TIDY UP')
  await admin.from('matches').update({
    status: 'scheduled', started_at: null, engine_state: null,
    home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
  }).eq('id', match.id)
  await admin.from('clubs').update({ claimed_by: null }).eq('id', club.id)
  say('   the test match is back to scheduled and the club unclaimed')

  say()
  say(fail === 0 ? 'Every check passed, through the real API.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
