/**
 * Tactix FM — what costs a window, and what does not
 *
 *   npx --yes tsx sim/window-rules.ts
 *
 * NOT READ-ONLY, and only ever against rollover-bench. It refuses to run
 * if the project is production.
 *
 * Ola: "Verify exactly how the existing game counts substitution windows
 * versus manual tactical pauses. Three substitutions at one natural
 * stoppage should respect the intended rules, including half-time
 * exceptions. Ensure automatic substitutions cannot bypass any applicable
 * limits. Test the existing manual pause path too."
 *
 * THE RULE, as pause_now has always written it:
 *
 *     for each side that asked:
 *       if not freeSides[side]:
 *         used[side] += 1
 *
 * A window is charged once per PAUSE, to each side that asked for it, when
 * the pause starts -- not per substitution. So three changes inside one
 * pause cost one window, and none at all cost one window just the same,
 * which is how Ola lost one. The half-time talk sets freeSides and is
 * charged nothing.
 *
 * This drives the real functions, on the bench, to show each case: the
 * manual path still costs exactly one window however many men change, the
 * half-time talk still costs none, and the automatic path costs none while
 * still being unable to exceed five.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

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
if (!URL || !SECRET) throw new Error('.env.test.local is missing the TEST_ keys')
if (URL.includes('wsqkmdopnqsipteswngx')) throw new Error('That is production. Refusing.')
const db = createClient(URL, SECRET, { auth: { persistSession: false } })

const blank = { shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0, yellowCards: 0, redCards: 0, corners: 0 }

interface P { id: string; name: string; position: string; squad_role: string }

;(async () => {
  say(`WINDOWS AND PAUSES   ${new Date().toISOString()}`)
  say(`   ${URL}`)

  // ---------------------------------------------------------------- setup
  const { data: users } = await db.auth.admin.listUsers()
  const user = users?.users?.find((u) => u.email === 'tactix-e2e@example.invalid')
  if (!user) throw new Error('Run sim/queue-e2e.ts once first: it makes the test manager.')
  await db.from('clubs').update({ claimed_by: null }).eq('claimed_by', user.id)

  /**
   * Put every borrowed man back first. Earlier runs leave players marked
   * Used, and a club searched for a bench of six is not the club it was
   * before the last test spent it.
   */
  await db.from('players').update({ squad_role: 'Bench' }).eq('squad_role', 'Used')
  /**
   * This test spends all five changes, and the bench project gives a club
   * five substitutes of whom one is a keeper. The two Reserves come up to
   * the bench so there are enough outfielders to spend -- a fixture
   * arrangement, not a rule change.
   */
  await db.from('players').update({ squad_role: 'Bench' }).eq('squad_role', 'Reserve')
  await db.from('players').update({ injured_for: 0 }).gt('injured_for', 0)

  const { data: clubs } = await db.from('clubs').select('id, name').order('id').limit(40)
  let club: { id: string; name: string } | null = null
  for (const c of (clubs ?? []) as { id: string; name: string }[]) {
    const { count } = await db.from('players').select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).eq('squad_role', 'Starting XI')
    // five OUTFIELD substitutes: the test spends all five changes, and a
    // spare keeper cannot take an outfield place without breaking the
    // one-keeper rule make_sub enforces
    const { count: b } = await db.from('players').select('id', { count: 'exact', head: true })
      .eq('club_id', c.id).eq('squad_role', 'Bench').neq('position', 'GK')
    if (count === 11 && (b ?? 0) >= 5) { club = c; break }
  }
  if (!club) throw new Error('No club with eleven and five outfield substitutes.')
  await db.from('clubs').update({ claimed_by: user.id }).eq('id', club.id)

  // one keeper on the pitch, or make_sub refuses everything
  await db.from('players').update({ squad_role: 'Bench' })
    .eq('club_id', club.id).eq('squad_role', 'Used')
  const all0 = (await db.from('players').select('id, name, position, squad_role')
    .eq('club_id', club.id)).data as P[]
  const gks = all0.filter((p) => p.squad_role === 'Starting XI' && p.position === 'GK')
  const outs = all0.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
  for (let i = 1; i < gks.length && i <= outs.length; i++) {
    await db.from('players').update({ squad_role: 'Bench' }).eq('id', gks[i].id)
    await db.from('players').update({ squad_role: 'Starting XI' }).eq('id', outs[i - 1].id)
  }

  const { data: fx } = await db.from('matches').select('id')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`).limit(1)
  const match = fx![0]
  const { data: mrow } = await db.from('matches').select('home_club_id').eq('id', match.id).maybeSingle()
  const side = mrow!.home_club_id === club.id ? 'home' : 'away'

  /** a stoppage the engine "wrote", so flush_sub_queue will accept the minute */
  const commentary = [{ minute: 10, type: 'foul', team: side, player: null, commentary: 'A foul.' }]
  await db.from('matches').update({
    status: 'live',
    started_at: new Date().toISOString(),
    full_time_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
    engine_state: {
      fromMinute: 1, events: [], homeScore: 0, awayScore: 0,
      stats: { home: blank, away: blank }, htInjury: 0, halfTimeDone: false,
    },
    commentary,
    home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
    home_queue: {}, away_queue: {},
    paused_until: null, pause_requests: {}, subs_used: {},
  }).eq('id', match.id)
  say(`   ${club.name} (${side}), match ${match.id}`)

  const row = async () => (await db.from('matches')
    .select('subs_used, pause_requests, paused_until, home_queue, away_queue')
    .eq('id', match.id).maybeSingle()).data as Record<string, unknown>
  const windows = async () => {
    const r = await row()
    const u = ((r.pause_requests ?? {}) as { used?: Record<string, number> }).used ?? {}
    return Number(u[side] ?? 0)
  }
  const made = async () => {
    const r = await row()
    return Number(((r.subs_used ?? {}) as Record<string, number>)[side] ?? 0)
  }
  const squad = async () => (await db.from('players')
    .select('id, name, position, squad_role').eq('club_id', club!.id)).data as P[]

  // ------------------------------------------------------------------ 1
  rule('1. A MANUAL PAUSE COSTS ONE WINDOW')
  const asked = await db.rpc('request_pause', { p_manager: user.id, p_match: match.id })
  ok('the manager may ask for one', !asked.error, String(asked.error?.message))
  ok('asking alone costs nothing yet', (await windows()) === 0, String(await windows()))

  const started = await db.rpc('pause_now', { p_match: match.id, p_minute: 10, p_seconds: 120 })
  ok('the pause starts', !started.error, String(started.error?.message))
  ok('and one window is charged', (await windows()) === 1, String(await windows()))

  // ------------------------------------------------------------------ 2
  rule('2. THREE SUBSTITUTIONS INSIDE IT COST NO MORE')
  const before = await squad()
  const onPitch = before.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
  const bench = before.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
  for (let i = 0; i < 3; i++) {
    const r = await db.rpc('make_sub', {
      p_manager: user.id, p_match: match.id,
      p_off: onPitch[i].id, p_on: bench[i].id,
    })
    ok(`   ${onPitch[i].name} -> ${bench[i].name}`, !r.error, String(r.error?.message))
  }
  ok('three substitutions made', (await made()) === 3, String(await made()))
  ok('still ONE window, not three', (await windows()) === 1, String(await windows()))

  // ------------------------------------------------------------------ 3
  rule('3. THE HALF-TIME TALK IS FREE')
  await db.from('matches').update({
    paused_until: null,
    pause_requests: { waiting: { [side]: true }, freeSides: { [side]: true },
      used: { [side]: 1 } },
  }).eq('id', match.id)
  const ht = await db.rpc('pause_now', { p_match: match.id, p_minute: 10, p_seconds: 120 })
  ok('the whistle break starts', !ht.error, String(ht.error?.message))
  ok('and costs nothing: still one window used', (await windows()) === 1, String(await windows()))
  say('   (pause_now skips any side listed in freeSides -- that is the exception)')

  // ------------------------------------------------------------------ 4
  rule('4. THE AUTOMATIC PATH COSTS NO WINDOW AT ALL')
  await db.from('matches').update({ paused_until: null }).eq('id', match.id)
  const now = await squad()
  const stillOn = now.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
  const stillBench = now.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
  await db.rpc('set_sub_queue', {
    p_manager: user.id, p_match: match.id,
    p_queue: { subs: [{ off: stillOn[0].id, on: stillBench[0].id, slot: null }], formation: null },
  })
  const flushed = await db.rpc('flush_sub_queue', { p_match: match.id, p_minute: 10 })
  ok('it goes in at the stoppage', !flushed.error, String(flushed.error?.message))
  ok('four substitutions made', (await made()) === 4, String(await made()))
  ok('and STILL one window, charged by the manual pause alone',
    (await windows()) === 1, String(await windows()))

  // ------------------------------------------------------------------ 5
  rule('5. IT CANNOT BYPASS THE FIVE')
  const left = await squad()
  const lOn = left.filter((p) => p.squad_role === 'Starting XI' && p.position !== 'GK')
  const lBench = left.filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
  const two = await db.rpc('set_sub_queue', {
    p_manager: user.id, p_match: match.id,
    p_queue: {
      subs: [
        { off: lOn[0].id, on: lBench[0].id, slot: null },
        { off: lOn[1].id, on: (lBench[1] ?? lBench[0]).id, slot: null },
      ],
      formation: null,
    },
  })
  ok('queueing two when only one is left is refused',
    Boolean(two.error), String(two.data ?? 'accepted'))
  say(`      "${two.error?.message ?? ''}"`)

  const one = await db.rpc('set_sub_queue', {
    p_manager: user.id, p_match: match.id,
    p_queue: { subs: [{ off: lOn[0].id, on: lBench[0].id, slot: null }], formation: null },
  })
  ok('the fifth is allowed', !one.error, String(one.error?.message))
  await db.rpc('flush_sub_queue', { p_match: match.id, p_minute: 10 })
  ok('five made', (await made()) === 5, String(await made()))

  // a sixth, forced straight past the queue's own check
  await db.from('matches').update({
    [side === 'home' ? 'home_queue' : 'away_queue']: {
      subs: [{ off: lOn[2].id, on: (lBench[1] ?? lBench[0]).id, slot: null }], formation: null,
    },
  }).eq('id', match.id)
  const sixth = await db.rpc('flush_sub_queue', { p_match: match.id, p_minute: 10 })
  const rep = (sixth.data as Record<string, { made: unknown[]; failed: { why: string }[] }>)[side]
  ok('a sixth is refused by the flush itself, not merely by the screen',
    (rep?.failed ?? []).some((f) => f.why === 'NO_SUBS_LEFT'), JSON.stringify(rep))
  ok('and five it stays', (await made()) === 5, String(await made()))

  // ------------------------------------------------------------------ 6
  rule('6. AND THE WINDOWS ARE WHERE WE LEFT THEM')
  ok('one window used, two still in hand', (await windows()) === 1, String(await windows()))
  say('   Five substitutions were made in this match. One of them cost a')
  say('   window, because the manager chose to stop play for it. The other')
  say('   four cost none: three shared that same pause, and one went in at')
  say('   a stoppage on its own.')

  // ------------------------------------------------------------------ 7
  rule('7. TIDY UP')
  await db.from('matches').update({
    status: 'scheduled', started_at: null, engine_state: null, commentary: [],
    home_queue: {}, away_queue: {}, subs_used: {}, pause_requests: {},
    paused_until: null, home_orders: {}, away_orders: {},
  }).eq('id', match.id)
  await db.from('players').update({ squad_role: 'Bench' })
    .eq('club_id', club.id).eq('squad_role', 'Used')
  await db.from('clubs').update({ claimed_by: null }).eq('id', club.id)
  say('   match reset, club released')

  say()
  say(fail === 0 ? 'Every check passed.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
