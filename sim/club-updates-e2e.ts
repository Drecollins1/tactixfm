/**
 * Tactix FM — the announcement reaches Club updates, through the real route
 *
 *   1) start a dev server pointed at the ISOLATED test project (the bench):
 *        npx next dev -p 3178
 *      and check /dev/host says "talking to the bench" before trusting it.
 *   2) npx --yes tsx sim/club-updates-e2e.ts
 *
 * WHY IT EXISTS. Ola, 26 November 2026, looking at his club page: "yeah, it
 * is on the ticker at the top but why is it not in the club update as well?"
 * The answer was that the ticker's announcement is a constant in the
 * component and Club updates is the server's news list -- two different
 * things. This checks the fix: that the same sentence now comes down the
 * real API, at the head of the news, exactly once.
 *
 * THE ONE THING THAT COULD GO WRONG QUIETLY is the other half: the bar has a
 * purple NOTICE turn that carries every `notice-` item, so an announcement
 * the server sends would cross the ticker a second time unless the component
 * filters it out by id. That half cannot be proved from node -- it is a
 * client component with a clock -- so it is proved in the browser at
 * /dev/ticker?case=busy, whose fixture now carries this very item. Both
 * halves are needed before saying it is said once.
 *
 * NOT READ-ONLY. It claims a club for its own manager on the BENCH, which
 * exists to be written to, and refuses to run against anything else.
 */
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import {
  ANNOUNCE_HREF,
  ANNOUNCE_ID,
  ANNOUNCE_TEXT,
  ANNOUNCE_UNTIL,
  announcementLive,
} from '../lib/announcement'

const BASE = process.env.E2E_BASE ?? 'http://localhost:3178'
const EMAIL = 'tactix-clubupdates@example.invalid'
const PASSWORD = 'clubupdates-e2e-' + 'Nn7!pitch'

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

const URL_ = env.TEST_SUPABASE_URL
const SECRET = env.TEST_SUPABASE_SECRET_KEY
const ANON = env.TEST_SUPABASE_ANON_KEY
if (!URL_ || !SECRET || !ANON) throw new Error('.env.test.local is missing the TEST_ keys')
if (URL_.includes('wsqkmdopnqsipteswngx')) throw new Error('That is production. Refusing.')
if (!URL_.includes('zmbyehqbmvbooxrhxhkw')) {
  throw new Error(`TEST_SUPABASE_URL does not name the bench: ${URL_}`)
}

const admin = createClient(URL_, SECRET, { auth: { persistSession: false } })

interface NewsItem {
  id: string
  kind: string
  at: string | null
  text: string
  clubId: string | null
  mine: boolean
}

async function main() {
  say(`THE ANNOUNCEMENT IN CLUB UPDATES   ${new Date().toISOString()}`)
  say(`   server   ${BASE}`)
  say(`   project  ${URL_}`)

  rule('0. THE SERVER ANSWERS, AND IT IS THE BENCH')
  const ping = await fetch(`${BASE}/api/dashboard`).then((r) => r.status).catch(() => 0)
  if (!ok('the dev server answers', ping > 0, 'no server on that port')) {
    say('   start it first -- see the header of this file')
    process.exit(1)
  }
  ok('an unauthenticated call is refused', ping === 401, `got ${ping}`)

  rule('1. THE CONSTANTS ARE COHERENT')
  ok('there is one id, and it reads as a notice',
    ANNOUNCE_ID.startsWith('notice-'), ANNOUNCE_ID)
  ok('the link goes to the prize section, not the top of the guide',
    ANNOUNCE_HREF === '/guide#prizes', ANNOUNCE_HREF)
  ok('the cutoff is in the future, so it is still being said',
    announcementLive(), new Date(ANNOUNCE_UNTIL).toISOString())
  ok('it stops by itself at the cutoff',
    !announcementLive(ANNOUNCE_UNTIL) && !announcementLive(ANNOUNCE_UNTIL + 1),
    'announcementLive is still true at or past the cutoff')
  ok('and it was being said the millisecond before',
    announcementLive(ANNOUNCE_UNTIL - 1))

  rule('2. A MANAGER OF OUR OWN, WITH A CLUB')
  const { data: users } = await admin.auth.admin.listUsers()
  let user = users?.users?.find((u) => u.email === EMAIL) ?? null
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({
      email: EMAIL, password: PASSWORD, email_confirm: true,
    })
    if (error) throw new Error(`could not make the test manager: ${error.message}`)
    user = data.user
  } else {
    await admin.auth.admin.updateUserById(user.id, { password: PASSWORD })
  }
  say(`   manager  ${user!.id}`)

  /* the route refuses an auth user with no managers row ("Your account has
     no manager record"), which is what /api/me writes on first sign-in */
  const { data: had } = await admin.from('managers')
    .select('id').eq('id', user!.id).maybeSingle()
  if (!had) {
    const { error } = await admin.from('managers').insert({
      id: user!.id, email: EMAIL, username: 'clubupdates-e2e',
    })
    if (error) throw new Error(`could not make the manager record: ${error.message}`)
  }
  ok('the manager has a record behind the account', true)

  /* the route looks the club up with maybeSingle, so two clubs is not two
     clubs, it is none at all -- leave nothing behind from an earlier run */
  await admin.from('clubs').update({ claimed_by: null }).eq('claimed_by', user!.id)

  const { data: clubRows } = await admin.from('clubs')
    .select('id, name, claimed_by').is('claimed_by', null).order('id').limit(1)
  const club = clubRows?.[0] as { id: string; name: string } | undefined
  if (!ok('an unclaimed bench club to take', Boolean(club))) process.exit(1)
  await admin.from('clubs').update({
    claimed_by: user!.id,
    setup_completed_at: new Date().toISOString(),
  }).eq('id', club!.id)
  say(`   club     ${club!.name}`)

  rule('3. THE REAL ROUTE, WITH A REAL SESSION')
  const anon = createClient(URL_, ANON, { auth: { persistSession: false } })
  const { data: session, error: signIn } = await anon.auth.signInWithPassword({
    email: EMAIL, password: PASSWORD,
  })
  if (!ok('signed in', Boolean(session?.session), signIn?.message ?? '')) process.exit(1)

  const res = await fetch(`${BASE}/api/dashboard`, {
    headers: { authorization: `Bearer ${session!.session!.access_token}` },
  })
  const body = await res.json() as { ok?: boolean; news?: NewsItem[]; error?: string }
  if (!ok('the club page loads', res.status === 200 && body.ok !== false,
    `${res.status} ${body.error ?? ''}`)) process.exit(1)

  const news = body.news ?? []
  say(`   news     ${news.length} item(s)`)
  for (const n of news.slice(0, 3)) say(`            [${n.kind}] ${n.text.slice(0, 68)}`)

  rule('4. THE ANNOUNCEMENT IS THERE, ONCE, AT THE HEAD')
  const mine = news.filter((n) => n.id === ANNOUNCE_ID)
  ok('it is in the news the club page is given', mine.length > 0)
  ok('exactly once -- not two copies of the same sentence',
    mine.length === 1, `${mine.length} copies`)
  ok('at the head, so it survives the card showing only two',
    news[0]?.id === ANNOUNCE_ID, `first is ${news[0]?.id ?? '(none)'}`)
  ok('the words are the ones in lib/announcement.ts, to the letter',
    mine[0]?.text === ANNOUNCE_TEXT, JSON.stringify(mine[0]?.text ?? null))
  ok("it is a notice, so it gets the notice dot rather than a signing's",
    mine[0]?.kind === 'notice', String(mine[0]?.kind))
  ok('and it is marked as his, so the card gives it the bright line',
    mine[0]?.mine === true, String(mine[0]?.mine))

  rule('5. NOTHING ELSE WAS PUSHED OUT OF THE WAY THAT SHOULD NOT BE')
  const others = news.filter((n) => n.id !== ANNOUNCE_ID)
  ok('the rest of the news is still there behind it',
    others.length === news.length - 1, `${others.length} of ${news.length}`)
  ok('no other item borrowed this id',
    news.filter((n) => n.text === ANNOUNCE_TEXT).length === 1)

  say()
  say(fail === 0
    ? `ALL CHECKS PASSED. The other half -- that the ticker says it ONCE and `
      + `not three times -- is proved in the browser at /dev/ticker?case=busy.`
    : `${fail} CHECK(S) FAILED.`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
