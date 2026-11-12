/**
 * Tactix FM — what the squad screen says about a suspended man
 *
 *   npx next dev -p 3031        (this worktree: .env.local is the bench)
 *   npx --yes tsx sim/badge-shot.ts
 *
 * 095 lets a league-suspended player be PICKED, because he may play a
 * friendly. The badge is what stops the league-day correction looking like
 * a bug, so it has to say which matches the ban applies to -- and that is a
 * string on a real screen, not a return value. So this signs in as the
 * bench manager, opens his own squad page at phone width and reads the
 * badge out of the rendered page.
 *
 * The session is injected through localStorage exactly as
 * sim/cards-live-shot.ts does it, so the password never leaves
 * .bench-test-account.local.
 *
 * READ-ONLY on the bench: it signs in, looks, and writes nothing. The ban
 * it looks at is whatever is already there -- run it with one in place.
 */
import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { assertBenchHttpUrl, BENCH_REF } from './benchOnly'

const BASE = process.env.E2E_BASE ?? 'http://localhost:3031'
const CHROME = process.env.E2E_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const OUT = '.badge-shot'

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
  if (!URL || !ANON || !EMAIL || !PASSWORD) throw new Error('bench credentials incomplete')
  const ref = assertBenchHttpUrl(URL)

  const host = await fetch(`${BASE}/dev/host`).then((r) => r.text()).catch(() => '')
  if (host.includes('wsqkmdopnqsipteswngx')) throw new Error('the dev server is on PRODUCTION')
  if (!host.includes(BENCH_REF)) throw new Error(`no bench dev server at ${BASE}`)
  say(`server: names the bench at ${BASE}`)

  const anon = createClient(URL, ANON, { auth: { persistSession: false } })
  const { data: s, error } = await anon.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })
  if (error || !s.session) throw new Error(`could not sign in: ${error?.message ?? 'no session'}`)

  mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch({ executablePath: CHROME })
  try {
    const context = await browser.newContext({
      viewport: { width: 392, height: 850 }, deviceScaleFactor: 2, hasTouch: true,
      timezoneId: 'Africa/Lagos',
    })
    await context.addInitScript(([k, v]: string[]) => {
      try { localStorage.setItem(k, v) } catch { /* private window */ }
    }, [`sb-${ref}-auth-token`, JSON.stringify(s.session)])

    const page = await context.newPage()
    await page.goto(`${BASE}/squad`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(2500)

    const text = (await page.evaluate(() => document.body.innerText)) as string
    const badge = /Suspended[^\n]*/.exec(text)?.[0] ?? ''
    say(`   badge on the page: "${badge}"`)
    ok('the squad screen still marks him suspended', badge.startsWith('Suspended'), badge)
    ok('and says it is LEAGUE matches he must miss',
      /more league match(es)?/.test(badge), badge)
    ok('with the reason still on it', /straight.red/i.test(badge), badge)

    await page.screenshot({ path: path.join(OUT, 'squad-badge.png'), fullPage: true })
    say(`   [${path.join(OUT, 'squad-badge.png')}]`)
  } finally {
    await browser.close()
  }

  say()
  if (fail.length) { say(`${pass} passed, ${fail.length} FAILED`); process.exit(1) }
  say(`Every check passed (${pass}).`)
}

main().catch((e: unknown) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
