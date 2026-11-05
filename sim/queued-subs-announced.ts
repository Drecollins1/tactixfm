/**
 * Tactix FM — a queued substitution says so
 *
 * Da Newbreed FC v Ibadan Athletic, 4 November 2026, ended with
 * subs_used {"home": 2} and exactly ONE substitution in the commentary. The
 * second was made by flush_sub_queue, which moved the man, charged the
 * counter and said nothing at all. 081 gives it the same line the immediate
 * path writes.
 *
 * This asks four things of it, in the order they can go wrong:
 *
 *   1. every substitution the flush MAKES is announced, in the immediate
 *      path's words, at the stoppage minute
 *   2. the line is in engine_state too, so save_advance -- which rewrites
 *      commentary from the engine's own record every time it plays -- cannot
 *      take it away again
 *   3. flushing twice does not say it twice
 *   4. a dependent plan that is HELD announces nothing, because nothing
 *      happened: plpgsql variables survive the rollback that takes the rows
 *      back, so an accumulated line would otherwise be written for a
 *      substitution that was undone
 *
 * Driven straight at set_sub_queue / flush_sub_queue, bench only, with the
 * engine held out of it.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const EMAIL = 'tactix-e2e@example.invalid'
const DEF = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const MID = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const FWD = ['ST', 'CF', 'LW', 'RW']

const env = Object.fromEntries(
  fs.readFileSync('.env.test.local', 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }),
)
if (env.TEST_SUPABASE_URL!.includes('wsqkmdopnqsipteswngx')) throw new Error('That is production. Refusing.')
const admin = createClient(env.TEST_SUPABASE_URL!, env.TEST_SUPABASE_SECRET_KEY!,
  { auth: { persistSession: false } })

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
  if (!c) fail++
}

interface P { id: string; name: string; position: string; plays: string | null; squad_role: string; injured_for: number | null }
interface Line { type?: string; minute?: number; team?: string; commentary?: string }

;(async () => {
  say(`A QUEUED SUBSTITUTION SAYS SO   ${new Date().toISOString()}`)
  say(`   project  ${env.TEST_SUPABASE_URL}`)

  const { data: users } = await admin.auth.admin.listUsers()
  const user = users?.users?.find((u) => u.email === EMAIL)
  if (!user) throw new Error('run sim/queue-e2e.ts once to make the test manager')
  await admin.from('clubs').update({ claimed_by: null }).eq('claimed_by', user.id)

  const { data: clubRows } = await admin.from('clubs').select('id, name').order('id').limit(60)
  let club: { id: string; name: string } | null = null
  for (const c of (clubRows ?? []) as { id: string; name: string }[]) {
    const { data } = await admin.from('players')
      .select('id, name, position, plays, squad_role, injured_for').eq('club_id', c.id)
    const all = (data ?? []) as P[]
    if (all.filter((p) => p.position === 'GK').length >= 1
      && all.filter((p) => DEF.includes(p.position)).length >= 5
      && all.filter((p) => MID.includes(p.position)).length >= 6
      && all.filter((p) => FWD.includes(p.position)).length >= 3) { club = c; break }
  }
  if (!club) throw new Error('no bench club deep enough in every line')
  await admin.from('clubs').update({
    claimed_by: user.id,
    setup_completed_at: new Date().toISOString(),
    squad_selected_at: new Date().toISOString(),
  }).eq('id', club.id)
  say(`   club     ${club.name}`)

  const { data: fixtures } = await admin.from('matches').select('id, home_club_id, away_club_id')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`).limit(1)
  const match = fixtures![0]
  const side = match.home_club_id === club.id ? 'home' : 'away'
  const qCol = side === 'home' ? 'home_queue' : 'away_queue'

  const players = async () => ((await admin.from('players')
    .select('id, name, position, plays, squad_role, injured_for')
    .eq('club_id', club!.id)).data ?? []) as P[]

  /** both records: what the screen reads, and what the engine will rewrite it from */
  const records = async () => {
    const r = (await admin.from('matches').select('commentary, engine_state, subs_used')
      .eq('id', match.id).maybeSingle()).data as Record<string, any>
    const ev = Array.isArray(r.engine_state?.events) ? r.engine_state.events as Line[] : []
    return {
      commentary: (r.commentary ?? []) as Line[],
      events: ev,
      used: Number(r.subs_used?.[side] ?? 0),
    }
  }
  const subsIn = (ls: Line[]) => ls.filter((l) => l.type === 'substitution')

  const setUp = async () => {
    const all = await players()
    const gk = all.filter((p) => p.position === 'GK')
    const df = all.filter((p) => DEF.includes(p.position))
    const md = all.filter((p) => MID.includes(p.position))
    const fw = all.filter((p) => FWD.includes(p.position))
    const xi = [gk[0], ...df.slice(0, 4), ...md.slice(0, 4), ...fw.slice(0, 2)]
    const xiIds = new Set(xi.map((p) => p.id))
    for (const p of all) {
      await admin.from('players')
        .update({ squad_role: xiIds.has(p.id) ? 'Starting XI' : 'Bench', plays: null, injured_for: 0 })
        .eq('id', p.id)
    }
    await admin.from('matches').update({
      status: 'live',
      started_at: new Date().toISOString(),
      full_time_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
      engine_state: { fromMinute: 40, events: [], homeScore: 0, awayScore: 0, htInjury: 0, halfTimeDone: true },
      commentary: [{ minute: 10, type: 'corner', team: side, text: 'a corner' }],
      home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
      home_queue: {}, away_queue: {}, subs_used: {},
      paused_until: null, pause_started_at: null, pause_minute: null,
      pause_requests: {}, ready: {},
    }).eq('id', match.id)
    return { xi, bench: all.filter((p) => !xiIds.has(p.id)) }
  }
  const queue = (q: unknown) => admin.rpc('set_sub_queue', { p_manager: user.id, p_match: match.id, p_queue: q })
  const flush = (minute = 10) => admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: minute })

  // ------------------------------------------------------------------ 1
  rule('1. TWO SUBSTITUTIONS GO ON, AND BOTH ARE ANNOUNCED')
  {
    const { xi, bench } = await setUp()
    const offA = xi.find((p) => FWD.includes(p.position))!
    const offB = xi.filter((p) => MID.includes(p.position))[0]!
    const onA = bench.find((p) => FWD.includes(p.position))!
    const onB = bench.filter((p) => MID.includes(p.position))[0]!

    await queue({ subs: [
      { off: offA.id, on: onA.id, slot: onA.position },
      { off: offB.id, on: onB.id, slot: onB.position },
    ], formation: null, orders: null })
    await flush(10)

    const r = await records()
    const lines = subsIn(r.commentary)
    ok('both substitutions were charged', r.used === 2, String(r.used))
    ok('and both were announced', lines.length === 2, JSON.stringify(lines.map((l) => l.commentary)))
    ok('one line for each man coming on',
      lines.some((l) => (l.commentary ?? '').includes(`${onA.name} on for ${offA.name}`))
      && lines.some((l) => (l.commentary ?? '').includes(`${onB.name} on for ${offB.name}`)),
      JSON.stringify(lines.map((l) => l.commentary)))
    ok('in the immediate path\'s words: "<club> — <on> on for <off>"',
      lines.every((l) => (l.commentary ?? '').startsWith(`${club!.name} — `)),
      JSON.stringify(lines.map((l) => l.commentary)))
    ok('at the stoppage minute', lines.every((l) => Number(l.minute) === 10),
      JSON.stringify(lines.map((l) => l.minute)))
    ok('on the right side', lines.every((l) => l.team === side), JSON.stringify(lines.map((l) => l.team)))

    // ---------------------------------------------------------------- 2
    rule('2. AND THEY SURVIVE THE NEXT MINUTE THE ENGINE PLAYS')
    const inEvents = subsIn(r.events)
    ok('both lines are in engine_state.events too', inEvents.length === 2,
      JSON.stringify(inEvents.map((l) => l.commentary)))
    ok('identical in both records',
      JSON.stringify(lines.map((l) => l.commentary).sort())
      === JSON.stringify(inEvents.map((l) => l.commentary).sort()),
      JSON.stringify({ commentary: lines.map((l) => l.commentary), events: inEvents.map((l) => l.commentary) }))

    // ---------------------------------------------------------------- 3
    rule('3. FLUSHING AGAIN DOES NOT SAY IT TWICE')
    await flush(10)
    const again = await records()
    ok('still two lines in commentary', subsIn(again.commentary).length === 2,
      String(subsIn(again.commentary).length))
    ok('still two in engine_state', subsIn(again.events).length === 2,
      String(subsIn(again.events).length))
    ok('and no further substitution was charged', again.used === 2, String(again.used))
  }

  // ------------------------------------------------------------------ 4
  rule('4. A DEPENDENT PLAN THAT IS HELD ANNOUNCES NOTHING')
  {
    const { xi, bench } = await setUp()
    const offA = xi.find((p) => FWD.includes(p.position))!
    const onA = bench.find((p) => FWD.includes(p.position))!
    const offB = xi.filter((p) => MID.includes(p.position))[0]!
    const onB = bench.filter((p) => MID.includes(p.position))[0]!
    /* the second man is injured, so a plan the shape depends on cannot be
       made whole -- and 079's rule is that none of it is made at all */
    await admin.from('players').update({ injured_for: 3 }).eq('id', onB.id)

    await queue({ subs: [
      { off: offA.id, on: onA.id, slot: onA.position },
      { off: offB.id, on: onB.id, slot: onB.position },
    ], formation: '4-4-2', orders: null })
    await flush(10)

    const r = await records()
    ok('nothing was charged', r.used === 0, String(r.used))
    ok('and the man who COULD have gone on is not announced',
      subsIn(r.commentary).length === 0, JSON.stringify(subsIn(r.commentary).map((l) => l.commentary)))
    ok('nor in engine_state', subsIn(r.events).length === 0,
      JSON.stringify(subsIn(r.events).map((l) => l.commentary)))
    ok('the manager is still told why', r.commentary.some((l) => l.type === 'tactic'
      && (l.commentary ?? '').includes('not made')),
      JSON.stringify(r.commentary.filter((l) => l.type === 'tactic').map((l) => l.commentary)))
    await admin.from('players').update({ injured_for: 0 }).eq('id', onB.id)
  }

  // ------------------------------------------------------------------ 5
  rule('5. AN INDEPENDENT PLAN STILL MAKES WHAT IT CAN, AND SAYS WHICH')
  {
    const { xi, bench } = await setUp()
    const offA = xi.find((p) => FWD.includes(p.position))!
    const onA = bench.find((p) => FWD.includes(p.position))!
    const offB = xi.filter((p) => MID.includes(p.position))[0]!
    const onB = bench.filter((p) => MID.includes(p.position))[0]!
    await admin.from('players').update({ injured_for: 3 }).eq('id', onB.id)

    await queue({ subs: [
      { off: offA.id, on: onA.id, slot: onA.position },
      { off: offB.id, on: onB.id, slot: onB.position },
    ], formation: null, orders: null })
    await flush(10)

    const r = await records()
    const lines = subsIn(r.commentary)
    ok('the one that could be made was made', r.used === 1, String(r.used))
    ok('and exactly that one is announced', lines.length === 1,
      JSON.stringify(lines.map((l) => l.commentary)))
    ok('it names the right pair',
      (lines[0]?.commentary ?? '').includes(`${onA.name} on for ${offA.name}`),
      String(lines[0]?.commentary))
    ok('the injured man is not announced',
      !lines.some((l) => (l.commentary ?? '').includes(onB.name)),
      JSON.stringify(lines.map((l) => l.commentary)))
    await admin.from('players').update({ injured_for: 0 }).eq('id', onB.id)
  }

  // ------------------------------------------------------------------ 6
  rule('6. AND THE LINE SURVIVES THE NEXT THING THE ENGINE WRITES')
  {
    /*
      save_advance is the thing that could take the line away, and it does it
      bluntly:

          commentary = p_commentary

      a wholesale overwrite, with whatever the caller hands it -- which is the
      engine's own event list, not the match's commentary column. That is why
      079 and 081 write into BOTH records, and it is the only reason a line
      written at a stoppage is still there a minute later.

      So this calls save_advance exactly as advanceLive does, handing it the
      match's engine_state.events as the new commentary. Playing the real
      engine was tried first and is not the right tool here: simulateMatch
      wants a full kickoff state and threw on the synthetic one this file
      builds, which tests the fixture rather than the fix. This calls the one
      function that does the damage, with the one argument that matters.
    */
    const { xi, bench } = await setUp()
    const off = xi.find((p) => FWD.includes(p.position))!
    const on = bench.find((p) => FWD.includes(p.position))!
    await queue({ subs: [{ off: off.id, on: on.id, slot: on.position }], formation: null, orders: null })
    await flush(10)

    const before = await records()
    const said = subsIn(before.commentary)
    ok('the substitution is announced to begin with', said.length === 1,
      JSON.stringify(said.map((l) => l.commentary)))
    ok('and it is in the engine record too', subsIn(before.events).length === 1,
      JSON.stringify(subsIn(before.events).map((l) => l.commentary)))
    const text = String(said[0]?.commentary ?? '')

    const row = (await admin.from('matches')
      .select('engine_state, match_stats, home_score, away_score')
      .eq('id', match.id).maybeSingle()).data as Record<string, any>
    const st = row.engine_state ?? {}
    const { data: wrote, error: saveErr } = await admin.rpc('save_advance', {
      p_match: match.id,
      p_from: Number(st.fromMinute ?? 40),
      p_count: Array.isArray(st.events) ? st.events.length : 0,
      p_home: Number(row.home_score ?? 0),
      p_away: Number(row.away_score ?? 0),
      /* exactly what advanceLive passes: the engine's events, not the column */
      p_commentary: st.events ?? [],
      p_stats: row.match_stats ?? {},
      p_state: st,
      p_full_time_at: null,
      p_pause_minute: null,
      p_pause_seconds: null,
    })
    ok('save_advance accepted the write', !saveErr && wrote === true,
      JSON.stringify({ wrote, err: saveErr?.message }))

    const after = await records()
    const still = subsIn(after.commentary)
    ok('the line is still in the commentary afterwards', still.length === 1,
      JSON.stringify(still.map((l) => l.commentary)))
    ok('exactly once, and still the same words',
      still.length === 1 && String(still[0].commentary) === text,
      JSON.stringify({ was: text, now: still.map((l) => l.commentary) }))
    ok('and it kept its minute', still.every((l) => Number(l.minute) === 10),
      JSON.stringify(still.map((l) => l.minute)))
    ok('the substitution still stands on the counter', after.used === 1, String(after.used))
  }

  // ------------------------------------------------------------------- out
  await admin.from('matches').update({
    status: 'scheduled', started_at: null, full_time_at: null, engine_state: {}, commentary: [],
    home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
    home_queue: {}, away_queue: {}, subs_used: {}, home_score: 0, away_score: 0,
    paused_until: null, pause_started_at: null, pause_minute: null, pause_requests: {}, ready: {},
  }).eq('id', match.id)
  for (const p of await players()) await admin.from('players').update({ plays: null, injured_for: 0 }).eq('id', p.id)
  await admin.from('players').update({ squad_role: 'Bench' }).eq('club_id', club.id).eq('squad_role', 'Used')
  await admin.from('clubs').update({ claimed_by: null }).eq('id', club.id)
  say('   match back to scheduled, club released')

  say()
  say(fail === 0 ? 'Every substitution that goes on says so, once.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
