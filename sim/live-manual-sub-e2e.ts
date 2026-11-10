/**
 * Tactix FM — a manager overrides auto-pick from the bench, in the real page
 *
 *   1) start a dev server pointed at the ISOLATED bench project:
 *        npm run dev -- -p 3120          (with .env.local on the bench)
 *   2) npx --yes tsx sim/live-manual-sub-e2e.ts
 *      npx --yes tsx sim/live-manual-sub-e2e.ts --video     (also records it)
 *      npx --yes tsx sim/live-manual-sub-e2e.ts restore     (after a crash)
 *
 * NOT READ-ONLY, AND THE BENCH ONLY. Ola, 10 November: "Make the proposed
 * team manually editable, including bench replacements", and "Make Positions
 * & Instructions agree with the actual live arrangement".
 *
 * Both repairs live in the page, not in a pure function, so they are checked
 * where a manager meets them: a real match on the bench, a real manager
 * signed in, a real browser at 392x850, and every claim read back out of the
 * database afterwards. sim/manual-sub.ts covers the decision itself and needs
 * no server; this covers the journey.
 *
 * WHAT IT PUTS ON THE PITCH, and why. A live 3-5-2 whose two forwards are
 * natural attacking midfielders, both natural wingers left out of the squad
 * altogether, one eligible striker on the bench, and four of the five
 * substitutions already spent. That last part is the only thing here that is
 * set rather than played: with a full five to spend, auto-pick simply brings
 * the striker on itself and there is nothing for Manual to override. With one
 * change left it spends it where it judges best and fills a proposed 4-3-3's
 * front three from the pitch -- an attacking midfielder in an attacking slot
 * with a striker still sitting down, which is the picture Ola recorded.
 * AUTO-PICK'S RANKING IS NOT TOUCHED. Only its budget is.
 *
 * SAFEGUARDS
 *   - the connection comes from .env.test.local and the project ref is
 *     checked before anything is written: production is refused by name;
 *   - the DEV SERVER is checked too, through its own route, because its env
 *     is not this process's env -- a server on production would answer "that
 *     match does not exist" and the run stops before it writes;
 *   - credentials are never in this file. The database keys come from
 *     .env.test.local and the test manager's sign-in from
 *     .bench-test-account.local (sim/bench-squad-account.ts writes it); both
 *     are gitignored, and neither value is ever printed.
 *
 * RECORDED, THEN PUT BACK. Every row it will touch -- the club, all its
 * players, the whole fixture row -- is written to .live-sub-e2e/recorded.json
 * BEFORE the first write, and restored in a `finally` and on Ctrl-C, then
 * read back field by field and reported. If the process is killed outright,
 * `restore` puts it back from that file.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { chromium, type Page } from 'playwright-core'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'

const ROOT = path.join(import.meta.dirname ?? __dirname, '..')
const OUT = process.env.E2E_OUT ?? path.join(ROOT, '.live-sub-e2e')
const RECORDED = path.join(OUT, 'recorded.json')
const BASE = process.env.E2E_BASE ?? 'http://localhost:3120'
const CHROME = process.env.E2E_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'

const argv = process.argv.slice(2)
const command = argv.find((a) => !a.startsWith('-')) ?? 'run'
const WANT_VIDEO = argv.includes('--video')
const KEEP = argv.includes('--keep')

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let failures = 0
const ok = (name: string, pass: boolean, got = '') => {
  say(`   ${pass ? 'PASS' : 'FAIL'}  ${name}${pass ? '' : '   -- ' + got}`)
  if (!pass) failures++
  return pass
}

/** a .env-shaped file into a plain object. Values are used, never printed. */
function readEnvFile(name: string): Record<string, string> {
  const file = path.join(ROOT, name)
  if (!fs.existsSync(file)) {
    throw new Error(`${name} is missing. ${name === '.bench-test-account.local'
      ? 'Make the test manager first: npx --yes tsx sim/bench-squad-account.ts setup'
      : 'It holds the bench project keys (TEST_SUPABASE_URL, TEST_SUPABASE_SECRET_KEY, TEST_SUPABASE_ANON_KEY).'}`)
  }
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const at = line.indexOf('=')
    if (at < 1 || line.trim().startsWith('#')) continue
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
  }
  return out
}

const test = readEnvFile('.env.test.local')
const SUPA = test.TEST_SUPABASE_URL ?? ''
const SECRET = test.TEST_SUPABASE_SECRET_KEY ?? ''
const ANON = test.TEST_SUPABASE_ANON_KEY ?? ''
if (!SUPA.includes(BENCH_REF) || SUPA.includes(PRODUCTION_REF) || !SECRET || !ANON) {
  console.error(`REFUSING TO RUN: .env.test.local is not the bench (${BENCH_REF}).`)
  process.exit(2)
}
const ref = new URL(SUPA).hostname.split('.')[0]
const db: SupabaseClient = createClient(SUPA, SECRET, { auth: { persistSession: false } })

/** the columns a live match writes. Everything else on the row is identity. */
const MUTABLE = [
  'status', 'started_at', 'full_time_at', 'engine_state', 'commentary', 'match_stats',
  'home_score', 'away_score', 'ht_home_score', 'ht_away_score', 'home_orders', 'away_orders',
  'home_formation', 'away_formation', 'home_queue', 'away_queue', 'home_tactic', 'away_tactic',
  'paused_until', 'pause_requests', 'pause_started_at', 'pause_minute', 'subs_used', 'ready',
  'stats_applied', 'fatigue_applied', 'lineup_before',
] as const

interface Man {
  id: string; name: string; position: string; plays: string | null
  squad_role: string; overall_rating: number; freshness: number | null
  push: number | null; injured_for: number | null
}
type Row = Record<string, unknown>
interface Saved { clubId: string; matchId: string; club: Row; match: Row; players: Man[] }

const squadOf = async (clubId: string) => ((await db.from('players')
  .select('id, name, position, plays, squad_role, overall_rating, freshness, push, injured_for')
  .eq('club_id', clubId).order('id')).data ?? []) as unknown as Man[]

/** put every recorded row back, read it all out again, and say whether it matches */
async function putBack(saved: Saved) {
  await db.from('clubs').update({
    selected_formation: saved.club.selected_formation,
    selected_tactic: saved.club.selected_tactic,
  }).eq('id', saved.clubId)
  for (const p of saved.players) {
    await db.from('players').update({
      squad_role: p.squad_role, plays: p.plays, push: p.push,
      freshness: p.freshness, injured_for: p.injured_for,
    }).eq('id', p.id)
  }
  const patch: Row = {}
  for (const k of MUTABLE) patch[k] = saved.match[k]
  await db.from('matches').update(patch).eq('id', saved.matchId)

  const now = await squadOf(saved.clubId)
  const same = saved.players.every((p) => {
    const n = now.find((x) => x.id === p.id)
    return Boolean(n) && n!.squad_role === p.squad_role && (n!.plays ?? null) === (p.plays ?? null)
      && (n!.push ?? 0) === (p.push ?? 0)
  })
  const { data: m } = await db.from('matches')
    .select('status, engine_state, subs_used, home_queue, home_formation, home_orders')
    .eq('id', saved.matchId).maybeSingle()
  const { data: c } = await db.from('clubs')
    .select('selected_formation').eq('id', saved.clubId).maybeSingle()
  say(`   every player back to the recorded value: ${same}`)
  say(`   club formation back to ${c?.selected_formation}`)
  say(`   fixture back to status ${m?.status} · engine_state ${m?.engine_state === null ? 'null' : 'set'}`
    + ` · subs_used ${JSON.stringify(m?.subs_used)} · queue ${JSON.stringify(m?.home_queue)}`
    + ` · orders ${JSON.stringify(m?.home_orders)}`)
  return same
}

/* ------------------------------------------------------------------ restore */

if (command === 'restore') {
  void (async () => {
    if (!fs.existsSync(RECORDED)) {
      console.error(`nothing to restore: ${RECORDED} does not exist`)
      process.exit(1)
    }
    say(`PUTTING THE BENCH BACK from ${RECORDED}`)
    const good = await putBack(JSON.parse(fs.readFileSync(RECORDED, 'utf8')) as Saved)
    if (good) fs.rmSync(RECORDED, { force: true })
    process.exit(good ? 0 : 1)
  })()
} else {

/* ------------------------------------------------------------------ the run */

void (async () => {
  fs.mkdirSync(OUT, { recursive: true })
  say(`MANUAL BENCH REPLACEMENT, IN THE LIVE PAGE   ${new Date().toISOString()}`)
  say(`   project ${ref} (the bench) · server ${BASE}`)

  /* THE TEST MANAGER. His password is generated by sim/bench-squad-account.ts
     into a gitignored file; it is read here and never printed. */
  const who = readEnvFile('.bench-test-account.local')
  const pub = createClient(SUPA, ANON, { auth: { persistSession: false } })
  const { data: signed, error: badLogin } = await pub.auth
    .signInWithPassword({ email: who.EMAIL ?? '', password: who.PASSWORD ?? '' })
  if (badLogin || !signed.session) {
    throw new Error('the bench test account could not sign in: ' + (badLogin?.message ?? 'no session')
      + '\n   make it again: npx --yes tsx sim/bench-squad-account.ts setup')
  }
  const session = signed.session
  say('   signed in as the bench test manager')

  const { data: club } = await db.from('clubs')
    .select('id, name, selected_formation, selected_tactic')
    .eq('manager_id', session.user.id).maybeSingle()
  if (!club) throw new Error('that test manager has no club on the bench')

  const { data: fixture } = await db.from('matches')
    .select('*').eq('home_club_id', club.id).eq('status', 'scheduled')
    .order('match_date').limit(1).maybeSingle()
  if (!fixture) throw new Error(`${club.name} has no scheduled home fixture to play`)
  const MATCH = fixture.id as string
  say(`   ${club.name} · fixture ${MATCH.slice(0, 8)} (${fixture.match_date})`)

  /**
   * AND IS THE SERVER ON THE BENCH TOO? Its env is not this process's env --
   * a dev server started in another directory can be answering from
   * production while this script talks to the bench. So its own route is
   * asked about a fixture only the bench has, before anything is written.
   */
  const probe = await fetch(`${BASE}/api/match?id=${MATCH}`, {
    headers: { Authorization: `Bearer ${session.access_token}` },
  }).catch((e: Error) => { throw new Error(`no dev server at ${BASE}: ${e.message}`) })
  const answer = await probe.json().catch(() => ({})) as { error?: string }
  if (probe.status === 404 || /does not exist/i.test(answer.error ?? '')) {
    console.error(`REFUSING TO RUN: the dev server at ${BASE} cannot see this fixture,`
      + ' so it is not pointed at the bench. Nothing was written.')
    process.exit(2)
  }
  say(`   the server can see the fixture (${probe.status}${answer.error ? ' ' + answer.error : ''})`)

  /* ---- recorded before the first write ---- */
  const before = await squadOf(club.id)
  const saved: Saved = {
    clubId: club.id as string, matchId: MATCH,
    club: club as Row, match: fixture as Row, players: before,
  }
  fs.writeFileSync(RECORDED, JSON.stringify(saved, null, 1))
  say(`   recorded the club, the fixture and ${before.length} players -> ${RECORDED}`)

  let restored = false
  const restore = async () => {
    if (restored || KEEP) return
    restored = true
    rule('PUTTING THE BENCH BACK')
    const good = await putBack(saved)
    if (good) fs.rmSync(RECORDED, { force: true })
    else say(`   LEFT ${RECORDED} IN PLACE: put it back with "restore"`)
  }
  process.on('SIGINT', () => { void restore().then(() => process.exit(130)) })

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null
  try {

    /* ---------------------------------------------------------- the stage */
    rule('0. THE STAGE')
    const used = new Set<string>()
    const claim = (ranked: Man[], n: number, want: string[]) => {
      const got = ranked.slice(0, n)
      if (got.length < n) {
        throw new Error(`${club.name} has only ${got.length} fit ${want.join('/')} where ${n} are needed`)
      }
      for (const p of got) used.add(p.id)
      return got
    }
    const fit = (want: string[]) => before
      .filter((p) => want.includes(p.position) && !used.has(p.id) && !(p.injured_for ?? 0))
    const take = (n: number, ...want: string[]) =>
      claim(fit(want).sort((a, b) => b.overall_rating - a.overall_rating), n, want)
    const takeWorst = (n: number, ...want: string[]) =>
      claim(fit(want).sort((a, b) => a.overall_rating - b.overall_rating), n, want)
    /* 3-5-2 is [GK,CB,CB,CB,LM,CM,CM,CM,RM,ST,ST] (lib/lineup.ts) */
    const slot = (men: Man[], at: string) => men.map((p) => [p, at] as [Man, string])
    const eleven: Array<[Man, string]> = [
      ...slot(take(1, 'GK'), 'GK'),
      ...slot(take(3, 'CB'), 'CB'),
      ...slot(take(1, 'LM', 'LWB'), 'LM'),
      ...slot(take(3, 'CM', 'CDM'), 'CM'),
      ...slot(take(1, 'RM', 'RWB'), 'RM'),
      /* THE TWO FORWARDS ARE ATTACKING MIDFIELDERS. That is the scenario. */
      ...slot(take(2, 'CAM'), 'ST'),
    ]
    /**
     * THE WEAKEST FIT FORWARD, and that is the question rather than a thumb
     * on the scale. Auto-pick ranks on worth, so a striker it would choose
     * anyway leaves Manual nothing to override -- the first run of this
     * harness benched the BEST forward, auto-pick brought him on itself, and
     * the journey had nothing to demonstrate. Ola's recording is of the other
     * case: a forward auto-pick declines, whom the manager wants regardless.
     * Auto-pick's ranking is untouched; it is only asked a question whose
     * answer there is some point in overriding.
     */
    const striker = takeWorst(1, 'ST', 'CF')[0]
    const fillers = take(4, 'CB', 'LB', 'RB', 'GK', 'CM', 'CDM')
    const inXi = new Set(eleven.map(([p]) => p.id))
    const benched = new Set([striker, ...fillers].map((p) => p.id))

    for (const p of before) {
      const at = eleven.find(([m]) => m.id === p.id)?.[1] ?? null
      await db.from('players').update({
        squad_role: inXi.has(p.id) ? 'Starting XI' : benched.has(p.id) ? 'Bench' : 'Reserve',
        plays: at, push: 0, freshness: 100, injured_for: 0,
      }).eq('id', p.id)
    }
    await db.from('clubs')
      .update({ selected_formation: '3-5-2', selected_tactic: 'balanced' }).eq('id', club.id)

    const available = before.filter((p) => inXi.has(p.id) || benched.has(p.id))
    ok('no natural winger is in the side or on the bench',
      !available.some((p) => ['LW', 'RW'].includes(p.position)),
      'a winger is available, so a proposed 4-3-3 would not need a midfielder out wide')
    ok('exactly one natural striker is available, and he is on the bench',
      available.filter((p) => ['ST', 'CF'].includes(p.position)).length === 1 && benched.has(striker.id),
      striker.name)

    const blank = {
      shots: 0, shotsOnTarget: 0, possession: 50, fouls: 0,
      yellowCards: 0, redCards: 0, corners: 0,
    }
    await db.from('matches').update({
      status: 'live',
      started_at: new Date().toISOString(),
      full_time_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
      engine_state: {
        fromMinute: 0, events: [], homeScore: 0, awayScore: 0,
        stats: { home: blank, away: blank }, htInjury: 0, halfTimeDone: false,
      },
      commentary: [], match_stats: null, home_score: 0, away_score: 0,
      ht_home_score: null, ht_away_score: null,
      home_orders: {}, away_orders: {}, home_formation: null, away_formation: null,
      home_queue: {}, away_queue: {}, ready: {},
      /* FOUR OF THE FIVE ALREADY SPENT -- see the note at the top of the file */
      subs_used: { home: 4 },
      stats_applied: false, fatigue_applied: false, lineup_before: null,
      /* the engine's own brake, so the stage can be set undisturbed */
      paused_until: new Date(Date.now() + 3600_000).toISOString(),
      pause_requests: {}, pause_started_at: null, pause_minute: null,
    }).eq('id', MATCH)

    const staged = await squadOf(club.id)
    const show = (role: string) => staged.filter((p) => p.squad_role === role)
      .map((p) => `${p.position}${p.plays && p.plays !== p.position ? '->' + p.plays : ''} ${p.name} ${p.overall_rating}`)
    say(`   on the pitch: ${show('Starting XI').join(' | ')}`)
    say(`   bench: ${show('Bench').join(' | ')}`)
    say(`   left out: ${show('Reserve').join(' | ')}`)

    /* -------------------------------------------------------- the browser */
    const videoDir = path.join(OUT, 'video')
    if (WANT_VIDEO) fs.rmSync(videoDir, { recursive: true, force: true })
    browser = await chromium.launch({ executablePath: CHROME })
    const context = await browser.newContext({
      viewport: { width: 392, height: 850 }, deviceScaleFactor: 2, hasTouch: true,
      timezoneId: 'Africa/Lagos',
      ...(WANT_VIDEO ? { recordVideo: { dir: videoDir, size: { width: 784, height: 1700 } } } : {}),
    })
    /* signed in the way the browser is: the session this process already holds */
    await context.addInitScript(([k, v]: string[]) => {
      try { localStorage.setItem(k, v) } catch { /* a private window */ }
    }, [`sb-${ref}-auth-token`, JSON.stringify(session)])
    const page = await context.newPage()
    const wait = (ms: number) => page.waitForTimeout(ms)

    /**
     * the tactical pitch, as a manager sees it.
     *
     * NO NAMED HELPER INSIDE THESE TWO CALLBACKS. They are serialized and
     * evaluated in the browser, and tsx compiles this file with esbuild,
     * which wraps every NAMED function in its own `__name` helper -- a helper
     * that exists in node and not in the page. A `const txt = ...` shorthand
     * in here reads better and dies with "__name is not defined".
     */
    const tp = () => page.evaluate(() => ({
      playingNow: document.querySelector('.ce-tphead strong')?.textContent?.trim() ?? null,
      proposed: document.querySelector('.ce-tpprop strong')?.textContent?.trim() ?? null,
      mode: [...document.querySelectorAll('.ce-tpmode .ce-pill')]
        .filter((b) => b.className.includes('on')).map((b) => b.textContent?.trim()).join(),
      counts: [...document.querySelectorAll('.ce-tpcount span')].map((x) => x.textContent?.trim() ?? ''),
      chips: [...document.querySelectorAll('.ce-tpman')].map((b) => ({
        slot: b.querySelector('.ce-tpslot')?.textContent?.trim() ?? null,
        name: b.querySelector('.ce-tpname')?.textContent?.trim() ?? null,
        worth: b.querySelector('.ce-tpdisc')?.textContent?.trim() ?? null,
        picked: b.className.includes('picked'), arriving: b.className.includes('arriving'),
      })),
      bench: [...document.querySelectorAll('.ce-tpsub')].map((b) => ({
        tag: b.tagName.toLowerCase(),
        slot: b.querySelector('.ce-tpslot')?.textContent?.trim() ?? null,
        name: b.querySelector('.ce-tpname')?.textContent?.trim() ?? null,
        pickable: b.className.includes('pickable'), arriving: b.className.includes('arriving'),
      })),
      subs: [...document.querySelectorAll('.ce-tpswap')].map((d) => d.textContent?.trim() ?? ''),
      hint: document.querySelector('.ce-tphint')?.textContent?.trim() ?? null,
    }))

    /** Positions & instructions, as a manager sees it */
    const orders = () => page.evaluate(() => {
      const out: Array<Record<string, unknown>> = []
      for (const group of document.querySelectorAll('.ce-orders > div')) {
        const label = group.querySelector('.ce-line')?.textContent?.trim()
        if (!label) continue
        for (const li of group.querySelectorAll('.ce-orderlist li')) {
          const sel = li.querySelector('select')
          out.push({
            line: label,
            name: li.querySelector('.ce-oname')?.firstChild?.textContent?.trim(),
            natural: li.querySelector('.ce-onat')?.textContent?.trim() ?? null,
            value: sel?.value ?? null,
            inOptions: [...(sel?.options ?? [])].some((o) => o.value === sel?.value),
            options: [...(sel?.options ?? [])].map((o) => o.value).join('/'),
            push: [...li.querySelectorAll('.ce-pushpick button')]
              .filter((b) => b.className.includes('on')).map((b) => b.getAttribute('aria-label')).join(),
          })
        }
      }
      return out
    })

    const matchRow = async () => (await db.from('matches')
      .select('status, home_formation, home_queue, subs_used, engine_state, home_orders')
      .eq('id', MATCH).maybeSingle()).data as Row | null
    const tapPitch = async (name: string) => {
      await page.locator('.ce-tpman', { hasText: name }).first().click(); await wait(400)
    }
    const tapBench = async (name: string) => {
      await page.locator('.ce-tpsub', { hasText: name }).first().click(); await wait(400)
    }
    const shot = async (n: string) => {
      const el = page.locator('.ce-tpitch').first()
      if (await el.count()) await el.scrollIntoViewIfNeeded().catch(() => {})
      await wait(250)
      await page.screenshot({ path: path.join(OUT, n) }); say(`   [${n}]`)
    }
    const line = (c: { slot: string | null; name: string | null; worth: string | null; arriving: boolean; picked: boolean }) =>
      `${c.slot} ${c.name} ${c.worth}${c.arriving ? ' IN' : ''}${c.picked ? ' <picked>' : ''}`
    /** the chip reads "CAM→LW" while it is a draft: the slot is the last part */
    const slotOf = (s: string | null) => (s ?? '').split('\u2192').pop() ?? ''
    const naturalOf = (s: string | null) => (s ?? '').split('\u2192')[0] ?? ''
    const openTeam = async () => {
      const b = page.locator('.ce-tacticpitch > .ce-pill', { hasText: 'Team Management' })
      if (await b.count()) { await b.click(); await page.waitForSelector('.ce-tpitch', { timeout: 60_000 }) }
      await wait(900)
    }
    const openOrders = async () => {
      const b = page.locator('.ce-orders > .ce-pill', { hasText: 'Positions & instructions' })
      if (await b.count()) { await b.click(); await wait(900) }
    }
    const land = async (p: Page) => {
      await p.goto(`${BASE}/match/${MATCH}`, { waitUntil: 'load' })
      await p.waitForSelector('.ce-tacticpitch', { timeout: 120_000 })
      await wait(2500)
    }

    rule('1. A LIVE 3-5-2, AN ELIGIBLE STRIKER ON THE BENCH, ONE CHANGE LEFT')
    /* the clock runs from here on, exactly as it did in Ola's recording: the
       brake was only on while the squad was being set up */
    await db.from('matches')
      .update({ paused_until: null, started_at: new Date().toISOString() }).eq('id', MATCH)
    await land(page)
    await openTeam()
    const start = await tp()
    ok('the side on the pitch is a 3-5-2', start.playingNow === '3-5-2', String(start.playingNow))
    ok('an eligible striker is on the bench',
      start.bench.some((b) => b.name === striker.name), JSON.stringify(start.bench))
    ok('one substitution is left', start.counts.join(' ').includes('1 left of 5'), start.counts.join(' | '))
    say(`   on the pitch: ${start.chips.map(line).join(' | ')}`)
    say(`   bench: ${start.bench.map((b) => `${b.slot} ${b.name}`).join(' | ')}`)
    await shot('j1-start.png')

    rule('2. AUTO-PICK PROPOSES 4-3-3')
    await page.selectOption('.ce-shapepick select', '4-3-3')
    await wait(1800)
    const auto = await tp()
    ok('a 4-3-3 is proposed', auto.proposed === '4-3-3', String(auto.proposed))
    ok('by auto-pick', auto.mode.includes('Auto-pick'), auto.mode)
    const front = auto.chips.filter((c) => ['LW', 'ST', 'RW'].includes(slotOf(c.slot)))
    const mid = front.find((c) => ['CAM', 'CM', 'CDM', 'LM', 'RM'].includes(naturalOf(c.slot)))
    ok('an attacking midfielder is standing in an attacking slot', Boolean(mid), JSON.stringify(front))
    ok('and the striker is still on the bench',
      !auto.chips.some((c) => c.name === striker.name), JSON.stringify(auto.chips.map((c) => c.name)))
    /* a precondition, not a repair: say so once and stop, rather than let six
       later sections fail for want of something to override */
    if (!mid || auto.chips.some((c) => c.name === striker.name)) {
      throw new Error('THE STAGE DID NOT PRODUCE THE PICTURE TO REPAIR: auto-pick needs to stand a'
        + ` midfielder in an attacking slot and leave ${striker.name} sitting down.`
        + ' This squad gave it a forward it wanted anyway, so Manual has nothing to override.')
    }
    say(`   proposed: ${auto.chips.map(line).join(' | ')}`)
    say(`   its own change: ${auto.subs.join(' ; ') || '(none)'}`)
    await shot('j2-autopick.png')

    rule('3. MANUAL KEEPS WHAT AUTO-PICK PROPOSED')
    await page.locator('.ce-tpmode .ce-pill', { hasText: 'Manual' }).click()
    await wait(1200)
    const manual = await tp()
    ok('the mode is Manual', manual.mode === 'Manual', manual.mode)
    ok('still 4-3-3', manual.proposed === '4-3-3', String(manual.proposed))
    const key = (x: { chips: Array<{ slot: string | null; name: string | null; worth: string | null }> }) =>
      JSON.stringify(x.chips.map((c) => [c.slot, c.name, c.worth]))
    ok('every man, every slot and every rating unchanged', key(auto) === key(manual),
      `${key(auto)}\n   vs ${key(manual)}`)
    ok('and its proposed change unchanged', JSON.stringify(auto.subs) === JSON.stringify(manual.subs))
    await shot('j3-manual.png')

    rule('4. THE MANAGER SPENDS THE ONE CHANGE HIS OWN WAY')
    /* auto-pick wanted its change elsewhere; with one left, taking it back is
       how the striker can come on at all -- tap the arriving man with nobody
       picked and he goes back to the bench */
    if (manual.subs.length > 0) {
      const arriving = manual.bench.find((b) => b.arriving)
      say(`   taking back auto-pick's change: ${arriving?.name}`)
      await tapBench(String(arriving?.name))
      const undone = await tp()
      ok("auto-pick's own change is taken back", undone.subs.length === 0, JSON.stringify(undone.subs))
      await shot('j4-takenback.png')
    }
    say(`   picking ${mid.name} (${mid.slot})`)
    await tapPitch(String(mid.name))
    const picked = await tp()
    ok('he is picked', picked.chips.find((c) => c.name === mid.name)?.picked === true)
    ok('the bench became tappable', picked.bench.some((b) => b.tag === 'button'),
      JSON.stringify(picked.bench.map((b) => b.tag)))
    ok('and the hint offers a substitute', (picked.hint ?? '').includes('substitute'), String(picked.hint))
    await shot('j5-picked.png')

    say(`   tapping ${striker.name} on the bench`)
    await tapBench(striker.name)
    const drafted = await tp()
    const arrived = drafted.chips.find((c) => c.name === striker.name)
    ok('the striker is in the drafted eleven', Boolean(arrived),
      JSON.stringify(drafted.chips.map((c) => c.name)))
    ok('in the slot the midfielder was standing in',
      slotOf(arrived?.slot ?? null) === slotOf(mid.slot), `${arrived?.slot} vs ${mid.slot}`)
    ok('marked as coming on', arrived?.arriving === true)
    ok('the midfielder is out of the drafted eleven', !drafted.chips.some((c) => c.name === mid.name))
    ok('exactly one change is wanted', drafted.subs.length === 1, JSON.stringify(drafted.subs))
    say(`   his assigned role: ${arrived?.slot}, worth ${arrived?.worth}`)
    say(`   change: ${drafted.subs.join(' ; ')}`)
    await shot('j6-drafted.png')

    rule('5. CONFIRM -- AND IT WAITS')
    /**
     * THE ENGINE IS HELD FOR THIS CHECK, AND ONLY THIS CHECK. The reason is
     * measured, not guessed: a match minute is four real seconds
     * (SECONDS_PER_MINUTE), every GET /api/match advances the engine, and
     * advanceLive empties the queue at the last stoppage in the minutes it
     * just wrote (lib/liveMatch.ts). So a whistle can legitimately arrive
     * between Confirm and the line that reads the row -- the feature working,
     * read as a failure. The second run of this harness lost four assertions
     * that way to a goal in the 4th minute; queue-e2e.ts measured the same
     * thing on 3 November.
     *
     * paused_until is the engine's own brake. Setting it never touches
     * pause_requests, so no pause window is spent, nothing is dequeued, and
     * section 6 -- where the whistle must come of its own accord -- still
     * means exactly what it says. Nothing about stoppage timing or
     * eligibility is changed; the clock is held for about a second.
     */
    const HOLD = () => new Date(Date.now() + 3600_000).toISOString()
    await db.from('matches').update({ paused_until: HOLD() }).eq('id', MATCH)
    await page.locator('.ce-tpdo .ce-pill.go', { hasText: 'Confirm' }).click()
    await wait(4000)
    const queued = await matchRow()
    const q = (queued?.home_queue as { subs?: unknown[] } | null)?.subs ?? []
    ok('exactly one change is in the match row', q.length === 1, JSON.stringify(queued?.home_queue))
    ok('nothing has been substituted yet',
      ((queued?.subs_used as { home?: number } | null)?.home ?? 0) === 4,
      JSON.stringify(queued?.subs_used))
    const waiting = await squadOf(club.id)
    ok('the striker is still on the bench',
      waiting.find((p) => p.name === striker.name)?.squad_role === 'Bench')
    ok('and the midfielder is still playing',
      waiting.find((p) => p.name === mid.name)?.squad_role === 'Starting XI')
    say(`   queued: ${JSON.stringify(q)}`)
    await shot('j7-confirmed.png')

    rule('6. THE ENGINE PLAYS ON, AND A WHISTLE MAKES THE CHANGE')
    /* the brake comes off and nothing else is done: no stoppage is forced, no
       pause is asked for, no timing is shortened */
    await db.from('matches').update({ paused_until: null }).eq('id', MATCH)
    say('   the clock has been running all along; the page polls and the engine plays.')
    say('   NOTHING here forces a stoppage, shortens the wait or pauses the match.')
    const STOPS = ['foul', 'yellow_card', 'red_card', 'corner', 'offside', 'goal', 'own_goal',
      'penalty_goal', 'penalty_missed', 'half_time']
    let made: Row | null = null
    for (let i = 0; i < 40; i++) {
      await wait(4000)
      const m = await matchRow()
      if (((m?.subs_used as { home?: number } | null)?.home ?? 0) > 4) { made = m; break }
    }
    ok('the substitution was made', made !== null, 'it never happened')
    if (made) {
      const st = (made.engine_state ?? {}) as { fromMinute?: number; events?: Array<{ minute: number; type: string }> }
      const stops = (st.events ?? []).filter((e) => STOPS.includes(String(e.type)))
      say(`   match reached minute ${st.fromMinute} · ${stops.length} stoppages played`)
      say(`   last stoppages: ${stops.slice(-3).map((e) => `${e.minute}' ${e.type}`).join(', ')}`)
      ok('exactly one substitution was consumed',
        ((made.subs_used as { home?: number }).home ?? 0) === 5, JSON.stringify(made.subs_used))
      ok('the queue is empty again',
        ((made.home_queue as { subs?: unknown[] } | null)?.subs?.length ?? 0) === 0,
        JSON.stringify(made.home_queue))
      ok('and the shape is recorded as 4-3-3', made.home_formation === '4-3-3',
        JSON.stringify(made.home_formation))
      const after = await squadOf(club.id)
      const inMan = after.find((p) => p.name === striker.name)
      const outMan = after.find((p) => p.name === mid.name)
      ok('the striker is on the pitch', inMan?.squad_role === 'Starting XI', JSON.stringify(inMan))
      /**
       * THE LIVE ROLE LIVES IN matches.home_orders. players.plays is the
       * SAVED squad, and a live match must not write to it.
       *
       * An override is only written when the slot is not his own position:
       * ordersFor records where a man stands out of position, and a striker
       * who comes on at ST needs no order at all. Both are correct, so the
       * check follows the slot he was actually given.
       */
      const given = slotOf(arrived?.slot ?? null)
      const liveRole = ((made.home_orders ?? {}) as Record<string, { plays?: string }>)[inMan?.id ?? '']?.plays ?? null
      if (given !== striker.position) {
        ok('in the role he was given, in the match orders', liveRole === given,
          `${liveRole} vs ${given}`)
      } else {
        ok(`in his own position (${given}), so no order was needed`, liveRole === null, String(liveRole))
      }
      ok('and his saved squad row is untouched by it', inMan?.plays === null, String(inMan?.plays))
      ok('the midfielder has left the field', outMan?.squad_role === 'Used', JSON.stringify(outMan))
      say(`   on the pitch now: ${after.filter((p) => p.squad_role === 'Starting XI')
        .map((p) => `${p.position}${p.plays && p.plays !== p.position ? '->' + p.plays : ''} ${p.name}`).join(' | ')}`)
    }
    await wait(1500)
    await shot('j8-made.png')

    rule('7. THE PITCH AND POSITIONS & INSTRUCTIONS, TOGETHER')
    /**
     * HELD, NOW THAT THE CHANGE HAS BEEN MADE. The sections below read one
     * arrangement off two panels and then edit it, which takes longer than
     * the football the engine would play in the meantime. The brake is the
     * engine's own paused_until, so no pause window is spent -- and because
     * no side ASKED for it, the page shows it the way it shows an opponent's
     * stoppage: a "Stoppage" bar counting the hour down. THAT BAR IS THIS
     * HARNESS HOLDING THE CLOCK, not a feature and not a bug.
     */
    await db.from('matches')
      .update({ paused_until: new Date(Date.now() + 3600_000).toISOString() }).eq('id', MATCH)
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.ce-tacticpitch', { timeout: 120_000 })
    await wait(3000)
    await openTeam(); await openOrders()
    const pitchNow = await tp()
    const list = await orders()
    const bySlot = new Map(pitchNow.chips.map((c) => [c.name, slotOf(c.slot)]))
    say('   pitch:  ' + pitchNow.chips.map((c) => `${c.name}@${bySlot.get(c.name)}`).join(' | '))
    say('   panel:  ' + list.map((o) => `${o.name}@${o.value}${o.natural ? `(${o.natural})` : ''} [${o.line}]`).join(' | '))
    const LINE_OF: Record<string, string> = {
      LWB: 'Defence', LB: 'Defence', CB: 'Defence', RB: 'Defence', RWB: 'Defence',
      LM: 'Midfield', CDM: 'Midfield', CM: 'Midfield', CAM: 'Midfield', RM: 'Midfield',
      LW: 'Attack', ST: 'Attack', CF: 'Attack', RW: 'Attack',
    }
    let agree = 0
    for (const o of list) {
      if (bySlot.get(o.name as string) === o.value) agree++
      else ok(`${o.name} agrees`, false, `pitch ${bySlot.get(o.name as string)} vs panel ${o.value}`)
    }
    ok('every outfield man in the panel holds the role the pitch gives him',
      agree === list.length, `${agree} of ${list.length}`)
    ok('every man is in the line of the role he is playing',
      list.every((o) => o.line === LINE_OF[String(o.value)]),
      JSON.stringify(list.map((o) => [o.name, o.value, o.line])))
    ok('every dropdown shows a value it actually offers',
      list.every((o) => o.inOptions), JSON.stringify(list.filter((o) => !o.inOptions)))
    const reassigned = list.find((o) => o.name === striker.name)
    ok('the reassigned striker is listed in Attack', reassigned?.line === 'Attack', JSON.stringify(reassigned))
    ok('his natural position is shown beside his name when it differs',
      list.filter((o) => o.natural).length > 0,
      JSON.stringify(list.map((o) => [o.name, o.natural])))
    await shot('j9-agreement.png')

    rule('8. AND AFTER ANOTHER RELOAD')
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('.ce-tacticpitch', { timeout: 120_000 })
    await wait(3000)
    await openTeam(); await openOrders()
    const pitch2 = await tp()
    const list2 = await orders()
    const by2 = new Map(pitch2.chips.map((c) => [c.name, slotOf(c.slot)]))
    ok('they still agree', list2.every((o) => by2.get(o.name as string) === o.value),
      JSON.stringify(list2.map((o) => [o.name, o.value, by2.get(o.name as string)])))
    ok('and the striker is still at his new role',
      by2.get(striker.name) === reassigned?.value, `${by2.get(striker.name)} vs ${reassigned?.value}`)

    rule('9. AN INSTRUCTION AND A POSITION EDIT, THROUGH THE REAL ROUTE')
    const row = page.locator('.ce-orderlist li', { hasText: striker.name }).first()
    await row.locator('.ce-pushpick button[aria-label^="Push up"]').click()
    await wait(2500)
    const afterPush = await matchRow()
    const strikerId = (await squadOf(club.id)).find((p) => p.name === striker.name)?.id ?? ''
    ok('push up saved through the route, into the match orders',
      ((afterPush?.home_orders ?? {}) as Record<string, { push?: number }>)[strikerId]?.push === 1,
      JSON.stringify(afterPush?.home_orders))
    ok('and the saved squad row is untouched',
      (await squadOf(club.id)).find((p) => p.id === strikerId)?.push === 0)
    const panelPush = (await orders()).find((o) => o.name === striker.name)
    ok('and the panel shows it', String(panelPush?.push ?? '').startsWith('Push up'), JSON.stringify(panelPush))

    /**
     * A POSITION EDIT THE ROUTE ACCEPTS: his own line, a slot nobody holds.
     * /api/match 'orders' moves a man within his NATURAL line and refuses a
     * swap with a man of another line. That is the rule as it stood before
     * these repairs, and it is deliberately left alone.
     */
    const taken = new Set((await orders()).map((o) => String(o.value)))
    /* his own position last: a move to it is the one case that stores nothing */
    const free = ['ST', 'RW', 'LW', 'CF']
      .filter((sl) => sl !== striker.position).concat(striker.position)
      .find((sl) => !taken.has(sl))
    if (free) {
      say(`   moving ${striker.name} from ${reassigned?.value} to ${free}, which nobody holds`)
      await row.locator('select').selectOption(free)
      await wait(2600)
      const m2 = await matchRow()
      const stored = ((m2?.home_orders ?? {}) as Record<string, { plays?: string | null }>)[strikerId]
      /**
       * null IS the saved answer when a man is moved to his own position:
       * `mine.plays = want === null || want === man.position ? null : want`
       * (/api/match 'orders'). An override is stored only where there is
       * something to override, which is why this reads the slot he was moved
       * to rather than assuming one.
       */
      ok('the position edit saved through the route',
        free === striker.position ? (stored?.plays ?? null) === null : stored?.plays === free,
        JSON.stringify(stored) + ` (he is a natural ${striker.position})`)
      ok('his saved squad row is still untouched',
        (await squadOf(club.id)).find((p) => p.id === strikerId)?.plays === null)
      const after2 = await orders()
      const pitch3 = await tp()
      const by3 = new Map(pitch3.chips.map((c) => [c.name, slotOf(c.slot)]))
      ok('the panel shows the new slot',
        after2.find((o) => o.name === striker.name)?.value === free,
        JSON.stringify(after2.find((o) => o.name === striker.name)))
      ok('and the pitch agrees with it', by3.get(striker.name) === free,
        `pitch ${by3.get(striker.name)} vs panel ${free}`)
      ok('every dropdown still shows a value it offers', after2.every((o) => o.inOptions),
        JSON.stringify(after2.filter((o) => !o.inOptions)))
    } else {
      say('   no free attacking slot to move him to; the position edit was not exercised')
    }
    await shot('j10-edited.png')

    const video = WANT_VIDEO ? page.video() : null
    await context.close()
    if (video) {
      const src = await video.path().catch(() => '')
      const dest = path.join(OUT, 'journey.webm')
      if (src && fs.existsSync(src)) { fs.renameSync(src, dest); say(`   video: ${dest}`) }
      else say('   NO VIDEO: playwright could not record one (its ffmpeg is not installed).')
    }
  } catch (e) {
    /* a thrown error is a failed run, not a crash report: it is counted, and
       the bench is still put back by the `finally` below */
    failures++
    say()
    say('THE RUN DID NOT FINISH:')
    say('   ' + String(e instanceof Error ? e.stack ?? e.message : e).split('\n').join('\n   '))
  } finally {
    if (browser) await browser.close().catch(() => {})
    await restore()
  }

  say()
  say(failures === 0 ? 'ALL CHECKS PASSED.' : `${failures} FAILED.`)
  say(`screenshots: ${OUT}`)
  process.exit(failures === 0 ? 0 : 1)
})()

}
