/**
 * Tactix FM — the five things Ola asked to see after 076 went live.
 *
 *   npx --yes tsx sim/after-076.ts
 *
 * READ ONLY against production. Every statement here is a select or an
 * rpc on a function that returns a value; nothing writes.
 *
 * sim/transfer-window.ts already proves the RULE, minute by minute,
 * against the isolated test project. This asks the live database the
 * same questions, because a rule that passes on rollover-bench and a
 * rule that is running on www.tactixfm.com are two different claims --
 * which is the whole lesson of 035.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function check(ok: boolean, what: string, detail = '') {
  if (!ok) fail++
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
}

/** WAT is UTC+1 all year, no daylight saving. */
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const watOf = (iso: string) => new Date(new Date(iso).getTime() + 3_600_000)
const watLabel = (iso: string | null) => {
  if (!iso) return '(null)'
  const l = watOf(iso)
  return `${DAYS[l.getUTCDay()]} ${l.toISOString().slice(0, 10)} ` +
         `${String(l.getUTCHours()).padStart(2, '0')}:${String(l.getUTCMinutes()).padStart(2, '0')} WAT`
}
/** A WAT wall-clock moment as a real instant. */
const wat = (s: string) => `${s}+01:00`

;(async () => {
  const rpc = async (fn: string, args?: Record<string, unknown>) => {
    const { data, error } = await db.rpc(fn, args)
    if (error) throw new Error(`${fn}: ${error.message}`)
    return data
  }

  // ------------------------------------------------------------------
  rule('2. THE NEXT WINDOW IS THURSDAY 18:00-22:00 WAT')

  const opens = (await rpc('transfer_window_opens_at')) as string | null
  const closes = (await rpc('transfer_window_closes_at')) as string | null
  const openNow = (await rpc('transfer_window_open')) as boolean

  say(`  the database says: open=${openNow}`)
  say(`    opens  ${watLabel(opens)}`)
  say(`    closes ${watLabel(closes)}`)

  const o = opens ? watOf(opens) : null
  const c = closes ? watOf(closes) : null
  check(o !== null && o.getUTCDay() === 4 && o.getUTCHours() === 18 && o.getUTCMinutes() === 0,
        'the next opening is a THURSDAY at 18:00 WAT', watLabel(opens))
  check(c !== null && c.getUTCDay() === 4 && c.getUTCHours() === 22 && c.getUTCMinutes() === 0,
        'and it shuts the same Thursday at 22:00 WAT', watLabel(closes))
  check(o !== null && c !== null && c.getTime() - o.getTime() === 4 * 3_600_000,
        'four hours long, which is what it has always been')

  // The badge on the market page renders exactly these two instants, so
  // what the database answers here is what a manager reads.
  check(o !== null && o.getTime() > Date.now(),
        'and it is in the future, so the badge counts forward not back')

  // ------------------------------------------------------------------
  rule('3. TUESDAY IS SHUT -- EVERY MINUTE OF IT')

  // The next Tuesday, asked at both edges and across the day. Tuesday is
  // the only day 076 changes, so it is the only day worth exhausting.
  const nextTue = (() => {
    const l = watOf(new Date().toISOString())
    const add = ((2 - l.getUTCDay() + 7) % 7) || 7
    const d = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + add))
    return d.toISOString().slice(0, 10)
  })()

  const tueProbes = ['00:00', '00:01', '06:00', '09:15', '12:00',
                     '18:00', '21:59', '23:58', '23:59']
  const tueOpen: string[] = []
  for (const t of tueProbes) {
    const isOpen = (await rpc('transfer_window_open_at', { p_at: wat(`${nextTue}T${t}:00`) })) as boolean
    if (isOpen) tueOpen.push(t)
  }
  check(tueOpen.length === 0,
        `Tuesday ${nextTue} is shut at all ${tueProbes.length} probes`,
        tueOpen.length ? `OPEN at ${tueOpen.join(', ')}` : 'none open')

  // The minute on either side, which is where an off-by-one would hide.
  const monEnd = (await rpc('transfer_window_open_at', { p_at: wat(`${nextTue}T00:00:00`) })) as boolean
  const monLast = (await rpc('transfer_window_open_at',
    { p_at: new Date(new Date(wat(`${nextTue}T00:00:00`)).getTime() - 60_000).toISOString() })) as boolean
  check(monLast === true, 'Monday 23:59 WAT is still OPEN -- the last minute is usable')
  check(monEnd === false, 'Tuesday 00:00 WAT is SHUT -- the window ends on the stroke')

  // ------------------------------------------------------------------
  rule('4. OFFER EXPIRY MATCHES THE RULE')

  // 063 caps an offer's expiry at the close of the window it was made in.
  // Asked at a few open instants: the cap must never fall outside.
  const openInstants = [
    `${nextTue}T00:00:00`, // not open -- the "next close" branch
  ]
  // Walk back to the Sunday and Thursday of this coming week.
  const sun = (() => {
    const l = watOf(new Date().toISOString())
    const add = ((0 - l.getUTCDay() + 7) % 7) || 7
    return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + add))
      .toISOString().slice(0, 10)
  })()
  const thu = (() => {
    const l = watOf(new Date().toISOString())
    const add = ((4 - l.getUTCDay() + 7) % 7) || 7
    return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + add))
      .toISOString().slice(0, 10)
  })()
  openInstants.length = 0
  openInstants.push(`${sun}T09:15:00`, `${sun}T23:00:00`, `${thu}T18:01:00`, `${thu}T21:50:00`)

  let outside = 0
  for (const inst of openInstants) {
    const at = wat(inst)
    const isOpen = (await rpc('transfer_window_open_at', { p_at: at })) as boolean
    const cap = (await rpc('transfer_window_closes_at', { p_at: at })) as string
    const stillOpenJustBefore = (await rpc('transfer_window_open_at',
      { p_at: new Date(new Date(cap).getTime() - 60_000).toISOString() })) as boolean
    const shutAtCap = (await rpc('transfer_window_open_at', { p_at: cap })) as boolean
    const ok = isOpen && stillOpenJustBefore && !shutAtCap
    if (!ok) outside++
    say(`    made ${watLabel(at)} -> dies ${watLabel(cap)}` +
        `  ${ok ? 'inside its own window' : 'OUTSIDE'}`)
  }
  check(outside === 0,
        'every cap lands on the close of the window the offer was made in',
        `${outside} of ${openInstants.length} outside`)

  // A Thursday offer must die at 22:00, not on Friday. This is the bug.
  const thuCap = (await rpc('transfer_window_closes_at', { p_at: wat(`${thu}T18:01:00`) })) as string
  const tc = watOf(thuCap)
  check(tc.getUTCDay() === 4 && tc.getUTCHours() === 22,
        'a Thursday offer expires Thursday 22:00, NOT Friday -- the 063 cap bites again',
        watLabel(thuCap))

  // And nothing is standing that could be affected either way.
  const { count: live } = await db.from('offers').select('id', { count: 'exact', head: true })
    .in('status', ['pending', 'countered'])
  check((live ?? 0) === 0,
        'and no offer is standing, so none carries an old expiry into the new rule',
        `${live ?? 0} pending or countered`)

  // ------------------------------------------------------------------
  rule('5. TRANSFERS AND COINS ARE WHERE THEY WERE')

  const { count: offers } = await db.from('offers').select('id', { count: 'exact', head: true })
  const { count: transfers } = await db.from('transfers').select('id', { count: 'exact', head: true })
  const { data: mgrs } = await db.from('managers').select('coins')
  const coins = (mgrs ?? []).reduce((t, m) => t + ((m as { coins: number }).coins ?? 0), 0)

  // Read immediately before 076 was applied, on 28 October 2026.
  const BEFORE = { offers: 453, transfers: 709, coins: 4_533_444 }

  check(offers === BEFORE.offers, 'offers', `${offers} (was ${BEFORE.offers})`)
  check(transfers === BEFORE.transfers, 'transfers', `${transfers} (was ${BEFORE.transfers})`)
  say(`  coins now ${coins.toLocaleString()} (was ${BEFORE.coins.toLocaleString()})`)
  // Coins are NOT asserted equal. Matches, training and wages move them
  // every day and none of that is 076's business; asserting a frozen
  // number here would be a check that passes by luck or fails by design.
  // What matters is that no TRANSFER moved them, and transfers is above.
  // WHERE THE COINS WENT, rather than waving at the number. Coins move
  // for match results, training and wages every day, and none of that is
  // 076's business. What would be 076's business is a TRANSFER, so the
  // question worth asking is when the last one happened -- it must be
  // before the migration, because the window has been shut throughout.
  const { data: lastT } = await db.from('transfers')
    .select('created_at').order('created_at', { ascending: false }).limit(1)
  const lastTransfer = (lastT ?? [])[0]?.created_at as string | undefined
  say(`  last transfer: ${lastTransfer ? watLabel(lastTransfer) : '(none)'}`)
  check(!!lastTransfer && new Date(lastTransfer).getTime() < Date.parse('2026-10-28T00:00:00Z'),
        'the last transfer predates the migration -- none has happened since',
        lastTransfer ? watLabel(lastTransfer) : 'none')

  // full_time_at, NOT played_at. matches is hand-made and has no
  // played_at at all; the first version of this check asked for one,
  // PostgREST returned an error, the error was swallowed by `?? 0` and
  // the check reported "0 matches played" -- which then made an ordinary
  // coin movement look unexplained. A column that does not exist answers
  // zero to every question. The error is surfaced now.
  const SINCE_BASELINE = '2026-10-28T11:35:00Z' // when the 4,533,444 was read
  const { count: finished, error: matchErr } = await db.from('matches')
    .select('id', { count: 'exact', head: true }).gte('full_time_at', SINCE_BASELINE)
  if (matchErr) throw new Error(`matches: ${matchErr.message}`)
  say(`  matches finished since the baseline was taken: ${finished ?? 0}` +
      `  -- the ordinary reason coins move`)
  check(coins === BEFORE.coins || (finished ?? 0) > 0,
        'the coin movement has an ordinary cause: matches, not transfers',
        `${(coins - BEFORE.coins).toLocaleString()} coins across ${finished ?? 0} matches`)

  // ------------------------------------------------------------------
  rule('AND STAGE 1 IS EXACTLY AS IT WAS')

  // seasons is hand-made and has no `number` column -- id, is_active and
  // end_date are what it carries. The first version of this check asked
  // for `number`, got an error, read data as null and then asserted on an
  // empty array, which is a check that cannot pass. The error is raised
  // now rather than swallowed.
  const { data: seasons, error: seasonErr } =
    await db.from('seasons').select('id, end_date').eq('is_active', true)
  if (seasonErr) throw new Error(`seasons: ${seasonErr.message}`)
  const active = (seasons ?? []) as { id: string; end_date: string | null }[]
  check(active.length === 1, 'exactly one active season',
        active.map((s) => `${s.id.slice(0, 8)} ends ${s.end_date}`).join(', ') || 'NONE')

  const prog = (await rpc('rollover_progress')) as { active_season: number; in_progress: boolean }
  say(`  rollover_progress: ${JSON.stringify(prog)}`)
  check(prog.active_season === 11, 'and it is season 11', `${prog.active_season}`)
  check(prog.in_progress === false, 'no rollover is running')
  const { count: plans } = await db.from('rollover_plan').select('season_id', { count: 'exact', head: true })
  check((plans ?? 0) === 0, 'no rollover plan is frozen', `${plans ?? 0} rows`)

  say()
  say(fail === 0 ? 'ALL PASS' : `${fail} FAILED`)
  process.exit(fail === 0 ? 0 : 1)
})().catch((e) => { say(`\nthrew: ${e.message}`); process.exit(1) })
