/**
 * Tactix FM — the card markers on the real live-match page
 *
 *   npx --yes tsx sim/sent-off-e2e.ts --stage-only     (first)
 *   npx next start -p 3021                             (a build on the bench)
 *   npx --yes tsx sim/cards-live-shot.ts
 *
 * THE BENCH ONLY. The Supabase address is checked before anything is built,
 * and the DEV SERVER is checked through its own /dev/host route, because a
 * server's environment is not this process's: a browser pointed at the bench
 * while the server talks to production is the exact trap /dev/host exists to
 * catch.
 *
 * NO CREDENTIALS ARE PRINTED OR TYPED. This process signs in with the
 * throwaway bench account and hands the resulting session to the browser
 * through localStorage, the same way the browser would have stored it. The
 * values never leave this process.
 *
 * WHAT IT PROVES. That the card beside a man's name is there on every
 * surface where a manager picks players -- the substitution lists, Team
 * Management including the bench, and Positions & Instructions -- and that
 * it is still there after a reload and after the controls are reopened.
 */
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { assertBenchHttpUrl, BENCH_REF } from './benchOnly'

const BASE = process.env.E2E_BASE ?? 'http://localhost:3021'
const CHROME = process.env.E2E_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const OUT = '.cards-shots'

function env() {
  for (const f of ['.env.test.local', '.bench-test-account.local']) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let pass = 0
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  if (cond) { pass++; say(`   PASS  ${what}${detail ? `  (${detail})` : ''}`) }
  else { fail.push(what); say(`   FAIL  ${what}${detail ? `  (${detail})` : ''}`) }
}

async function main() {
  env()
  const URL = process.env.TEST_SUPABASE_URL
  const ANON = process.env.TEST_SUPABASE_ANON_KEY
  const EMAIL = process.env.EMAIL
  const PASSWORD = process.env.PASSWORD
  if (!URL || !ANON || !EMAIL || !PASSWORD) throw new Error('.env.test.local / .bench-test-account.local incomplete')

  const ref = assertBenchHttpUrl(URL)
  say(`supabase: ${ref} (bench)`)

  // the SERVER's own idea of which database it reached
  const host = await fetch(`${BASE}/dev/host`).then((r) => r.text()).catch(() => '')
  if (host.includes('wsqkmdopnqsipteswngx')) throw new Error('the dev server is on PRODUCTION; stopping')
  if (!host.includes(BENCH_REF)) throw new Error(`the dev server did not name the bench at ${BASE}/dev/host`)
  say(`server  : names the bench at ${BASE}`)

  const fixture = JSON.parse(readFileSync('.sent-off-e2e/fixture.json', 'utf8')) as {
    matchId: string; sentOff: string; booked: string; twice: string; benchBooked: string
  }
  const matchId = fixture.matchId
  say(`match   : ${matchId}`)

  const anon = createClient(URL, ANON, { auth: { persistSession: false } })
  const { data: s, error } = await anon.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
  if (error) throw new Error(`could not sign in: ${error.message}`)
  const session = s.session

  mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch({ executablePath: CHROME })
  try {
    const context = await browser.newContext({
      viewport: { width: 392, height: 850 }, deviceScaleFactor: 2, hasTouch: true,
      timezoneId: 'Africa/Lagos',
    })
    await context.addInitScript(([k, v]: string[]) => {
      try { localStorage.setItem(k, v) } catch { /* private window */ }
    }, [`sb-${ref}-auth-token`, JSON.stringify(session)])

    const page = await context.newPage()
    const wait = (ms: number) => page.waitForTimeout(ms)
    const shot = async (n: string) => { await page.screenshot({ path: path.join(OUT, n) }); say(`   [${n}]`) }

    /** every name shown anywhere, with whatever card is beside it */
    /* NO NAMED HELPER IN HERE. This callback is serialized into the page,
       and tsx compiles with esbuild, which wraps every named function in a
       __name helper that exists in node and not in the browser. */
    const marks = () => page.evaluate(() => ({
      pitch: [...document.querySelectorAll('.ce-tpman')].map((b) => ({
        name: (b.querySelector('.ce-tpname') ?? b).textContent?.replace(/s+/g, ' ').trim() ?? '',
        cards: [...b.querySelectorAll('.ce-card')].map((c) => c.getAttribute('aria-label') ?? ''),
        disabled: (b as HTMLButtonElement).disabled,
        off: b.className.includes('ce-off'),
      })),
      bench: [...document.querySelectorAll('.ce-tpsub')].map((b) => ({
        name: (b.querySelector('.ce-tpname') ?? b).textContent?.replace(/s+/g, ' ').trim() ?? '',
        cards: [...b.querySelectorAll('.ce-card')].map((c) => c.getAttribute('aria-label') ?? ''),
        tag: b.tagName,
        off: b.className.includes('ce-off'),
      })),
      orders: [...document.querySelectorAll('.ce-orderlist li')].map((li) => ({
        name: (li.querySelector('.ce-oname') ?? li).textContent?.replace(/s+/g, ' ').trim() ?? '',
        cards: [...li.querySelectorAll('.ce-card')].map((c) => c.getAttribute('aria-label') ?? ''),
        off: li.className.includes('ce-off'),
        selectDisabled: (li.querySelector('select') as HTMLSelectElement | null)?.disabled ?? null,
      })),
    }))

    const show = (label: string, rows: { name: string; cards: string[] }[]) => {
      for (const r of rows) {
        if (r.cards.length === 0) continue
        say(`      ${label}: ${r.name}  ->  ${r.cards.join(' + ')}`)
      }
    }

    // ------------------------------------------------------------------
    rule('1. THE LIVE PAGE, AS A MANAGER OPENS IT')
    await page.goto(`${BASE}/match/${matchId}`, { waitUntil: 'domcontentloaded' })
    /**
     * WAIT FOR THE COMMENTARY TO CATCH UP, do not hurry it.
     *
     * The page reveals events one at a time, and the markers follow what
     * has been SHOWN rather than what the engine has written -- a card
     * exists for the manager when it is read out. So the sending-off at 14'
     * is not a marker until the reading reaches it, which is right, and
     * means this has to sit and watch like a manager would.
     */
    const readOut = async () => {
      try {
        await page.waitForFunction(
          /* the man BY NAME. 'sent off' on its own matches the page's own
             explanatory copy and so was satisfied before the card was ever
             read out, which is what made this look like a missing marker. */
          (line: string) => (document.body.textContent ?? '').includes(line),
          `${fixture.sentOff} is sent off`, { timeout: 120_000 },
        )
      } catch {
        throw new Error(
          'the commentary never read out the sending-off. The markers follow what ' +
          'has been SHOWN, so nothing can be asserted until it has been.')
      }
      await wait(1200)
    }
    await readOut()
    await shot('1-live.png')

    // ------------------------------------------------------------------
    rule('2. TEAM MANAGEMENT, INCLUDING THE BENCH')
    const tm = page.getByRole('button', { name: /Team Management/i }).first()
    if (await tm.count()) { await tm.click(); await wait(1200) }
    // a proposal makes the pitch and bench live, which is how a manager picks
    const pick = page.locator('select').first()
    if (await pick.count()) {
      const opts = await pick.locator('option').allTextContents()
      const other = opts.find((o) => o.trim() && !o.includes('—'))
      if (other) { await pick.selectOption({ label: other }).catch(() => {}); await wait(1500) }
    }
    await shot('2-team-management.png')
    const m2 = await marks()
    show('pitch', m2.pitch); show('bench', m2.bench)
    ok('a card is shown on the pitch', m2.pitch.some((p) => p.cards.length > 0),
      `${m2.pitch.filter((p) => p.cards.length).length} marked`)
    ok('a card is shown on the bench', m2.bench.some((p) => p.cards.length > 0),
      `${m2.bench.filter((p) => p.cards.length).length} marked`)
    ok('the sent-off man is marked Sent off', m2.pitch.some((p) => p.cards.includes('Sent off')))
    ok('and he cannot be picked', m2.pitch.filter((p) => p.off).every((p) => p.disabled))
    ok('nobody else is disabled', m2.pitch.filter((p) => p.disabled && !p.off).length === 0,
      `${m2.pitch.filter((p) => p.disabled && !p.off).length} others`)

    // ------------------------------------------------------------------
    rule('3. POSITIONS & INSTRUCTIONS')
    const po = page.getByRole('button', { name: /positions & instructions/i }).first()
    if (await po.count()) { await po.click(); await wait(1200) }
    await shot('3-positions.png')
    const m3 = await marks()
    show('orders', m3.orders)
    ok('the list shows cards', m3.orders.some((o) => o.cards.length > 0),
      `${m3.orders.filter((o) => o.cards.length).length} of ${m3.orders.length}`)
    ok('the sent-off man is marked here too', m3.orders.some((o) => o.cards.includes('Sent off')))
    ok('his position cannot be changed', m3.orders.filter((o) => o.off).every((o) => o.selectDisabled === true))

    // ------------------------------------------------------------------
    rule('4. RELOADED, AND THE CONTROLS REOPENED')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await readOut()
    const tm2 = page.getByRole('button', { name: /Team Management/i }).first()
    if (await tm2.count()) { await tm2.click(); await wait(1200) }
    await shot('4-after-reload.png')
    const m4 = await marks()
    show('pitch', m4.pitch)
    ok('the cards survived the reload', m4.pitch.some((p) => p.cards.length > 0),
      `${m4.pitch.filter((p) => p.cards.length).length} marked`)
    ok('and the sending-off did', m4.pitch.some((p) => p.cards.includes('Sent off')))

    say()
    say(`screenshots in ${OUT}/`)
  } finally {
    await browser.close()
  }

  say()
  say('='.repeat(62))
  if (fail.length) { say(`${pass} passed, ${fail.length} FAILED`); for (const f of fail) say('  FAIL  ' + f); process.exit(1) }
  say(`Every check passed (${pass}).`)
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
