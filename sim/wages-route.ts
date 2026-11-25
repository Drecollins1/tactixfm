/**
 * Tactix FM — /api/finances, against a running server  (113)
 *
 *   node sim/bench-dev.mjs          (in another terminal, port 3100)
 *   npx --yes tsx sim/wages-route.ts
 *
 * THE BENCH ONLY, AND IT WRITES. It makes its own account -- a `.invalid`
 * address, which RFC 2606 reserves so it can never belong to a real person
 * -- claims a club with it, writes wage statements for that club, and
 * removes every one of them in a `finally`.
 *
 * WHY A SEPARATE HARNESS. sim/wages.ts proves the database. This proves the
 * ROUTE: that a bearer token is what decides whose figures come back, that
 * the numbers on the wire are the database's own, and above all that a
 * dismissal cannot be aimed at a row the caller does not own. That last one
 * is not provable from SQL -- it is a property of the request handler, and
 * the only way to know it holds is to send the request.
 *
 * TWO ACCOUNTS, because one account cannot prove an access rule. The second
 * exists only to have its statement ignored.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'
const BASE = process.env.WAGES_BASE ?? 'http://localhost:3100'

const test: Record<string, string> = {}
for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  test[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}
const pg = test.TEST_PG ?? ''
const url = test.TEST_SUPABASE_URL ?? ''
if (!pg.includes(BENCH_REF) || !url.includes(BENCH_REF)
    || pg.includes(PRODUCTION_REF) || url.includes(PRODUCTION_REF)) {
  console.error(`REFUSING TO RUN: that is not the bench (${BENCH_REF}).`)
  process.exit(2)
}

let fail = 0, pass = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  if (cond) pass++; else fail++
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
}
const eq = (name: string, got: unknown, want: unknown) =>
  ok(name, String(got) === String(want), `got ${String(got)}, wanted ${String(want)}`)

type Row = Record<string, unknown>

const PEOPLE = [
  { email: 'wages-tester-a@tactixfm.invalid', name: 'Wages Tester A' },
  { email: 'wages-tester-b@tactixfm.invalid', name: 'Wages Tester B' },
]

async function main() {
  const admin = createClient(url, test.TEST_SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows as Row[]

  say('Tactix FM — /api/finances on the bench')
  say('======================================')
  say(`   server ${BASE}`)

  const made: { userId: string; clubId: string; wasClaimed: string | null }[] = []
  const tokens: string[] = []

  try {
    /* ---- is the server even there, and is it the bench? */
    const host = await fetch(`${BASE}/dev/host`).then(r => r.text()).catch(() => '')
    if (!host.includes(BENCH_REF)) {
      say('   the server on that port is not talking to the bench; start')
      say('   `node sim/bench-dev.mjs` from this worktree first.')
      process.exit(2)
    }
    ok('the server under test is talking to the bench', true)

    rule('A. TWO MANAGERS, TWO CLUBS')
    for (const person of PEOPLE) {
      const password = `Bench-${randomBytes(12).toString('base64url')}`
      const found = await q('select id from auth.users where email = $1', [person.email])
      let userId: string
      if (found.length > 0) {
        userId = String(found[0].id)
        await admin.auth.admin.updateUserById(userId, { password })
      } else {
        const { data, error } = await admin.auth.admin.createUser({
          email: person.email, password, email_confirm: true,
        })
        if (error || !data.user) throw new Error(`could not create: ${error?.message}`)
        userId = data.user.id
      }
      await q(`insert into managers (id, username, email, coins, cash_balance)
               values ($1, $2, $3, 50000, 0)
               on conflict (id) do update set username = excluded.username,
                 coins = 50000`, [userId, person.name, person.email])

      const club = (await q(
        `select c.id, c.claimed_by from clubs c
          where c.claimed_by is null or c.claimed_by = $1
          order by c.claimed_by nulls last, c.id
          limit 1 offset $2`, [userId, made.length]))[0]
      if (!club) throw new Error('the bench has no spare club')
      made.push({
        userId, clubId: String(club.id),
        wasClaimed: club.claimed_by ? String(club.claimed_by) : null,
      })
      await q('update clubs set claimed_by = $1 where id = $2', [userId, club.id])

      const anon = createClient(url, test.TEST_SUPABASE_PUBLISHABLE_KEY
        ?? test.TEST_SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data: s, error: e2 } = await anon.auth.signInWithPassword({
        email: person.email, password,
      })
      if (e2 || !s.session) throw new Error(`could not sign in: ${e2?.message}`)
      tokens.push(s.session.access_token)
      say(`   ${person.name} -> club ${String(club.id).slice(0, 8)}`)
    }
    ok('both signed in', tokens.length === 2)

    const [A, B] = made
    const get = async (token: string) =>
      await fetch(`${BASE}/api/finances`, {
        headers: { Authorization: `Bearer ${token}` },
      }).then(r => r.json())
    const post = async (token: string, body: unknown) =>
      await fetch(`${BASE}/api/finances`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }).then(r => r.json())

    rule('B. THE FIGURES ON THE WIRE ARE THE DATABASE\'S OWN')
    {
      const body = await get(tokens[0])
      ok('the route answered', body.ok === true, JSON.stringify(body).slice(0, 120))
      eq('it found the right club', body.club?.id, A.clubId)
      const want = (await q(
        `select wage_bill_of($1, wage_club_tier($1)) as bill,
                wage_squad_count($1) as n,
                wage_debt_of($1) as debt,
                wage_threshold_bill($1) as threshold,
                (select coalesce(coins,0) from managers where id = $2) as coins`,
        [A.clubId, A.userId]))[0]
      eq('the bill matches wage_bill_of', body.bill, want.bill)
      eq('the squad count matches wage_squad_count', body.squadCount, want.n)
      eq('the debt matches wage_debt_of', body.debt, want.debt)
      eq('the threshold matches wage_threshold_bill', body.thresholdBill, want.threshold)
      eq('the coins match the manager row', body.coins, want.coins)
      eq('wages are off, so it says so', body.charging, false)
    }

    rule('C. A STATEMENT EACH, AND ONLY YOUR OWN COMES BACK')
    const mine: string[] = []
    let hisId = ''
    {
      const mk = async (who: typeof made[number], mode: string, bill: number) =>
        String((await q(
          `insert into match_finances (match_id, club_id, club_name,
              opponent_club_id, opponent_name, league_id, league_name, home,
              kicked_off_at, mode, payer_manager_id, payer_name, squad_count,
              wage_bill, own_bill, settled_at, result, balance_before, income,
              wages_paid, relief_applied, debt_repaid, unpaid_added,
              debt_after, balance_after)
           select gen_random_uuid(), $1, c.name, null, '(route test)',
                  gen_random_uuid(), '(route test league)', true, now(), $3,
                  $2, '(route test)', 20, $4, $4, now(), 'win', 1000, 3000,
                  0, 0, 0, 0, 0, 4000
             from clubs c where c.id = $1 returning id`,
          [who.clubId, who.userId, mode, bill]))[0].id)

      mine.push(await mk(A, 'preview', 500))
      mine.push(await mk(A, 'charge', 600))
      hisId = await mk(B, 'charge', 700)

      const body = await get(tokens[0])
      const ids = (body.pending as Row[]).map(r => String(r.id))
      eq('both of mine are waiting', ids.filter(i => mine.includes(i)).length, 2)
      eq("and the other manager's is not", ids.includes(hisId), false)
      eq('the modes came through', (body.pending as Row[])
        .map(r => String(r.mode)).sort().join(','), 'charge,preview')
    }

    rule('D. A DISMISSAL CANNOT BE AIMED AT SOMEBODY ELSE')
    {
      const forged = await post(tokens[0], { action: 'dismiss', ids: [hisId] })
      eq('the route reports nothing dismissed', forged.dismissed, 0)
      eq("and his row is untouched",
        (await q('select dismissed_at from match_finances where id = $1',
          [hisId]))[0].dismissed_at, null)
      const his = await get(tokens[1])
      eq('it is still waiting for him',
        (his.pending as Row[]).some(r => String(r.id) === hisId), true)
    }

    rule('E. AND IT DISMISSES EXACTLY THE BATCH IT WAS GIVEN')
    {
      const one = await post(tokens[0], { action: 'dismiss', ids: [mine[0]] })
      eq('one id, one dismissal', one.dismissed, 1)
      const body = await get(tokens[0])
      const ids = (body.pending as Row[]).map(r => String(r.id))
      eq('the other one is still waiting', ids.includes(mine[1]), true)
      eq('and the dismissed one is gone from the list', ids.includes(mine[0]), false)

      const again = await post(tokens[0], { action: 'dismiss', ids: [mine[0]] })
      eq('dismissing it twice does nothing', again.dismissed, 0)

      const junk = await post(tokens[0],
        { action: 'dismiss', ids: ['not-a-uuid', 123, null] })
      eq('rubbish ids dismiss nothing and do not error', junk.dismissed, 0)
      eq('an unknown action is refused',
        (await post(tokens[0], { action: 'burn-it-all' })).ok, false)
    }

    rule('F. NO TOKEN, NO FIGURES')
    {
      const none = await fetch(`${BASE}/api/finances`).then(r => r.json())
      eq('a request with no bearer token is refused', none.ok, false)
      const bad = await fetch(`${BASE}/api/finances`, {
        headers: { Authorization: 'Bearer not-a-real-token' },
      }).then(r => r.json())
      eq('and so is one with a made-up token', bad.ok, false)
      const badPost = await fetch(`${BASE}/api/finances`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss', ids: [mine[1]] }),
      }).then(r => r.json())
      eq('a dismissal with no token is refused', badPost.ok, false)
      eq('and the row it named is still waiting',
        (await q('select dismissed_at from match_finances where id = $1',
          [mine[1]]))[0].dismissed_at, null)
    }
  } finally {
    rule('Z. PUTTING THE BENCH BACK')
    for (const m of made) {
      await q('delete from wage_ledger where club_id = $1', [m.clubId])
      await q('delete from wage_credits where club_id = $1', [m.clubId])
      await q('delete from match_finances where club_id = $1', [m.clubId])
      await q('delete from wage_protection where club_id = $1', [m.clubId])
      await q('update clubs set claimed_by = $2 where id = $1',
        [m.clubId, m.wasClaimed])
      await q('delete from managers where id = $1', [m.userId])
      await admin.auth.admin.deleteUser(m.userId).catch(() => {})
    }
    const left = (await q(
      `select count(*) as n from match_finances where payer_name = '(route test)'`
    ))[0]
    eq('no test statement is left behind', left.n, 0)
    eq('no test account is left behind', (await q(
      'select count(*) as n from auth.users where email like $1',
      ['wages-tester-%@tactixfm.invalid']))[0].n, 0)
    say()
    say(`${pass} passed, ${fail} failed`)
    await c.end()
  }
  if (fail) process.exit(1)
}

main().catch(e => { console.error(e); process.exit(1) })
