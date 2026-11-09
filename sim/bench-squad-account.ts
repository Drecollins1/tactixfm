/**
 * Tactix FM — a test manager on the bench, with a side worth looking at
 *
 *   npx --yes tsx sim/bench-squad-account.ts setup
 *   npx --yes tsx sim/bench-squad-account.ts teardown
 *
 * THE BENCH ONLY, AND IT WRITES. Ola, chat 60: "Close visual verification
 * using a dedicated bench test account, without using existing managers'
 * credentials." The same rule holds here: the Squad page cannot be checked
 * by reading it, and it cannot be checked by signing in as a real manager.
 *
 * WHAT setup LEAVES BEHIND: an auth user, a manager row, a claimed club
 * with a chosen eleven, and nothing else. teardown removes all four.
 *
 * THE PASSWORD IS GENERATED and written to .bench-test-account.local,
 * which is gitignored -- never to the terminal, never into this source. It
 * belongs to an account on a rehearsal database holding no real person's
 * data, and it is deleted at teardown.
 *
 * Production cannot be reached: the connection comes from .env.test.local
 * and the project ref is checked before anything is written.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { giveSquad } from '../lib/giveSquad'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'
const CREDENTIALS = '.bench-test-account.local'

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

/** `.invalid` is reserved by RFC 2606: it can never be a real address. */
const EMAIL = 'bench-squad@tactixfm.invalid'
const USERNAME = 'Bench Squad Tester'

const say = (s = '') => console.log(s)

async function setup(fresh: boolean) {
  const admin = createClient(url, test.TEST_SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows

  try {
    const password = `Bench-${randomBytes(12).toString('base64url')}`

    const existing = await q('select id from auth.users where email = $1', [EMAIL])
    let userId: string
    if (existing.length > 0) {
      userId = existing[0].id as string
      await admin.auth.admin.updateUserById(userId, { password })
      say(`   reusing the test account (${userId.slice(0, 8)})`)
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: EMAIL, password, email_confirm: true,
      })
      if (error || !data.user) throw new Error(`could not create the user: ${error?.message}`)
      userId = data.user.id
      say(`   created the test account (${userId.slice(0, 8)})`)
    }

    await q(
      `insert into managers (id, username, email, coins, cash_balance)
       values ($1, $2, $3, 30000, 0)
       on conflict (id) do update set username = excluded.username`,
      [userId, USERNAME, EMAIL])

    const club = (await q(
      `select c.id, c.name
         from clubs c join league_clubs lc on lc.club_id = c.id
        where c.claimed_by is null or c.claimed_by = $1
        order by c.claimed_by nulls last, c.name limit 1`, [userId]))[0]
    if (!club) throw new Error('the bench has no unclaimed club in a league')

    await q(
      `update clubs set claimed_by = $1, manager_id = $1,
              setup_completed_at = coalesce(setup_completed_at, now()),
              squad_selected_at = coalesce(squad_selected_at, now()),
              selected_formation = coalesce(selected_formation, '4-4-2')
        where id = $2`, [userId, club.id])

    /**
     * A SIDE WITH TWO CENTRE-BACKS A MANAGER CAN TELL APART, because the
     * whole point of the check is watching two of them change places.
     *
     * The bench's own clubs are filled with "Player 5" at 61 and "Player
     * 6" at 62, which swap perfectly well and prove nothing to the eye.
     * So a new account is given a real squad through the game's own
     * replace_squad -- named men, a proper spread of ratings, a legal
     * 4-4-2. An account being REUSED keeps the squad it has, so an
     * arrangement left from an earlier run survives to be looked at.
     */
    if (fresh || existing.length === 0) {
      await q('update clubs set squad_selected_at = null where id = $1', [club.id])
      const out = await giveSquad(admin, {
        id: club.id, league_tier: 'Gold', selected_formation: '4-4-2',
      })
      await q('update clubs set squad_selected_at = now() where id = $1', [club.id])
      say(`   gave it a fresh squad: ${out.state}`
        + ('size' in out ? ` (${out.size} players)` : ''))

      /**
       * AND A TIDY 4-4-2 TO LOOK AT. The game's own selection picks the
       * best eleven, which for this squad meant one centre-back and two
       * right-backs -- a perfectly good side, and a poor photograph of
       * the bug, which is about two men of the SAME position. One man in
       * each place of the shape, best first, through set_lineup so the
       * rules are the game's and not this file's.
       */
      const squad = await q(
        `select id, position, overall_rating from players
          where club_id = $1 and (injured_for is null or injured_for = 0)
          order by overall_rating desc`, [club.id])
      const taken = new Set<string>()
      const takeOne = (wanted: string[]) => {
        const m = squad.find((p) => wanted.includes(p.position as string) && !taken.has(p.id as string))
        if (m) taken.add(m.id as string)
        return m?.id as string | undefined
      }
      /**
       * The second centre-back is deliberately the WEAKEST one, not the
       * next best. Ola's pair was 83 and 70; two 72s swap just as
       * correctly and photograph as nothing at all.
       */
      const takeWorst = (wanted: string[]) => {
        const all = squad.filter((p) => wanted.includes(p.position as string) && !taken.has(p.id as string))
        const m = all[all.length - 1]
        if (m) taken.add(m.id as string)
        return m?.id as string | undefined
      }
      const eleven = [
        takeOne(['GK']),
        takeOne(['LB', 'LWB']), takeOne(['CB']), takeWorst(['CB']), takeOne(['RB', 'RWB']),
        takeOne(['LM', 'LW']), takeOne(['CM', 'CDM']), takeOne(['CM', 'CDM']), takeOne(['RM', 'RW']),
        takeOne(['ST', 'CF']), takeOne(['ST', 'CF']),
      ].filter(Boolean) as string[]
      if (eleven.length === 11) {
        const bench = squad.filter((p) => !taken.has(p.id as string))
          .slice(0, 7).map((p) => p.id as string)
        await q('select set_lineup($1, $2, $3)', [club.id, eleven, bench])
        await q('update players set plays = null, pitch_slot = null where club_id = $1', [club.id])
        say('   and a 4-4-2 with two centre-backs and two strikers in it')
      } else {
        say(`   NOTE: could not make a full 4-4-2 (${eleven.length} places filled)`)
      }
    }

    /**
     * And then it is only reported, so a run that cannot show the case
     * says so rather than being squinted at afterwards.
     */
    const xi = await q(
      `select name, position, overall_rating, plays, pitch_slot
         from players where club_id = $1 and squad_role = 'Starting XI'
        order by position, overall_rating desc`, [club.id])
    say(`   claimed ${club.name}: ${xi.length} in the eleven`)
    for (const p of xi) {
      say(`      ${String(p.position).padEnd(4)} ${String(p.overall_rating).padStart(3)}`
        + `  ${p.name}${p.plays ? ` (playing ${p.plays})` : ''}`)
    }
    const backs = xi.filter((p) => p.position === 'CB')
    if (backs.length < 2) say('   NOTE: fewer than two centre-backs in the eleven.')
    else if (backs[0].overall_rating === backs[backs.length - 1].overall_rating) {
      say('   NOTE: the centre-backs are rated the same, which makes a swap hard to see.')
    }

    writeFileSync(CREDENTIALS,
      `# A throwaway account on the BENCH (${BENCH_REF}). Not production.\n`
      + `# Delete it with: npx --yes tsx sim/bench-squad-account.ts teardown\n`
      + `EMAIL=${EMAIL}\nPASSWORD=${password}\nCLUB=${club.name}\n`)
    say(`   credentials written to ${CREDENTIALS} (gitignored)`)
  } finally {
    await c.end()
  }
}

async function teardown() {
  const admin = createClient(url, test.TEST_SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows
  try {
    const rows = await q('select id from auth.users where email = $1', [EMAIL])
    if (rows.length === 0) { say('   nothing to remove'); return }
    const userId = rows[0].id as string
    await q(`update clubs set claimed_by = null, manager_id = null where claimed_by = $1`, [userId])
    await q('delete from managers where id = $1', [userId])
    await admin.auth.admin.deleteUser(userId)
    if (existsSync(CREDENTIALS)) rmSync(CREDENTIALS)
    say('   removed the account, the manager row and the claim')
  } finally {
    await c.end()
  }
}

const what = process.argv[2]
say(`THE BENCH TEST ACCOUNT — ${what ?? 'no command'}`)
if (what === 'setup') void setup(process.argv.includes('--fresh'))
else if (what === 'teardown') void teardown()
else { console.error('say setup or teardown'); process.exit(2) }
