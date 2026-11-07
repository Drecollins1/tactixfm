/**
 * THE SCREENS, walked by a brand-new manager in a real browser, against the
 * bench -- which now has replace_squad, so the squad write happens for real
 * and the Squad page shows the men it produced.
 *
 * This is the half the API harness cannot see: that the setup form sends him
 * to the dashboard and not to a picker, that the welcome line is the one he
 * reads, that the Squad page lists twenty-five, and that the retired picker's
 * address sends him on instead of 404ing.
 */
import fs from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'

/** the repo root, so this runs the same from anywhere */
const ROOT = join(import.meta.dirname ?? __dirname, '..')

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BASE = 'http://localhost:3012'

const env = Object.fromEntries(
  fs.readFileSync(join(ROOT, '.env.test.local'), 'utf8').split('\n').filter((l) => l.includes('='))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }),
)
const PG = String(env.TEST_PG)
if (PG.includes('wsqkmdopnqsipteswngx')) throw new Error('that is production')
if (!PG.includes('zmbyehqbmvbooxrhxhkw')) throw new Error('not the bench')

const admin = createClient(String(env.TEST_SUPABASE_URL), String(env.TEST_SUPABASE_SECRET_KEY),
  { auth: { autoRefreshToken: false, persistSession: false } })
const pub = createClient(String(env.TEST_SUPABASE_URL), String(env.TEST_SUPABASE_ANON_KEY),
  { auth: { autoRefreshToken: false, persistSession: false } })

const stamp = Date.now().toString(36)
const EMAIL = 'screens-' + stamp + '@example.com'
const PASSWORD = 'bench-' + stamp + '-Nn7!pitch'
const CLUB = 'Screen Rovers ' + stamp.slice(-4)

let failures = 0
const ok = (n: string, pass: boolean, got = '') => {
  console.log('      ' + (pass ? 'PASS' : 'FAIL') + '  ' + n + (pass ? '' : '   -- ' + got))
  if (!pass) failures++
}
const settled = async (p: Page, min = 200) => {
  for (let i = 0; i < 60; i++) {
    const n = Number(await p.evaluate('(document.body.innerText || "").trim().length'))
    if (n >= min) { await p.waitForTimeout(700); return n }
    await p.waitForTimeout(500)
  }
  return Number(await p.evaluate('(document.body.innerText || "").trim().length'))
}
const text = (p: Page) => p.evaluate('(document.body.innerText || "").replace(/[ \\t]+/g, " ").trim()') as Promise<string>
const waitUrl = async (p: Page, re: RegExp, ms = 25_000) => {
  for (let i = 0; i < ms / 300; i++) { if (re.test(p.url())) return true; await p.waitForTimeout(300) }
  return re.test(p.url())
}

const db = new Client({ connectionString: PG })

void (async () => {
  await db.connect()
  let userId = ''
  const browser = await chromium.launch({ executablePath: CHROME, headless: true })

  try {
    console.log('   a brand-new manager, confirmed with his real code')
    const made = await admin.auth.admin.generateLink({
      type: 'signup', email: EMAIL, password: PASSWORD,
      options: { data: { username: 'Screens' + stamp.slice(-4) } },
    })
    if (made.error) throw new Error(made.error.message)
    userId = String(made.data.user?.id ?? '')
    const code = (await db.query<{ t: string }>(
      'select confirmation_token as t from auth.users where email = $1', [EMAIL])).rows[0].t
    // a six-digit code is verified by code; anything else is a link-style
    // token hash, and verifyOtp takes that too
    const v = /^[0-9]{6}$/.test(code)
      ? await pub.auth.verifyOtp({ email: EMAIL, token: code, type: 'signup' })
      : await pub.auth.verifyOtp({ type: 'signup', token_hash: code })
    if (v.error) throw new Error('confirm: ' + v.error.message + ' (token looked like ' + (code.length) + ' chars)')
    ok('his account is confirmed and unused', Boolean(userId))

    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await ctx.newPage()
    const bad: string[] = []
    page.on('console', (m) => { if (m.type() === 'error') bad.push('console: ' + m.text().slice(0, 110)) })
    page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url().replace(BASE, '').slice(0, 70)) })

    console.log('\n   1. HE SIGNS IN AND IS SENT TO NAME HIS CLUB')
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('button:has-text("Sign in")')
    await page.waitForTimeout(1500)
    await page.locator('input[type=email]').pressSequentially(EMAIL, { delay: 8 })
    await page.locator('input[type=password]').pressSequentially(PASSWORD, { delay: 8 })
    await page.click('button:has-text("Sign in")')
    ok('he lands on the setup screen', await waitUrl(page, /\/setup/), page.url())
    await settled(page)
    const setupText = await text(page)
    ok('and is not offered a squad to pick', !/pick|choose your (squad|players)|select your squad/i.test(setupText),
      (setupText.match(/.{0,50}(pick|choose|select).{0,50}/i) ?? [''])[0])

    console.log('\n   2. HE NAMES IT')
    await page.locator('input[type=text]').first().fill(CLUB)
    await page.click('button:has-text("Save my club")')
    ok('he goes straight to his dashboard', await waitUrl(page, /\/dashboard\?welcome=1/, 40_000), page.url())
    ok('and never to a player-selection screen', !/squad\/select/.test(page.url()), page.url())
    await settled(page, 400)

    console.log('\n   3. WHAT HE READS THERE')
    const dash = await text(page)
    ok('"Your squad is ready."', /Your squad is ready/i.test(dash),
      (dash.match(/.{0,60}squad.{0,60}/i) ?? ['no squad line'])[0])
    ok('"Visit Squad to review your players and choose your team."',
      /Visit Squad to review your players and choose your team/i.test(dash),
      (dash.match(/Your squad is ready[\s\S]{0,100}/i) ?? [''])[0])
    ok('and NOT the mid-match waiting line', !/in the middle of a match/i.test(dash),
      (dash.match(/.{0,40}middle of a match.{0,40}/i) ?? [''])[0])
    const links = await page.evaluate(
      '(() => Array.from(document.querySelectorAll(".tx-callout a")).map((a) => a.getAttribute("href")))()',
    ) as string[]
    ok('the word Squad is a link to /squad', links.includes('/squad'), JSON.stringify(links))
    await page.screenshot({ path: join(ROOT, 'onboarding-dashboard.png') })

    console.log('\n   4. THE SQUAD HE WAS GIVEN')
    await page.click('.tx-callout a')
    ok('the link takes him to the squad page', await waitUrl(page, /\/squad(\?|$)/), page.url())
    await settled(page, 400)
    const inDb = await db.query<{ n: number; xi: number; bench: number; res: number }>(
      'select count(*)::int as n,' +
      " count(*) filter (where squad_role = 'Starting XI')::int as xi," +
      " count(*) filter (where squad_role = 'Bench')::int as bench," +
      " count(*) filter (where squad_role = 'Reserve')::int as res" +
      ' from players p join clubs c on c.id = p.club_id where c.claimed_by = $1', [userId])
    const row = inDb.rows[0]
    ok('the database has his twenty-five, 11/7/7', row.n === 25 && row.xi === 11 && row.bench === 7 && row.res === 7,
      JSON.stringify(row))
    const names = await db.query<{ name: string }>(
      'select p.name from players p join clubs c on c.id = p.club_id' +
      " where c.claimed_by = $1 and p.squad_role = 'Starting XI' order by p.name", [userId])
    /**
     * MATCHED ON THE SURNAME, because that is what the page prints. The
     * database holds "B. Adeyemi" and the badge reads "Adeyemi"; the first
     * version of this check looked for the whole string, found none of the
     * eleven, and was wrong about the page rather than the other way round.
     */
    const surname = (n: string) => n.replace(/^[A-Z]\.\s*/, '')
    let shown = ''
    let onScreen = 0
    for (let i = 0; i < 40; i++) {
      shown = await text(page)
      onScreen = names.rows.filter((r) => shown.includes(surname(r.name))).length
      if (onScreen >= 9) break
      await page.waitForTimeout(500)
    }
    ok('and the page is showing the men it gave him', onScreen >= 9,
      onScreen + ' of his 11 starters found on the page')
    ok('and says how many he has and what shape they make',
      /25 players/.test(shown) && /your eleven makes/.test(shown),
      (shown.match(/.{0,40}players.{0,40}/) ?? [''])[0])
    if (onScreen < 9) {
      console.log('      starters in the database: ' + names.rows.slice(0, 4).map((r) => r.name).join(' | '))
      console.log('      what the page says: ' + shown.replace(/\n+/g, ' / ').slice(0, 700))
    }
    ok('with no invitation to pick a squad', !/pick (it|your squad)|choose eighteen|select your squad/i.test(shown),
      (shown.match(/.{0,50}pick.{0,50}/i) ?? [''])[0])

    console.log('\n   5. THE RETIRED PICKER\u2019S ADDRESS')
    await page.goto(BASE + '/squad/select', { waitUntil: 'domcontentloaded' })
    ok('it sends him on to /squad', await waitUrl(page, /\/squad(\?|$)/), page.url())
    await settled(page, 400)
    const after = await text(page)
    ok('and shows a real squad, not an error', after.length > 120 && !/404|not found|something is wrong/i.test(after),
      after.slice(0, 120))

    console.log('\n   6. ERRORS SEEN ANYWHERE ON THE WAY')
    const real = [...new Set(bad)].filter((b) => !/favicon|manifest|sw\.js|_next\/static|\/icon/.test(b))
    if (!real.length) console.log('      none')
    else for (const b of real.slice(0, 8)) console.log('      ' + b)
    ok('no failed requests and no console errors', real.length === 0, JSON.stringify(real.slice(0, 3)))
  } finally {
    await browser.close()
    if (userId) {
      const c = await db.query<{ id: string }>('select id from clubs where claimed_by = $1', [userId])
      for (const row of c.rows) {
        await db.query('delete from players where club_id = $1', [row.id])
        await db.query('update clubs set claimed_by = null, manager_id = null, setup_completed_at = null,' +
          ' squad_selected_at = null, selection_pool = null where id = $1', [row.id])
        await db.query(
          'insert into players (club_id, name, age, position, overall_rating, potential_rating, squad_role)' +
          " select $1, 'Bench ' || g, 24, case when g <= 2 then 'GK' else 'CM' end, 60, 70," +
          "        case when g <= 11 then 'Starting XI' when g <= 18 then 'Bench' else 'Reserve' end" +
          ' from generate_series(1, 25) g', [row.id])
      }
      await db.query('delete from managers where id = $1', [userId])
      await admin.auth.admin.deleteUser(userId).catch(() => undefined)
    }
    const left = await db.query<{ n: number }>(
      "select count(*)::int as n from auth.users where email like 'screens-" + stamp + "%'")
    console.log('\n   test accounts left behind: ' + left.rows[0].n)
    await db.end()
  }

  console.log()
  console.log(failures === 0 ? 'Every check passed.' : failures + ' FAILED.')
  process.exit(failures === 0 ? 0 : 1)
})()
