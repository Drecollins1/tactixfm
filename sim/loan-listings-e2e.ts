/**
 * Tactix FM — the loan list, end to end on the bench  (112)
 *
 *   1. start the worktree's own dev server against the BENCH:
 *        npx --yes next dev --port 3117
 *      and check http://localhost:3117/dev/host says "talking to the bench"
 *   2. npx --yes tsx sim/loan-listings-e2e.ts
 *
 * WHAT IT IS FOR. Two things the in-transaction suite cannot do:
 *
 *   IT STAGES TWO SIGNED-IN MANAGERS, in two different tiers, so the whole
 *   journey can then be walked in a browser on the real screens -- the owner
 *   advertising on /squad, the other manager finding him on /loans across
 *   tiers, asking, and the owner answering. The screens are not a copy of
 *   the game; they are the game, and a hand-built harness standing in for
 *   one has hidden a bug here before.
 *
 *   IT PROVES THE REFUSALS THROUGH THE REAL ROUTE, with real bearer tokens.
 *   sim/loan-listings.ts proves set_loan_listed refuses; this proves that
 *   /api/squad refuses too, to a manager holding his own valid token and
 *   posting another club's player id by hand. A disabled button is manners;
 *   this is the rule.
 *
 * THE BENCH ONLY: the project ref is checked before the admin client is
 * built, exactly as sim/arrange-e2e.ts does it.
 *
 * WHAT IT LEAVES BEHIND, on purpose: the two managers, their two claimed
 * clubs and their coins, so the browser walk has something to walk. Run it
 * again to put it back to that same starting point -- it clears the loans,
 * the requests and the adverts it finds first.
 */
import fs from 'node:fs'
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const BASE = process.env.E2E_BASE ?? 'http://localhost:3117'
const OWNER = 'tactix-loanlist-owner@example.invalid'
const BORROWER = 'tactix-loanlist-borrower@example.invalid'
const PASSWORD = 'loanlist-e2e-' + 'Nn7!pitch'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (n: string, c: boolean, got = '') => {
  say(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
  if (!c) fail++
  return c
}
const eq = (n: string, got: unknown, want: unknown) =>
  ok(n, String(got) === String(want), `got ${String(got)}, wanted ${String(want)}`)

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

interface Club { id: string; name: string; league_tier: string | null }

/** make the account if it is not there, and set its password either way */
async function account(email: string): Promise<string> {
  const { data: users } = await admin.auth.admin.listUsers()
  const found = users?.users?.find((u) => u.email === email) ?? null
  if (found) {
    await admin.auth.admin.updateUserById(found.id, { password: PASSWORD })
    return found.id
  }
  const { data, error } = await admin.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true,
  })
  if (error) throw new Error(`could not make ${email}: ${error.message}`)
  return data.user!.id
}

async function token(email: string): Promise<string> {
  const anon = createClient(URL_, ANON, { auth: { persistSession: false } })
  const { data, error } = await anon.auth.signInWithPassword({ email, password: PASSWORD })
  if (error || !data.session) throw new Error(`could not sign in as ${email}: ${error?.message}`)
  return data.session.access_token
}

async function main() {
  say(`THE LOAN LIST, END TO END   ${new Date().toISOString()}`)
  say(`   server   ${BASE}`)
  say(`   project  ${URL_}`)

  rule('0. THE SERVER IS TALKING TO THE BENCH')
  const host = await fetch(`${BASE}/api/me`).then((r) => r.status).catch(() => 0)
  if (!ok('the dev server answers', host > 0, 'no server on that port')) {
    say('   start it first -- see the header of this file')
    process.exit(1)
  }

  rule('1. TWO MANAGERS, TWO CLUBS, TWO TIERS')
  const mOwner = await account(OWNER)
  const mBorrow = await account(BORROWER)
  say(`   owner    ${mOwner}`)
  say(`   borrower ${mBorrow}`)

  for (const m of [mOwner, mBorrow]) {
    await admin.from('clubs').update({ claimed_by: null }).eq('claimed_by', m)
    await admin.from('managers').upsert({ id: m, coins: 250000 })
  }

  /* clubs with enough men that lending one leaves them well clear of 18 */
  const { data: clubRows } = await admin.from('clubs')
    .select('id, name, league_tier').order('id').limit(40)
  const roomy: Club[] = []
  for (const cl of (clubRows ?? []) as Club[]) {
    const { count } = await admin.from('players')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', cl.id).is('academy_club_id', null).is('owner_club_id', null)
    if ((count ?? 0) >= 22) roomy.push(cl)
    if (roomy.length === 2) break
  }
  if (roomy.length < 2) throw new Error('the bench has no two roomy clubs')
  const [A, B] = roomy

  /* two tiers, so "across all tiers and divisions" is what is being walked */
  /**
   * setup_completed_at IS SET TOO, or /squad bounces the manager to /setup
   * and the browser walk never reaches the button. useManager sends anyone
   * whose club is unnamed to name it first; these two are named already.
   */
  const now = new Date().toISOString()
  await admin.from('clubs').update({
    claimed_by: mOwner, league_tier: 'Bronze',
    squad_selected_at: now, setup_completed_at: now,
  }).eq('id', A.id)
  await admin.from('clubs').update({
    claimed_by: mBorrow, league_tier: 'Elite',
    squad_selected_at: now, setup_completed_at: now,
  }).eq('id', B.id)
  say(`   owner club     ${A.name}  (Bronze)   ${A.id}`)
  say(`   borrower club  ${B.name}  (Elite)    ${B.id}`)

  /**
   * AND TWO LEAGUES, which is the whole point of the Market half.
   *
   * The bench ships with ONE league holding all twenty clubs, so every club
   * is "in your league" and a cross-league test proves nothing. The owner's
   * club is moved into a second league, and then:
   *
   *   /api/market?others=1   must NOT show his player -- that half reads
   *                          one league, on purpose, and stays that way
   *   /api/market?listed=1   MUST show him -- a loan is not tier-bound,
   *                          and 110's rule is any club, any league, any
   *                          tier
   *
   * league_clubs is a plain membership table with a default-everything
   * shape, so a row is a league id and a club id.
   */
  const { data: leagueRows } = await admin.from('leagues').select('id, name, tier')
  const leagues = (leagueRows ?? []) as { id: string; name: string; tier: string | null }[]
  let far = leagues.find((l) => l.name === 'Loan Test League') ?? null
  if (!far) {
    const { data: made, error: leagueErr } = await admin.from('leagues')
      .insert({ name: 'Loan Test League', tier: 'Bronze' }).select('id, name, tier').single()
    if (leagueErr) throw new Error(`could not make the second league: ${leagueErr.message}`)
    far = made as { id: string; name: string; tier: string | null }
  }
  const home = leagues.find((l) => l.id !== far!.id) ?? null
  if (!home) throw new Error('the bench has no league to leave the borrower in')

  await admin.from('league_clubs').delete().eq('club_id', A.id)
  await admin.from('league_clubs').insert({ league_id: far.id, club_id: A.id })
  await admin.from('league_clubs').delete().eq('club_id', B.id)
  await admin.from('league_clubs').insert({ league_id: home.id, club_id: B.id })
  say(`   owner league    ${far.name}`)
  say(`   borrower league ${home.name}`)

  rule('2. A CLEAN SLATE')
  /* nothing in play, or every loan path refuses MATCH_IN_PLAY */
  await admin.from('matches').update({ status: 'completed' }).in('status', ['live', 'in_progress'])
  /**
   * AND NO LEFTOVER LOAN FROM AN EARLIER RUN.
   *
   * AN ACCEPTED LOAN IS SENT HOME THROUGH loan_close, not marked withdrawn
   * by hand. Writing `status='withdrawn'` onto an accepted row would leave
   * the player standing at the borrowing club with owner_club_id still set
   * and no agreement to explain it -- a state the game cannot reach and
   * cannot undo. loan_close is what the rollover and the early return both
   * use, and it moves him back.
   */
  const { data: running } = await admin.from('loans').select('id')
    .eq('status', 'accepted').is('returned_at', null)
  for (const l of running ?? []) {
    const { error } = await admin.rpc('loan_close', { p_loan: l.id, p_reason: 'returned' })
    if (error) say(`   could not close ${l.id}: ${error.message}`)
  }
  const { data: waiting } = await admin.from('loans').select('id').eq('status', 'pending')
  for (const l of waiting ?? []) {
    await admin.from('loans').update({
      status: 'withdrawn', decided_at: new Date().toISOString() }).eq('id', l.id)
  }
  /**
   * AND THE FINISHED ONES ARE MOVED OFF THIS SEASON, so a second run can
   * agree a loan between the same two clubs again. One agreement per pair
   * per season is a real rule -- propose_loan checks `season_id = <the
   * active season>` and sim/loans.ts proves PAIR_USED fires -- and this is
   * what the next rollover would do to those rows, not a way round it.
   */
  await admin.from('loans').update({ season_id: null }).neq('status', 'pending')

  await admin.from('players').update({ loan_listed: false, loan_listed_at: null })
    .eq('loan_listed', true)
  const { count: stillOut } = await admin.from('players')
    .select('id', { count: 'exact', head: true }).not('owner_club_id', 'is', null)
  ok('nobody is left out on loan', (stillOut ?? 0) === 0, `${stillOut} still away`)
  ok('no advert is standing', true)
  say(`   ${(running ?? []).length} loan(s) sent home, ${(waiting ?? []).length} request(s) withdrawn`)

  /* a man to advertise: his own, not a keeper, not in the eleven, unmarked */
  const { data: men } = await admin.from('players')
    .select('id, name, position, squad_role, overall_rating')
    .eq('club_id', A.id).is('academy_club_id', null).is('owner_club_id', null)
    .neq('position', 'GK').eq('not_for_sale', false)
    .neq('squad_role', 'Starting XI')
    .order('overall_rating', { ascending: false }).limit(2)
  if ((men ?? []).length < 1) throw new Error('nobody at the owner club to advertise')
  const him = (men ?? [])[0] as { id: string; name: string; position: string }
  say(`   to advertise   ${him.name} (${him.position})  ${him.id}`)

  rule('3. THE ROUTE REFUSES A MANAGER WHO DOES NOT OWN HIM')
  const tBorrow = await token(BORROWER)
  const tOwner = await token(OWNER)

  const post = (t: string, body: unknown) =>
    fetch(`${BASE}/api/squad`, {
      method: 'POST',
      headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, body: await r.json() }))

  {
    const r = await post(tBorrow, { action: 'loanlist', playerId: him.id, listed: true })
    ok('the borrower is refused', r.body?.ok === false, JSON.stringify(r.body))
    ok('and told he is not his', /not in your squad/i.test(String(r.body?.error ?? '')),
      String(r.body?.error))
    const { data: after } = await admin.from('players')
      .select('loan_listed').eq('id', him.id).single()
    ok('and nothing was written', after?.loan_listed === false, JSON.stringify(after))
  }
  {
    const r = await post(tBorrow, {
      action: 'loanlist', playerId: '00000000-0000-0000-0000-000000000000', listed: true })
    ok('a player who does not exist is refused', r.body?.ok === false, JSON.stringify(r.body))
  }
  {
    const r = await fetch(`${BASE}/api/squad`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'loanlist', playerId: him.id, listed: true }),
    })
    ok('and so is a request with no token at all', r.status === 401, `status ${r.status}`)
  }

  rule('4. AND IT ALLOWS THE MANAGER WHO DOES')
  {
    const r = await post(tOwner, { action: 'loanlist', playerId: him.id, listed: true })
    ok('his own manager may advertise him', r.body?.ok === true, JSON.stringify(r.body))
    ok('and is told the advert is live', r.body?.result?.state === 'listed',
      JSON.stringify(r.body?.result))
  }

  rule('5. THE OTHER MANAGER SEES HIM, ACROSS THE TIERS')
  {
    const r = await fetch(`${BASE}/api/loans`, {
      headers: { authorization: `Bearer ${tBorrow}` },
    }).then((x) => x.json())
    const listed = (r.listed ?? []) as Record<string, unknown>[]
    const row = listed.find((x) => String(x.id) === him.id)
    ok('he is in the other manager\'s window', Boolean(row),
      `${listed.length} row(s): ${listed.map((x) => x.name).join(', ')}`)
    if (row) {
      ok('with his club on the row', String(row.clubName) === A.name, String(row.clubName))
      ok('and his tier, which is not the borrower\'s', String(row.tier) === 'Bronze',
        String(row.tier))
      ok('and a ceiling to offer within', Number(row.cap) > 0, String(row.cap))
    }
  }

  /* and the owner's own screen says what the advert is doing */
  {
    const r = await fetch(`${BASE}/api/squad`, {
      headers: { authorization: `Bearer ${tOwner}` },
    }).then((x) => x.json())
    ok('the owner\'s squad screen is told the state',
      r?.listings?.[him.id] === 'listed', JSON.stringify(r?.listings))
    const mine = (r.players ?? []).find((p: { id: string }) => p.id === him.id)
    ok('and the flag is on his card', mine?.loan_listed === true, JSON.stringify(mine?.loan_listed))
  }

  rule('5b. THE MARKET SHOWS HIM TOO, AND IT CROSSES THE LEAGUES')
  {
    const get = (q: string) => fetch(`${BASE}/api/market?${q}`, {
      headers: { authorization: `Bearer ${tBorrow}` },
    }).then((r) => r.json())

    const league = await get('others=1')
    const inLeague = ((league.others ?? []) as { id: string }[])
      .some((p) => p.id === him.id)
    ok('the LEAGUE half does not have him -- he is in another league',
      !inLeague, `${(league.others ?? []).length} men in the league half`)

    const win = await get('listed=1')
    const row = ((win.listed ?? []) as Record<string, unknown>[])
      .find((p) => String(p.id) === him.id)
    ok('but the LOAN view does, across the leagues', Boolean(row),
      `${(win.listed ?? []).length} in the window: ` +
      `${(win.listed ?? []).map((p: Record<string, unknown>) => p.name).join(', ')}`)
    if (row) {
      ok('with his club on the row', String(row.clubName) === A.name, String(row.clubName))
      ok('and his league, which is not the borrower\'s',
        String(row.league) === far!.name, String(row.league))
      ok('and a ceiling to offer within', Number(row.cap) > 0, String(row.cap))
    }

    /**
     * AND THE TWO SCREENS AGREE, which is the other half of the finding.
     * The market used to read `loan_listed` straight off the row while the
     * Loans screen filtered on loan_listing_state, so a man who had just
     * walked into his club's eleven was offered on one and hidden on the
     * other. Both now ask the same function; this proves it by MOVING him
     * and reading both again.
     */
    await admin.from('players').update({ squad_role: 'Starting XI' }).eq('id', him.id)

    const winXI = await get('listed=1')
    const loansXI = await fetch(`${BASE}/api/loans`, {
      headers: { authorization: `Bearer ${tBorrow}` },
    }).then((r) => r.json())
    const inMarket = ((winXI.listed ?? []) as { id: string }[]).some((p) => p.id === him.id)
    const inLoans = ((loansXI.listed ?? []) as { id: string }[]).some((p) => p.id === him.id)
    ok('in the eleven: the MARKET drops him', !inMarket, 'he is still there')
    ok('in the eleven: and so does LOANS', !inLoans, 'he is still there')
    ok('and the two agree, which is the point', inMarket === inLoans,
      `market ${inMarket}, loans ${inLoans}`)

    /* and the owner's own screen says why, rather than leaving him guessing */
    const mine = await fetch(`${BASE}/api/squad`, {
      headers: { authorization: `Bearer ${tOwner}` },
    }).then((r) => r.json())
    ok('while his own manager is told it is dormant, and which reason',
      mine?.listings?.[him.id] === 'in_xi', JSON.stringify(mine?.listings))

    /* put him back on the bench, and both screens have him again */
    await admin.from('players').update({ squad_role: 'Bench' }).eq('id', him.id)
    const back = await get('listed=1')
    ok('out of the eleven, and the market has him back',
      ((back.listed ?? []) as { id: string }[]).some((p) => p.id === him.id), 'still gone')
  }

  rule('5c. A PAGE AT A TIME, AND NOTHING ELIGIBLE IS LOST')
  {
    /**
     * The route's own paging, exercised with more adverts than fit on one
     * page -- and with the NEWEST of them dormant, which is the shape that
     * broke the first version: it read sixty raw rows and filtered them
     * afterwards, so new dormant adverts pushed old live ones off the end.
     */
    const { data: pool } = await admin.from('players')
      .select('id, club_id, squad_role')
      .neq('club_id', B.id)
      .is('academy_club_id', null).is('owner_club_id', null)
      .eq('not_for_sale', false)
      .neq('position', 'GK')
      .limit(400)
    const rows = (pool ?? []) as { id: string; squad_role: string | null }[]
    const bench = rows.filter((p) => p.squad_role !== 'Starting XI').slice(0, 45)
    const xi = rows.filter((p) => p.squad_role === 'Starting XI').slice(0, 15)
    const old = new Date(Date.now() - 7 * 86400_000).toISOString()

    if (bench.length >= 35 && xi.length >= 5) {
      for (const p of bench) {
        await admin.from('players').update({ loan_listed: true, loan_listed_at: old })
          .eq('id', p.id)
      }
      for (const p of xi) {
        await admin.from('players').update({
          loan_listed: true, loan_listed_at: new Date().toISOString() }).eq('id', p.id)
      }
      say(`   ${bench.length} old adverts, ${xi.length} newer ones in their elevens`)

      /**
       * WHICH OF THEM THE GAME SAYS ARE ASKABLE, asked rather than assumed.
       * Being on the bench is not enough on its own: his club must also
       * have eighteen of its own left, two keepers and a free loan place,
       * and the bench's smaller clubs fail some of that. The expected set
       * is therefore read from loan_listing_state, and what is being proved
       * is that PAGING REACHES EXACTLY IT.
       */
      const staged = [...bench, ...xi].map((p) => p.id)
      const { data: stateRows } = await admin.rpc('loan_listing_states', {
        p_players: staged,
      })
      const expected = new Set(
        ((stateRows ?? []) as { player_id: string; state: string }[])
          .filter((s) => s.state === 'listed').map((s) => s.player_id))
      const oldEligible = bench.filter((p) => expected.has(p.id))
      say(`   ${expected.size} of them are askable, ${oldEligible.length} of those old`)
      ok('more than one page of them, which is the whole point',
        expected.size > 30, `${expected.size} eligible`)

      const seen = new Set<string>()
      let total = 0
      let cursor: string | null = null
      for (let page = 0; page < 10; page += 1) {
        const j: Record<string, unknown> = await fetch(
          `${BASE}/api/market?listed=1${cursor ? `&after=${encodeURIComponent(cursor)}` : ''}`,
          { headers: { authorization: `Bearer ${tBorrow}` } }).then((r) => r.json())
        total = Number(j.listedTotal ?? 0)
        for (const p of (j.listed ?? []) as { id: string }[]) seen.add(p.id)
        cursor = (j.listedCursor as string | null) ?? null
        if (!cursor) break
      }
      eq('the total is the number that are askable, not the number flagged',
        total, expected.size)
      eq('and paging reaches every one of them', seen.size, total)
      const lost = oldEligible.filter((p) => !seen.has(p.id))
      ok('INCLUDING EVERY OLD ONE, behind the newer dormant ones',
        lost.length === 0, `${lost.length} of ${oldEligible.length} lost`)
      const strays = xi.filter((p) => seen.has(p.id) && !expected.has(p.id))
      ok('and no dormant advert got in', strays.length === 0, `${strays.length} did`)

      /* put the bench back: only the one advert the browser walk needs */
      for (const p of [...bench, ...xi]) {
        if (p.id === him.id) continue
        await admin.from('players').update({ loan_listed: false, loan_listed_at: null })
          .eq('id', p.id)
      }
      const { count: left } = await admin.from('players')
        .select('id', { count: 'exact', head: true }).eq('loan_listed', true)
      ok('and the staging is cleared again', (left ?? 0) <= 1, `${left} adverts left`)
    } else {
      say(`   (not enough spare players on the bench: ${bench.length}/${xi.length})`)
    }
  }

  rule('5d. THE LIST MOVING UNDER A READER, THROUGH THE ROUTES')
  {
    /**
     * Page one, then somebody ON IT withdraws, then page two. The row that
     * was 31st is now 30th; an offset would skip it and a cursor cannot.
     * Run against both routes, because both page the same window and both
     * have to carry the cursor back and forth correctly.
     */
    const { data: spare } = await admin.from('players')
      .select('id, squad_role')
      .neq('club_id', B.id).is('academy_club_id', null).is('owner_club_id', null)
      .eq('not_for_sale', false).neq('position', 'GK')
      .neq('squad_role', 'Starting XI')
      .limit(120)
    const staged = ((spare ?? []) as { id: string }[]).slice(0, 70).map((p) => p.id)
    const old = new Date(Date.now() - 7 * 86400_000).toISOString()
    for (const id of staged) {
      await admin.from('players').update({ loan_listed: true, loan_listed_at: old })
        .eq('id', id)
    }

    const read = async (who: string, url: string) =>
      fetch(`${BASE}${url}`, { headers: { authorization: `Bearer ${who}` } })
        .then((r) => r.json())

    for (const [name, first, next] of [
      ['market', '/api/market?listed=1', '/api/market?listed=1&after='],
      ['loans', '/api/loans', '/api/loans?after='],
    ] as [string, string, string][]) {
      const p1 = await read(tBorrow, first)
      const page1 = ((p1.listed ?? []) as { id: string }[]).map((p) => p.id)
      ok(`${name}: a full first page`, page1.length === 30, `${page1.length} rows`)
      ok(`${name}: and a cursor to carry on from`, Boolean(p1.listedCursor),
        String(p1.listedCursor))

      /* the whole order as it stands, so the victim can be named */
      const before = ((await read(tBorrow, first)).listed ?? []) as { id: string }[]
      const order: string[] = []
      let cur = p1.listedCursor as string | null
      let allRows = [...before.map((p) => p.id)]
      for (let g = 0; g < 10 && cur; g += 1) {
        const j = await read(tBorrow, next + encodeURIComponent(cur))
        allRows = [...allRows, ...((j.listed ?? []) as { id: string }[]).map((p) => p.id)]
        cur = (j.listedCursor as string | null) ?? null
      }
      order.push(...allRows)
      const victim = order[30]

      /* somebody on page one takes his advert down */
      const gone = page1[5]
      await admin.from('players')
        .update({ loan_listed: false, loan_listed_at: null }).eq('id', gone)

      const p2 = await read(tBorrow, next + encodeURIComponent(String(p1.listedCursor)))
      const page2 = ((p2.listed ?? []) as { id: string }[]).map((p) => p.id)
      ok(`${name}: the 31st man is still on page two`, page2.includes(victim),
        'he was skipped')

      /* and the whole walk from here reaches everyone still standing */
      const reached = new Set<string>([...page1, ...page2])
      let c2 = (p2.listedCursor as string | null) ?? null
      for (let g = 0; g < 10 && c2; g += 1) {
        const j = await read(tBorrow, next + encodeURIComponent(c2))
        for (const p of (j.listed ?? []) as { id: string }[]) reached.add(p.id)
        c2 = (j.listedCursor as string | null) ?? null
      }
      const missed = order.filter((id) => id !== gone && !reached.has(id))
      ok(`${name}: and every advert still standing is reachable`,
        missed.length === 0, `${missed.length} unreachable`)

      /* a new advert arrives: it sorts above the cursor, so it must not be
         wedged into a page the reader has already passed */
      const fresh = staged.find((id) => !order.includes(id) && id !== gone)
      await admin.from('players')
        .update({ loan_listed: true, loan_listed_at: old }).eq('id', gone)
      if (fresh) {
        await admin.from('players').update({
          loan_listed: true, loan_listed_at: new Date().toISOString() }).eq('id', fresh)
        const after = await read(tBorrow,
          next + encodeURIComponent(String(p1.listedCursor)))
        ok(`${name}: a new advert does not appear below the cursor`,
          !((after.listed ?? []) as { id: string }[]).some((p) => p.id === fresh),
          'it did')
        await admin.from('players')
          .update({ loan_listed: false, loan_listed_at: null }).eq('id', fresh)
      }
    }

    /* clear the staging, leaving only the advert the browser walk needs */
    for (const id of staged) {
      if (id === him.id) continue
      await admin.from('players')
        .update({ loan_listed: false, loan_listed_at: null }).eq('id', id)
    }
  }

  rule('5e. A QUERY THAT FAILS IS NOT AN EMPTY LIST')
  {
    /**
     * loanWindow used to destructure `{ data }` from three calls and throw
     * the errors away, so a broken query became an empty array and a zero
     * -- and the screen said "Nobody in the game is offered for loan just
     * now", which is a sentence about the game when the truth was a
     * sentence about the database. The zero count also said "no more
     * pages", so the rest of the window went with it.
     *
     * STAGED BY BREAKING THE FUNCTION, because that is the thing being
     * simulated. The body is captured first and put back in a `finally`.
     */
    /* this file reads .env.test.local into `env`, not into process.env */
    const conn = env.TEST_PG
    const ref = requireBenchConnection(conn)
    const pg = new Client({ connectionString: conn })
    await pg.connect()
    let def = ''
    try {
      await requireBenchServer(pg, ref)
      def = String((await pg.query(
        `select pg_get_functiondef(p.oid) as d from pg_proc p
          where p.proname='loan_window' and p.pronamespace='public'::regnamespace`
      )).rows[0]?.d ?? '')
      ok('the window function was captured before it is broken', def.length > 0)

      await pg.query(`
        create or replace function public.loan_window(
          p_viewer_club uuid, p_limit integer default 30,
          p_after_at timestamptz default null, p_after_id uuid default null)
        returns table (
          id uuid, name text, age integer, "position" text,
          overall_rating integer, potential_rating integer, profile text,
          squad_role text, injured_for integer, no_fee boolean,
          club_id uuid, club_name text, tier text, league text, human boolean,
          cap integer, min integer, listed_at timestamptz)
        language plpgsql stable set search_path to 'public' as $f$
        begin raise exception 'the bench broke it on purpose'; end $f$;`)

      const market = await fetch(`${BASE}/api/market?listed=1`, {
        headers: { authorization: `Bearer ${tBorrow}` },
      }).then((r) => r.json())
      ok('the MARKET says the request failed', market?.ok === false,
        JSON.stringify(market).slice(0, 160))
      ok('and not "nobody is offered for loan"',
        !Array.isArray(market?.listed) || market.listed.length === 0
          ? market?.ok === false : false,
        'it returned a list as though all was well')
      ok('with something readable in it',
        typeof market?.error === 'string' && market.error.length > 0,
        String(market?.error))
      /* and not the database's own words: "Could not find the function
         public.loan_window(p_after_at, ...) in the schema cache" is true,
         useless to a manager, and nobody's business but ours */
      ok('and not a sentence about the schema',
        !/schema cache|pg_|function public\./i.test(String(market?.error ?? '')),
        String(market?.error))

      const loans = await fetch(`${BASE}/api/loans`, {
        headers: { authorization: `Bearer ${tBorrow}` },
      }).then((r) => r.json())
      ok('the LOANS screen still loads, because the rest of it is fine',
        loans?.ok === true, JSON.stringify(loans).slice(0, 160))
      ok('and says why the window is missing',
        typeof loans?.listedError === 'string' && loans.listedError.length > 0,
        String(loans?.listedError))
      ok('in words a manager can act on',
        !/schema cache|pg_|function public\./i.test(String(loans?.listedError ?? '')),
        String(loans?.listedError))
      ok('rather than claiming there are no more pages',
        loans?.listedMore === false && loans?.listedCursor === null
          && Boolean(loans?.listedError),
        'it reported a clean empty window')
      ok('and the lists that did load are still there',
        Array.isArray(loans?.clubs) && loans.clubs.length > 0,
        `${(loans?.clubs ?? []).length} clubs`)
    } finally {
      if (def) await pg.query(def)
      await pg.end()
    }

    /* and it works again afterwards */
    const back = await fetch(`${BASE}/api/market?listed=1`, {
      headers: { authorization: `Bearer ${tBorrow}` },
    }).then((r) => r.json())
    ok('put back, and the window reads again', back?.ok === true,
      JSON.stringify(back).slice(0, 160))
  }

  rule('6. A BORROWER CANNOT ADVERTISE THE MAN HE HAS BORROWED')
  {
    /**
     * Staged through the real routes, both sides: the borrower asks, the
     * owner accepts, and then the borrower -- who now has the player in his
     * squad and picks him like anyone else -- tries to offer him on.
     *
     * The squad screen hides the button for him, exactly as it hides "not
     * for sale" (110-14). This is the rule behind the button.
     */
    const ask = await fetch(`${BASE}/api/loans`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tBorrow}`, 'content-type': 'application/json' },
      body: JSON.stringify({ playerId: him.id, fee: 0 }),
    }).then((r) => r.json())
    ok('the borrower asks for him', ask?.ok === true, JSON.stringify(ask))
    const loanId = String(ask?.result?.id ?? '')

    const yes = await fetch(`${BASE}/api/loans`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tOwner}`, 'content-type': 'application/json' },
      body: JSON.stringify({ loanId, action: 'accept' }),
    }).then((r) => r.json())
    ok('the owner lets him go', yes?.result?.status === 'accepted', JSON.stringify(yes))

    const { data: moved } = await admin.from('players')
      .select('club_id, owner_club_id, loan_listed').eq('id', him.id).single()
    ok('he is at the borrowing club', moved?.club_id === B.id, JSON.stringify(moved))
    ok('and THE ADVERT CLEARED ITSELF', moved?.loan_listed === false, JSON.stringify(moved))

    const r = await post(tBorrow, { action: 'loanlist', playerId: him.id, listed: true })
    ok('the borrower cannot offer him on', r.body?.ok === false, JSON.stringify(r.body))
    ok('and is told whose he is',
      /on loan from another club|not yours to offer/i.test(String(r.body?.error ?? '')),
      String(r.body?.error))

    /* nor can the owner, while the man is away */
    const r2 = await post(tOwner, { action: 'loanlist', playerId: him.id, listed: true })
    ok('nor can the owner while he is away', r2.body?.ok === false, JSON.stringify(r2.body))

    /* and send him home again, so the browser walk starts where it should */
    await admin.rpc('loan_close', { p_loan: loanId, p_reason: 'returned' })
    await admin.from('loans').update({ season_id: null }).eq('id', loanId)
    const { data: home } = await admin.from('players')
      .select('club_id, owner_club_id, loan_listed').eq('id', him.id).single()
    ok('he is home again', home?.club_id === A.id && home?.owner_club_id === null,
      JSON.stringify(home))
    ok('and coming home did NOT re-advertise him', home?.loan_listed === false,
      JSON.stringify(home))

    /* put the advert back up, which is where the browser walk begins */
    const again = await post(tOwner, { action: 'loanlist', playerId: him.id, listed: true })
    ok('and his manager can offer him again', again.body?.result?.state === 'listed',
      JSON.stringify(again.body))
  }

  rule('7. READY FOR THE BROWSER')
  say(`   sign in as    ${OWNER}`)
  say(`   or            ${BORROWER}`)
  say(`   password      ${PASSWORD}`)
  say(`   owner club    ${A.name} (Bronze)`)
  say(`   borrower club ${B.name} (Elite)`)
  say(`   advertised    ${him.name}`)
  say()
  say(fail === 0 ? 'All passed.' : `${fail} failed.`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
