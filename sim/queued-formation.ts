/**
 * Tactix FM — a queued shape goes on whole, or not at all
 *
 * The check for migration 079. Ola, chat 94, after Maiduguri FC away:
 * "the actual engine formation matches what I confirmed."
 *
 *   npx --yes tsx sim/queued-formation.ts
 *
 * NOT READ-ONLY, and only ever against rollover-bench. It refuses to run if
 * the project is production.
 *
 * Driven straight at set_sub_queue / flush_sub_queue with the engine held out
 * of it, so every run gives the same answer. The assertion that matters is
 * not "the label says 5-3-2" -- 078 already got that right and it was the
 * whole problem. It is shapeFor() over the eleven that is actually standing
 * there afterwards, which is what the Live Match screen shows the manager and
 * what teamFor gives the engine.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { shapeFor } from '../lib/lineup'
import { arrange } from '../lib/arrangeXi'

const EMAIL = 'tactix-e2e@example.invalid'
const SHAPES = ['4-4-2', '4-3-3', '3-5-2', '5-3-2', '4-2-3-1', '4-5-1', '5-4-1']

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

interface P { id: string; name: string; position: string; plays: string | null; squad_role: string; injured_for: number | null; overall_rating: number }
const DEF = ['CB', 'LB', 'RB', 'LWB', 'RWB']
const MID = ['CDM', 'CM', 'CAM', 'LM', 'RM']
const FWD = ['ST', 'CF', 'LW', 'RW']

;(async () => {
  say(`A QUEUED SHAPE THAT ACTUALLY GOES ON   ${new Date().toISOString()}`)
  say(`   project  ${env.TEST_SUPABASE_URL}`)

  const { data: users } = await admin.auth.admin.listUsers()
  const user = users?.users?.find((u) => u.email === EMAIL)
  if (!user) throw new Error('run sim/queue-e2e.ts once to make the test manager')
  await admin.from('clubs').update({ claimed_by: null }).eq('claimed_by', user.id)

  // a club with enough of every line to stand in all seven shapes
  const { data: clubRows } = await admin.from('clubs').select('id, name').order('id').limit(60)
  let club: { id: string; name: string } | null = null
  let squad: P[] = []
  for (const c of (clubRows ?? []) as { id: string; name: string }[]) {
    const { data } = await admin.from('players')
      .select('id, name, position, plays, squad_role, injured_for, overall_rating').eq('club_id', c.id)
    const all = (data ?? []) as P[]
    const gk = all.filter((p) => p.position === 'GK')
    const df = all.filter((p) => DEF.includes(p.position))
    const md = all.filter((p) => MID.includes(p.position))
    const fw = all.filter((p) => FWD.includes(p.position))
    /*
      Five defenders is the whole point, not a shortage. A 5-4-1 uses all of
      them, so when one leaves there is no sixth to send on and a midfielder
      has to drop in -- which is exactly the move Maiduguri needed and did not
      get.
    */
    if (gk.length >= 1 && df.length >= 5 && md.length >= 6 && fw.length >= 3) {
      club = c; squad = all; break
    }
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
  const fCol = side === 'home' ? 'home_formation' : 'away_formation'
  const oCol = side === 'home' ? 'home_orders' : 'away_orders'
  const qCol = side === 'home' ? 'home_queue' : 'away_queue'

  const players = async () => ((await admin.from('players')
    .select('id, name, position, plays, squad_role, injured_for, overall_rating')
    .eq('club_id', club!.id)).data ?? []) as P[]
  const row = async () => (await admin.from('matches')
    .select('home_formation, away_formation, home_orders, away_orders, home_queue, away_queue, subs_used')
    .eq('id', match.id).maybeSingle()).data as Record<string, any>

  /** the shape the screen would show: orders beat plays beat position */
  const counted = async () => {
    const r = await row()
    const orders = (r[oCol] ?? {}) as Record<string, { plays?: string }>
    const xi = (await players()).filter((p) => p.squad_role === 'Starting XI')
    return {
      shape: shapeFor(xi.map((p) => ({ position: p.position, plays: orders[p.id]?.plays ?? p.plays })), r[fCol]),
      label: r[fCol] as string | null,
      n: xi.length,
    }
  }

  /** stand the side in a chosen line-up, and park the match at a stoppage */
  const setUp = async (lines: { def: number; mid: number; fwd: number }) => {
    const all = await players()
    const gk = all.filter((p) => p.position === 'GK')
    const df = all.filter((p) => DEF.includes(p.position))
    const md = all.filter((p) => MID.includes(p.position))
    const fw = all.filter((p) => FWD.includes(p.position))
    const xi = [gk[0], ...df.slice(0, lines.def), ...md.slice(0, lines.mid), ...fw.slice(0, lines.fwd)]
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
    return xi
  }

  const queue = (q: unknown) => admin.rpc('set_sub_queue', {
    p_manager: user.id, p_match: match.id, p_queue: q,
  })
  const flush = (minute = 10) => admin.rpc('flush_sub_queue', { p_match: match.id, p_minute: minute })

  /** the arrangement the screen would confirm, for an eleven and a shape */
  const planFor = (xi: P[], shape: string) => {
    const men = xi.map((p) => ({ id: p.id, name: p.name, position: p.position, plays: p.plays ?? null }))
    return Object.fromEntries(arrange(men, shape).placings.map((pl) => [pl.id, pl.to]))
  }

  // ------------------------------------------------------------------ 1
  rule('1. THE MAIDUGURI SCENARIO: 5-4-1 -> 5-3-2, A DEFENDER OUT, A STRIKER IN')
  {
    const xi = await setUp({ def: 5, mid: 4, fwd: 1 })
    const before = await counted()
    ok('the side starts in a 5-4-1', before.shape === '5-4-1', before.shape)

    const bench = (await players()).filter((p) => p.squad_role === 'Bench')
    const off = xi.find((p) => DEF.includes(p.position))!          // a defender leaves
    const on = bench.find((p) => FWD.includes(p.position))!        // a striker enters
    const after = [...xi.filter((p) => p.id !== off.id), on]
    const orders = planFor(after, '5-3-2')
    const movedIntoDefence = after.filter((p) =>
      !DEF.includes(p.position) && DEF.includes(orders[p.id])).length
    ok('the plan moves someone into defence', movedIntoDefence >= 1, String(movedIntoDefence))
    say(`   ${off.position} ${off.name} off, ${on.position} ${on.name} on at ${orders[on.id]}`)

    const q = await queue({ subs: [{ off: off.id, on: on.id, slot: orders[on.id] }], formation: '5-3-2', orders })
    ok('the plan is accepted', !q.error, String(q.error?.message))

    const f = await flush()
    const rep = (f.data as Record<string, any>)[side]
    ok('the substitution is made at the stoppage', (rep?.made ?? []).length === 1, JSON.stringify(rep))
    const got = await counted()
    ok('the label reads 5-3-2', got.label === '5-3-2', String(got.label))
    ok('AND THE ELEVEN ACTUALLY COUNTS 5-3-2', got.shape === '5-3-2', got.shape)
    ok('still eleven men', got.n === 11, String(got.n))
    ok('the queue is cleared', Object.keys(((await row())[qCol] ?? {}).subs ?? []).length === 0,
      JSON.stringify((await row())[qCol]).slice(0, 80))
  }

  // ------------------------------------------------------------------ 2
  rule('2. ALL SEVEN SHAPES ARRIVE AS THEMSELVES')
  for (const shape of SHAPES) {
    const xi = await setUp({ def: 4, mid: 4, fwd: 2 })
    const bench = (await players()).filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
    const off = xi.find((p) => p.position !== 'GK')!
    const on = bench[0]
    const after = [...xi.filter((p) => p.id !== off.id), on]
    const orders = planFor(after, shape)
    await queue({ subs: [{ off: off.id, on: on.id, slot: orders[on.id] }], formation: shape, orders })
    await flush()
    const got = await counted()
    ok(`${shape}: counted shape matches the label`, got.shape === shape && got.label === shape,
      `label ${got.label}, counted ${got.shape}`)
  }

  // ------------------------------------------------------------------ 3
  rule('3. MANUAL CHOICES ARE NOT OVERRIDDEN')
  {
    const xi = await setUp({ def: 4, mid: 4, fwd: 2 })
    const bench = (await players()).filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
    const off = xi.find((p) => MID.includes(p.position))!
    const on = bench.find((p) => MID.includes(p.position)) ?? bench[0]
    const after = [...xi.filter((p) => p.id !== off.id), on]
    const orders = planFor(after, '4-4-2')
    // the manager swaps two men's slots himself, as the two-tap adjust does
    const outfield = after.filter((p) => p.position !== 'GK')
    const a = outfield[0].id, b = outfield[1].id
    const swapped = { ...orders, [a]: orders[b], [b]: orders[a] }
    await queue({ subs: [{ off: off.id, on: on.id, slot: swapped[on.id] }], formation: '4-4-2', orders: swapped })
    await flush()
    const r = await row()
    const applied = (r[oCol] ?? {}) as Record<string, { plays?: string }>
    const all = await players()
    const liveSlot = (id: string) => applied[id]?.plays ?? all.find((p) => p.id === id)?.plays ?? all.find((p) => p.id === id)?.position
    ok('the manager\'s own swap is what was applied',
      liveSlot(a) === swapped[a] && liveSlot(b) === swapped[b],
      `${liveSlot(a)} vs ${swapped[a]}, ${liveSlot(b)} vs ${swapped[b]}`)
  }

  // ------------------------------------------------------------------ 4
  rule('4. MAIDUGURI AGAIN, WITH AN INJURED SUBSTITUTE AND A MANUAL SWAP')
  {
    /*
      The plan of chat 95: a 5-3-2 that needs TWO men off the bench, with the
      manager's own positional swap in it, and one of the two pulls up before
      the whistle. Nothing may be half-done.
    */
    const xi = await setUp({ def: 5, mid: 4, fwd: 1 })
    const bench = (await players()).filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
    const off1 = xi.find((p) => DEF.includes(p.position))!
    const off2 = xi.filter((p) => MID.includes(p.position))[0]
    const on1 = bench.find((p) => FWD.includes(p.position))!
    const on2 = bench.find((p) => p.id !== on1.id)!
    const after = [...xi.filter((p) => p.id !== off1.id && p.id !== off2.id), on1, on2]
    const plan = planFor(after, '5-3-2')
    // the manager adjusts two men himself, as the two-tap swap does
    const outfield = after.filter((p) => p.position !== 'GK')
    const a = outfield[0].id, b = outfield[1].id
    const orders = { ...plan, [a]: plan[b], [b]: plan[a] }

    const beforeShape = (await counted()).shape
    const usedBefore = Number(((await row()).subs_used ?? {})[side] ?? 0)
    await admin.from('players').update({ injured_for: 3 }).eq('id', on2.id)  // pulls up before the whistle
    await queue({
      subs: [{ off: off1.id, on: on1.id, slot: orders[on1.id] }, { off: off2.id, on: on2.id, slot: orders[on2.id] }],
      formation: '5-3-2', orders,
    })
    const f = await flush()
    const rep = (f.data as Record<string, any>)[side]

    ok('the injured man is refused', (rep?.failed ?? []).some((x: any) => x.why === 'INJURED'),
      JSON.stringify(rep?.failed).slice(0, 150))
    ok('NOTHING is made -- not even the change that could have been',
      (rep?.made ?? []).length === 0 && rep?.held === true, JSON.stringify(rep).slice(0, 150))
    ok('no substitution was counted against the five',
      Number(((await row()).subs_used ?? {})[side] ?? 0) === usedBefore,
      JSON.stringify((await row()).subs_used))
    const got = await counted()
    ok('the shape is NOT applied', got.label !== '5-3-2', String(got.label))
    ok('and the side is still in the shape it was', got.shape === beforeShape, `${beforeShape} -> ${got.shape}`)
    ok('nobody was moved for it', (rep?.moved ?? 0) === 0, String(rep?.moved))
    ok('both men are still where they started',
      (await players()).filter((p) => [off1.id, off2.id].includes(p.id))
        .every((p) => p.squad_role === 'Starting XI')
      && (await players()).filter((p) => [on1.id, on2.id].includes(p.id))
        .every((p) => p.squad_role === 'Bench'), 'roles moved')

    // and he is told, in words, what happened and what he is playing
    const feed = ((await admin.from('matches').select('commentary, engine_state')
      .eq('id', match.id).maybeSingle()).data) as Record<string, any>
    const told = (feed.commentary as any[]).filter((e) => e.type === 'tactic').at(-1)
    ok('a notification was written', Boolean(told), JSON.stringify(told))
    ok('it names the shape that was not made', String(told?.commentary ?? '').includes('5-3-2'),
      String(told?.commentary))
    ok('it says why', String(told?.commentary ?? '').includes('injured'), String(told?.commentary))
    ok('it says nothing is half-done', String(told?.commentary ?? '').includes('No substitutions were made'),
      String(told?.commentary))
    ok('it survives the next minute (it is in the engine record too)',
      ((feed.engine_state?.events ?? []) as any[]).some((e) => e.commentary === told?.commentary),
      String((feed.engine_state?.events ?? []).length))
    say(`   "${String(told?.commentary ?? '').slice(0, 150)}"`)
    await admin.from('players').update({ injured_for: 0 }).eq('id', on2.id)
  }

  rule('5. INDEPENDENT CHANGES STILL STAND ON THEIR OWN')
  {
    /*
      No formation queued, so these are not one instruction. Ola: "Independent
      substitutions may proceed only if they remain valid without the failed
      changes." Each is judged against the state as it actually is.
    */
    const xi = await setUp({ def: 4, mid: 4, fwd: 2 })
    const bench = (await players()).filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
    const off1 = xi.filter((p) => MID.includes(p.position))[0]
    const off2 = xi.filter((p) => MID.includes(p.position))[1]
    const on1 = bench[0], on2 = bench[1]
    await admin.from('players').update({ injured_for: 3 }).eq('id', on2.id)
    await queue({ subs: [{ off: off1.id, on: on1.id, slot: null }, { off: off2.id, on: on2.id, slot: null }] })
    const f = await flush()
    const rep = (f.data as Record<string, any>)[side]
    ok('the injured one is dropped', (rep?.failed ?? []).some((x: any) => x.why === 'INJURED'),
      JSON.stringify(rep?.failed).slice(0, 120))
    ok('the valid one still goes on', (rep?.made ?? []).length === 1, JSON.stringify(rep?.made))
    ok('it was not held', rep?.held === false, String(rep?.held))
    ok('and he is told what was dropped',
      String(((await admin.from('matches').select('commentary').eq('id', match.id).maybeSingle())
        .data!.commentary as any[]).filter((e) => e.type === 'tactic').at(-1)?.commentary ?? '')
        .includes('injured'), 'no notification')
    await admin.from('players').update({ injured_for: 0 }).eq('id', on2.id)
  }

  // ------------------------------------------------------------------ 5
  rule('6. CANCELLATION, RECONNECTION, AND EXACTLY ONCE')
  {
    const xi = await setUp({ def: 4, mid: 4, fwd: 2 })
    const bench = (await players()).filter((p) => p.squad_role === 'Bench' && p.position !== 'GK')
    const off = xi.find((p) => p.position !== 'GK')!
    const on = bench[0]
    const after = [...xi.filter((p) => p.id !== off.id), on]
    const orders = planFor(after, '3-5-2')
    await queue({ subs: [{ off: off.id, on: on.id, slot: orders[on.id] }], formation: '3-5-2', orders })

    // a second reader -- a refresh, another phone, a reconnection
    const seen = (await row())[qCol] as { subs?: unknown[]; orders?: Record<string, string> }
    ok('a second reader sees the plan AND the arrangement',
      (seen?.subs?.length ?? 0) === 1 && Object.keys(seen?.orders ?? {}).length === 11,
      JSON.stringify({ subs: seen?.subs?.length, orders: Object.keys(seen?.orders ?? {}).length }))

    // cancelled before the whistle
    await queue({ subs: [], formation: null, orders: null })
    await flush()
    const afterCancel = await counted()
    ok('a cancelled plan changes nothing', afterCancel.label === null && (await row()).subs_used?.[side] === undefined,
      `${afterCancel.label} / ${JSON.stringify((await row()).subs_used)}`)

    // put it back and flush it four times at once
    await queue({ subs: [{ off: off.id, on: on.id, slot: orders[on.id] }], formation: '3-5-2', orders })
    await Promise.all([flush(), flush(), flush(), flush()])
    const made = Number(((await row()).subs_used ?? {})[side] ?? 0)
    ok('four flushes at once make one substitution', made === 1, String(made))
    const got = await counted()
    ok('and the shape is applied exactly once, correctly', got.shape === '3-5-2' && got.label === '3-5-2',
      `label ${got.label}, counted ${got.shape}`)
  }

  rule('7. TIDY UP')
  await admin.from('matches').update({
    status: 'scheduled', started_at: null, engine_state: null, commentary: [],
    home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
    home_queue: {}, away_queue: {}, subs_used: {}, home_score: 0, away_score: 0,
    paused_until: null, pause_started_at: null, pause_minute: null, pause_requests: {}, ready: {},
  }).eq('id', match.id)
  const all = await players()
  for (const p of all) await admin.from('players').update({ plays: null, injured_for: 0 }).eq('id', p.id)
  await admin.from('players').update({ squad_role: 'Bench' }).eq('club_id', club.id).eq('squad_role', 'Used')
  await admin.from('clubs').update({ claimed_by: null }).eq('id', club.id)
  say('   match back to scheduled, club released')

  say()
  say(fail === 0 ? 'The shape that is confirmed is the shape that goes on.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
})().catch((e) => { console.error(e); process.exit(1) })
