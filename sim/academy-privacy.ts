/**
 * Tactix FM — can anybody else see a boy in your academy?
 *
 *   npx --yes tsx sim/academy-privacy.ts
 *   npx --yes tsx sim/academy-privacy.ts restore
 *
 * A DEMONSTRATION, NOT A RELEASE. Running it proposes nothing for production.
 * It exists to answer four questions with evidence rather than reasoning, on
 * the bench, with everything it changes recorded and put back:
 *
 *   1. As things stand, can the PUBLISHABLE key -- the one in every browser
 *      -- read a prospect? (It can. That is the whole problem.)
 *   2. ONE SELECT POLICY DOES NOT OVERRIDE ANOTHER. Permissive policies are
 *      OR-ed, so adding a narrow permissive policy to a table that already
 *      has `using (true)` hides NOTHING. This proves that, and proves the
 *      restrictive form that does work.
 *   3. The other shape -- for a table with no permissive SELECT policy of its
 *      own -- and that it hides an unpromoted prospect while leaving a senior
 *      graduate and every ordinary player publicly visible.
 *
 *      WHAT DECIDES THAT IS CURRENT MEMBERSHIP, not origin: the predicate is
 *      `academy_club_id is null` and nothing else. `from_academy` is kept
 *      separately, is never read by the policy, and a graduate is public
 *      because his academy_club_id was cleared on promotion -- not because of
 *      what from_academy says.
 *   4. An owner still gets his academy through the real application route;
 *      another manager gets nothing through that route, cannot promote
 *      through it, and cannot read the row directly either.
 *
 * WHY IT COMMITS. The publishable key arrives over HTTP on its own
 * connection, so it cannot see inside a transaction that is going to roll
 * back. Everything this creates is created here and deleted in the finally:
 * two clubs, three players and two auth users. No row that was on the bench
 * before this run is read or written.
 *
 * WHAT IT FOUND, 13 November 2026, and why the shape of the proposal changed:
 * the bench's `players` ALREADY has row level security enabled and a
 * permissive policy, "public read players", `for select to public using
 * (true)`. Grants are `anon: SELECT` and `authenticated: SELECT` only -- no
 * write grant for either. So a permissive academy policy would have been
 * dead on arrival, and that is a measurement rather than a guess.
 */

import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import fs, { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { requireBenchConnection, requireBenchServer, BENCH_REF } from './benchOnly'

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
    let t = ''
    try {
      t = readFileSync(f, 'utf8')
    } catch {
      continue
    }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => {
  say()
  say(s)
  say('-'.repeat(s.length))
}
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  say(`   ${cond ? 'ok  ' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  if (!cond) fail.push(what)
}

const ATTRS = [
  'pace', 'shooting', 'passing', 'defending', 'dribbling', 'physical',
  'finishing', 'crossing', 'tackling', 'composure', 'decisions', 'leadership',
  'work_rate', 'positioning', 'agility', 'stamina', 'strength', 'jumping',
  'handling', 'reflexes', 'kicking',
]
const attrCols = ATTRS.join(', ')
const attrVals = ATTRS.map(() => '50').join(', ')

const MINE = ['academy_is_private', 'academy_is_private_permissive']

/**
 * One named function out of 103, so the route under test calls the real
 * thing. Without this the rival's promotion is refused because the function
 * does not exist on the bench, which would prove nothing about ownership.
 */
function extractFn(file: string, name: string): string {
  const text = readFileSync(file, 'utf8')
  const at = text.indexOf(`create or replace function public.${name}(`)
  if (at < 0) throw new Error(`${name} is not in ${file}`)
  const tag = ['$', 'function', '$'].join('')
  const open = text.indexOf(tag, at)
  const close = text.indexOf(tag, open + tag.length)
  if (open < 0 || close < 0) throw new Error(`${name} is not dollar-quoted as expected`)
  return text.slice(at, close + tag.length) + ';'
}

const MIGRATION = 'supabase/migrations/103_the_academy.sql'

const PRIVACY_MIGRATION = 'supabase/migrations/104_a_boy_in_an_academy_is_not_on_show.sql'

/**
 * THE RESTRICTIVE POLICY IS READ OUT OF 104, not retyped here. A harness that
 * tests a lookalike proves something about the lookalike; this one has to
 * prove something about the file that will be applied.
 */
function policyFrom(file: string): string {
  const text = fs.readFileSync(file, 'utf8')
  const at = text.indexOf('create policy academy_is_private on public.players')
  if (at < 0) throw new Error('the create policy statement is not in ' + file)
  const end = text.indexOf(';', at)
  if (end < 0) throw new Error('unterminated create policy in ' + file)
  return text.slice(at, end + 1)
}

const RESTRICTIVE = policyFrom(PRIVACY_MIGRATION)

/** the permissive form, kept ONLY to show that it would not have worked */
const PERMISSIVE =
  'create policy academy_is_private_permissive on players for select to anon, authenticated ' +
  'using (academy_club_id is null)'

interface Existing {
  name: string
  permissive: boolean
  cmd: string
  roles: string
  using: string | null
}

/** the SQL that puts one of the bench's own policies back exactly as found */
function recreate(e: Existing): string {
  const kind = e.permissive ? 'permissive' : 'restrictive'
  const cmd =
    e.cmd === 'r' ? 'select' : e.cmd === 'a' ? 'insert' : e.cmd === 'w' ? 'update' : e.cmd === 'd' ? 'delete' : 'all'
  const to = e.roles === 'PUBLIC' ? 'public' : e.roles
  return `create policy "${e.name}" on players as ${kind} for ${cmd} to ${to} using (${e.using ?? 'true'})`
}

async function main() {
  env()
  const PG = process.env.TEST_PG
  if (!PG) throw new Error('TEST_PG is not set')

  const db = new Client({ connectionString: PG })
  await db.connect()
  const ref = requireBenchConnection(PG)
  await requireBenchServer(db, ref)

  const benchUrl = process.env.TEST_SUPABASE_URL as string
  const benchAnon = process.env.TEST_SUPABASE_ANON_KEY as string
  const benchSecret = process.env.TEST_SUPABASE_SECRET_KEY as string
  if (!benchUrl?.includes(BENCH_REF)) throw new Error('TEST_SUPABASE_URL is not the bench')

  const anon = createClient(benchUrl, benchAnon, { auth: { persistSession: false } })
  const admin = createClient(benchUrl, benchSecret, { auth: { persistSession: false } })

  const one = async <T>(sql: string, p: unknown[] = []): Promise<T> =>
    (await db.query(sql, p)).rows[0] as T

  // ---------------------------------------------------- what is there already
  const before = await one<{ rls: boolean; forced: boolean; grants: string }>(
    `select c.relrowsecurity as rls, c.relforcerowsecurity as forced,
            coalesce((select string_agg(distinct g.grantee || ':' || g.privilege_type, ', ')
                        from information_schema.role_table_grants g
                       where g.table_schema = 'public' and g.table_name = 'players'), '(none)') as grants
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'players'`,
  )
  const existing = (
    await db.query(`
      select polname as name, polpermissive as permissive, polcmd as cmd,
             pg_get_expr(polqual, polrelid) as using,
             coalesce((select string_agg(rolname, ',') from pg_roles where oid = any(polroles)), 'PUBLIC') as roles
        from pg_policy where polrelid = 'public.players'::regclass
       order by polname`)
  ).rows as Existing[]

  say(`bench players: rls=${before.rls} forced=${before.forced}`)
  say(`  grants:   ${before.grants}`)
  if (existing.length === 0) say('  policy:   (none)')
  for (const e of existing) {
    say(
      `  policy:   "${e.name}" ${e.permissive ? 'PERMISSIVE' : 'RESTRICTIVE'} cmd=${e.cmd} to ${e.roles} using (${e.using})`,
    )
  }

  const putBack = async () => {
    for (const m of MINE) await db.query(`drop policy if exists ${m} on players`)
    // anything of the bench's own that this run dropped goes back, from the
    // definition read off the catalogue before the first change
    for (const e of existing) {
      const still = await db.query(
        `select 1 from pg_policy where polrelid = 'public.players'::regclass and polname = $1`,
        [e.name],
      )
      if (still.rowCount === 0) await db.query(recreate(e))
    }
    await db.query(
      before.rls
        ? 'alter table players enable row level security'
        : 'alter table players disable row level security',
    )
  }

  if (process.argv.includes('restore')) {
    await putBack()
    say('policies and RLS put back as recorded')
    await db.end()
    return
  }

  if (existing.some((e) => MINE.includes(e.name))) {
    throw new Error('a policy of this run is already on the bench; run with "restore" first')
  }
  const openOne = existing.find((e) => e.permissive && e.cmd === 'r' && (e.using ?? '') === 'true')

  let installedFns = false
  let clubId: string | null = null
  let rivalId: string | null = null
  const users: string[] = []

  try {
    await db.query(
      'alter table players add column if not exists academy_club_id uuid references clubs(id) on delete cascade',
    )
    await db.query('alter table players add column if not exists from_academy boolean not null default false')
    await db.query(extractFn(MIGRATION, 'promote_prospect'))
    await db.query(extractFn(MIGRATION, 'release_prospect'))
    installedFns = true

    // ------------------------------------------------ two managers, two clubs
    rule('staging: two managers, two clubs, a prospect, a graduate and a senior')
    const mk = async (label: string) => {
      const email = `privacy-${randomUUID().slice(0, 8)}@tactix.test`
      const password = randomUUID()
      const made = await admin.auth.admin.createUser({ email, password, email_confirm: true })
      if (made.error || !made.data.user) throw new Error(`auth user: ${made.error?.message}`)
      users.push(made.data.user.id)
      await db.query('insert into managers (id, username, email, coins) values ($1,$2,$3,0)', [
        made.data.user.id,
        `privacy-${made.data.user.id.slice(0, 6)}`,
        email,
      ])
      const club = await one<{ id: string }>(
        `insert into clubs (id, name, league_tier, claimed_by)
         values (gen_random_uuid(), $1, 'Bronze', $2) returning id`,
        [label, made.data.user.id],
      )
      const asUser = createClient(benchUrl, benchAnon, { auth: { persistSession: false } })
      const signIn = await asUser.auth.signInWithPassword({ email, password })
      if (signIn.error || !signIn.data.session) throw new Error(`sign in: ${signIn.error?.message}`)
      return { club: club.id, manager: made.data.user.id, token: signIn.data.session.access_token }
    }

    const owner = await mk('Privacy Owner FC')
    const rival = await mk('Privacy Rival FC')
    clubId = owner.club
    rivalId = rival.club
    ok('both managers have a real bearer token', owner.token.length > 20 && rival.token.length > 20)

    const prospect = await one<{ id: string }>(
      `insert into players (id, academy_club_id, name, age, position, overall_rating,
                            potential_rating, squad_role, freshness, injured_for, apps,
                            push, retiring, ${attrCols})
       values (gen_random_uuid(), $1, 'Privacy Prospect', 17, 'CM', 50, 88, 'Academy',
               100, 0, 0, 0, false, ${attrVals})
       returning id`,
      [owner.club],
    )
    await db.query(
      `insert into players (id, club_id, from_academy, name, age, position, overall_rating,
                            potential_rating, squad_role, freshness, injured_for, apps,
                            push, retiring, ${attrCols})
       values (gen_random_uuid(), $1, true, 'Privacy Graduate', 19, 'ST', 60, 80, 'Reserve',
               100, 0, 0, 0, false, ${attrVals})`,
      [owner.club],
    )
    await db.query(
      `insert into players (id, club_id, name, age, position, overall_rating,
                            potential_rating, squad_role, freshness, injured_for, apps,
                            push, retiring, ${attrCols})
       values (gen_random_uuid(), $1, 'Privacy Senior', 26, 'CB', 57, 57, 'Reserve',
               100, 0, 0, 0, false, ${attrVals})`,
      [owner.club],
    )

    /** what the publishable key can see of the three this run made */
    const seenByAnon = async () => {
      const { data, error } = await anon
        .from('players')
        .select('name')
        .like('name', 'Privacy %')
      return {
        names: (data ?? []).map((r) => r.name as string).sort(),
        error: error?.message ?? null,
      }
    }

    // ---------------------------------------------------------- 1. as it stands
    rule('1  as the bench stands today')
    const nowSeen = await seenByAnon()
    ok(
      'the publishable key can read the PROSPECT',
      nowSeen.names.includes('Privacy Prospect'),
      nowSeen.names.join(', ') || (nowSeen.error ?? ''),
    )

    // ------------------------------------------------------------ 2. the OR trap
    rule('2  one SELECT policy does not override another')
    if (!openOne) {
      ok('the bench has a permissive `using (true)` SELECT policy to test against', false, 'none')
      throw new Error('cannot demonstrate the OR trap without one')
    }
    say(`   testing beside the bench's own "${openOne.name}"`)
    await db.query('alter table players enable row level security')
    await db.query(PERMISSIVE)
    const bothPermissive = await seenByAnon()
    ok(
      'a NARROW permissive policy hides NOTHING -- permissive policies are OR-ed together',
      bothPermissive.names.includes('Privacy Prospect'),
      bothPermissive.names.join(', '),
    )

    await db.query('drop policy academy_is_private_permissive on players')
    await db.query(RESTRICTIVE)
    const withRestrictive = await seenByAnon()
    ok(
      'a RESTRICTIVE policy DOES hide the prospect -- restrictive policies are AND-ed',
      !withRestrictive.names.includes('Privacy Prospect'),
      withRestrictive.names.join(', '),
    )
    ok(
      'and the senior graduate and the ordinary senior stay public',
      withRestrictive.names.includes('Privacy Graduate') &&
        withRestrictive.names.includes('Privacy Senior'),
      withRestrictive.names.join(', '),
    )

    // -------------------------------------------------------- 3. the other shape
    rule('3  the shape for a table with no permissive SELECT policy of its own')
    await db.query('drop policy academy_is_private on players')
    await db.query(`drop policy "${openOne.name}" on players`)
    await db.query(PERMISSIVE)
    const underPermissiveAlone = await seenByAnon()
    ok(
      'one permissive policy hides the prospect when nothing else is permissive',
      !underPermissiveAlone.names.includes('Privacy Prospect'),
      underPermissiveAlone.names.join(', '),
    )
    ok(
      'graduate and senior still public under that shape too',
      underPermissiveAlone.names.includes('Privacy Graduate') &&
        underPermissiveAlone.names.includes('Privacy Senior'),
    )

    // the bench's own policy goes straight back, and the proposal with it
    await db.query('drop policy academy_is_private_permissive on players')
    await db.query(recreate(openOne))
    await db.query(RESTRICTIVE)
    const settled = await seenByAnon()
    ok(
      'with the bench policy restored and the restrictive one beside it, the prospect stays hidden',
      !settled.names.includes('Privacy Prospect'),
      settled.names.join(', '),
    )

    const anonCount = await anon.from('players').select('id', { count: 'exact', head: true })
    const visible = await one<{ n: string }>(
      'select count(*)::text as n from players where academy_club_id is null',
    )
    const all = await one<{ n: string }>('select count(*)::text as n from players')
    ok(
      'the publishable key sees exactly the non-academy rows, no more and no fewer',
      String(anonCount.count ?? -1) === visible.n,
      `anon ${anonCount.count}, non-academy ${visible.n}, all ${all.n}`,
    )

    // ------------------------------------------------------- 4. the real route
    rule('4  the application route, with real bearer tokens')
    process.env.NEXT_PUBLIC_SUPABASE_URL = benchUrl
    process.env.SUPABASE_SECRET_KEY = benchSecret
    const route = (await import('../app/api/academy/route')) as {
      GET: (r: Request) => Promise<Response>
      POST: (r: Request) => Promise<Response>
    }
    const get = async (token: string) => {
      const res = await route.GET(
        new Request('https://bench.local/api/academy', {
          headers: { authorization: `Bearer ${token}` },
        }),
      )
      return (await res.json()) as Record<string, unknown>
    }

    const mine = await get(owner.token)
    const theirs = await get(rival.token)
    const mineNames = ((mine.prospects as { name: string }[]) ?? []).map((p) => p.name)
    const theirNames = ((theirs.prospects as { name: string }[]) ?? []).map((p) => p.name)
    ok(
      'the owner still gets his own prospect through the route',
      mineNames.includes('Privacy Prospect'),
      mineNames.join(', ') || '(none)',
    )
    ok('the rival gets an empty academy', theirNames.length === 0, theirNames.join(', ') || '(none)')
    ok(
      'and it is his OWN club he is shown, not the owner’s',
      theirs.ok === true && theirs.clubName === 'Privacy Rival FC',
      String(theirs.clubName),
    )

    const steal = await route.POST(
      new Request('https://bench.local/api/academy', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${rival.token}` },
        body: JSON.stringify({ action: 'promote', playerId: prospect.id }),
      }),
    )
    const stealBody = (await steal.json()) as { ok?: boolean; error?: string }
    ok(
      'the rival cannot promote another club’s boy through the route',
      steal.status === 400 &&
        stealBody.ok === false &&
        String(stealBody.error).includes('not in your academy'),
      String(stealBody.error),
    )

    // direct table access as a SIGNED-IN manager, not merely as anon
    const asRival = createClient(benchUrl, benchAnon, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${rival.token}` } },
    })
    const { data: rivalDirect } = await asRival.from('players').select('id, name').eq('id', prospect.id)
    ok(
      'nor read it by direct table access while signed in',
      (rivalDirect ?? []).length === 0,
      `${(rivalDirect ?? []).length} row(s)`,
    )

    const asOwner = createClient(benchUrl, benchAnon, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${owner.token}` } },
    })
    const { data: ownerDirect } = await asOwner.from('players').select('id, name').eq('id', prospect.id)
    ok(
      'and nor can the OWNER -- the route is the only way in, which is the cost of this policy',
      (ownerDirect ?? []).length === 0,
      `${(ownerDirect ?? []).length} row(s)`,
    )
  } finally {
    rule('putting the bench back')
    await putBack()
    if (installedFns) {
      await db.query(
        'drop function if exists public.promote_prospect(uuid, uuid), public.release_prospect(uuid, uuid)',
      )
    }
    for (const id of [clubId, rivalId]) {
      if (!id) continue
      await db.query('delete from players where club_id = $1 or academy_club_id = $1', [id])
      await db.query('delete from clubs where id = $1', [id])
    }
    const adminBack = createClient(
      process.env.TEST_SUPABASE_URL as string,
      process.env.TEST_SUPABASE_SECRET_KEY as string,
      { auth: { persistSession: false } },
    )
    for (const u of users) {
      await db.query('delete from managers where id = $1', [u])
      await adminBack.auth.admin.deleteUser(u)
    }

    const after = (
      await db.query(`
        select c.relrowsecurity as rls,
               coalesce((select string_agg(p.polname, ', ' order by p.polname)
                           from pg_policy p where p.polrelid = c.oid), '(none)') as policies
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname = 'players'`)
    ).rows[0] as { rls: boolean; policies: string }
    ok('RLS is back as it was', after.rls === before.rls, `${before.rls} -> ${after.rls}`)
    ok(
      'the bench’s own policies are back, and none of this run’s are',
      after.policies === (existing.map((e) => e.name).sort().join(', ') || '(none)'),
      after.policies,
    )
    const strays = (
      await db.query("select count(*)::text as n from players where name like 'Privacy %'")
    ).rows[0] as { n: string }
    ok('no row of this run is left', strays.n === '0', `${strays.n} left`)

    say()
    say(fail.length === 0 ? 'ALL CASES PASSED' : `${fail.length} FAILED:`)
    for (const f of fail) say(`   ${f}`)
    await db.end()
    process.exitCode = fail.length === 0 ? 0 : 1
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
