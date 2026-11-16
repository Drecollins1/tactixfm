/**
 * Tactix FM — what a man takes with him when he leaves the eleven
 *
 *   node sim/bench-dev.mjs        (first, in another terminal)
 *   npx --yes tsx sim/instructions-dropped-from-xi.ts
 *
 * THE ONE CASE THE MAIN SUITE HAS TO STAND ASIDE FOR. Migration 102 locks a
 * club's eleven while a match of that club is live, which is right and is
 * not this release -- so sim/instructions-integration.ts skips the
 * dropped-from-the-XI case whenever the bench happens to have football on.
 * This runs it in the gap BETWEEN matches instead, and will not run at all
 * while one is live: making room by finishing somebody's match is not a test
 * result.
 *
 * WHAT IT ASKS, in order:
 *   1. an instructed man is dropped from the eleven -- does the column clear?
 *   2. ...and does the ENGINE then see nothing of it at kickoff, which is the
 *      question that actually matters;
 *   3. ...and is it still gone when he is brought back in, so that it is a
 *      clearing and not a hiding?
 *
 * Everything is recorded first and put back, including the eleven.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { requireBenchConnection, requireBenchServer, BENCH_REF } from './benchOnly'

const BASE = process.env.TACTIX_BASE ?? 'http://localhost:3100'
const SAVE = '.dropped-from-xi.json'

let passed = 0
let failed = 0
const check = (what: string, ok: boolean, detail = '') => {
  if (ok) { passed++; console.log(`  ok    ${what}`) }
  else { failed++; console.log(`  FAIL  ${what}${detail ? '  -- ' + detail : ''}`) }
}

function env() {
  for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
  }
}

async function main() {
  env()
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, requireBenchConnection(process.env.TEST_PG))
  const url = process.env.TEST_SUPABASE_URL as string
  if (!url.includes(BENCH_REF)) throw new Error('TEST_SUPABASE_URL is not the bench')
  const admin = createClient(url, process.env.TEST_SUPABASE_SECRET_KEY as string, {
    auth: { persistSession: false },
  })

  if (existsSync(SAVE)) {
    const old = JSON.parse(readFileSync(SAVE, 'utf8')) as { clubId: string; claimedBy: string; userId: string }
    await db.query('update clubs set claimed_by = $2 where id = $1', [old.clubId, old.claimedBy])
    await db.query('delete from managers where id = $1', [old.userId])
    await admin.auth.admin.deleteUser(old.userId)
    unlinkSync(SAVE)
    console.log('a crashed run was put back before starting')
  }

  const club = (await db.query(
    'select id, name, claimed_by from clubs where claimed_by is not null order by id limit 1')).rows[0] as
    { id: string; name: string; claimed_by: string }

  const live = (await db.query(
    "select count(*)::text n from matches where status = 'live' and (home_club_id = $1 or away_club_id = $1)",
    [club.id])).rows[0] as { n: string }
  if (live.n !== '0') {
    console.log(`${club.name} has a match on. 102 locks the eleven while that is true, which is`)
    console.log('the whole reason this case lives in its own file. Run it between matches.')
    await db.end()
    process.exit(2)
  }
  console.log(`${club.name} is between matches, so the eleven can be changed.\n`)

  const email = `drop-${randomUUID().slice(0, 8)}@tactix.test`
  const password = `Bench-${randomUUID().slice(0, 12)}`
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (made.error || !made.data.user) throw new Error(`auth user: ${made.error?.message}`)
  const userId = made.data.user.id
  writeFileSync(SAVE, JSON.stringify({ clubId: club.id, claimedBy: club.claimed_by, userId }, null, 1))
  await db.query('insert into managers (id, username, email, coins) values ($1,$2,$3,50000)',
    [userId, `drop-${userId.slice(0, 6)}`, email])
  await db.query('update clubs set claimed_by = $2 where id = $1', [club.id, userId])

  const anon = createClient(url, process.env.TEST_SUPABASE_ANON_KEY as string, { auth: { persistSession: false } })
  const signed = await anon.auth.signInWithPassword({ email, password })
  const token = signed.data.session?.access_token
  if (!token) throw new Error(`could not sign in: ${signed.error?.message}`)

  const post = async (body: unknown) => {
    const r = await fetch(`${BASE}/api/squad`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
    return { status: r.status, json: (await r.json()) as { ok?: boolean; error?: string } }
  }

  const was = (await db.query(
    'select id, squad_role, plays, instruction from players where club_id = $1', [club.id])).rows as
    { id: string; squad_role: string; plays: string | null; instruction: string | null }[]
  const putBack = async () => {
    for (const p of was) {
      await db.query('update players set squad_role = $2, plays = $3, instruction = $4 where id = $1',
        [p.id, p.squad_role, p.plays, p.instruction])
    }
  }

  const xi = was.filter((p) => p.squad_role === 'Starting XI')
  /**
   * NOT JUST THE FIRST MAN ON THE BENCH. A goalkeeper cannot come in for a
   * centre-forward -- the squad route refuses an eleven with two of them,
   * and rightly -- so a run against a squad whose first substitute happened
   * to be a keeper failed on the SHAPE rule and reported it as an
   * instruction fault. The substitute has to be an outfielder.
   */
  const keepers = (await db.query(
    `select id from players where club_id = $1 and position = 'GK'`, [club.id])).rows as { id: string }[]
  const isKeeper = new Set(keepers.map((k) => k.id))
  const sub = was.find((p) => p.squad_role === 'Bench' && !isKeeper.has(p.id))
  const rows = (await db.query(
    `select id, name, position, plays from players where club_id = $1 and squad_role = 'Starting XI'`,
    [club.id])).rows as { id: string; name: string; position: string; plays: string | null }[]
  const striker = rows.find((p) => ['ST', 'CF'].includes(p.plays ?? p.position))
  if (!striker || !sub) throw new Error('need a centre-forward in the XI and a man on the bench')

  // 1. he is told something
  let r = await post({ action: 'player', playerId: striker.id, instruction: 'behind' })
  const told = (await db.query('select instruction from players where id = $1', [striker.id])).rows[0] as
    { instruction: string | null }
  check('the striker is told to get in behind', r.status === 200 && told.instruction === 'behind', r.json.error)

  // 2. he is dropped out of the eleven for a substitute
  const newXI = [...xi.filter((p) => p.id !== striker.id).map((p) => p.id), sub.id]
  r = await post({ startingXI: newXI })
  const after = (await db.query(
    'select squad_role, instruction, plays from players where id = $1', [striker.id])).rows[0] as
    { squad_role: string; instruction: string | null; plays: string | null }
  check('dropping him from the eleven is allowed between matches', r.status === 200, `${r.status} ${r.json.error}`)
  check('he is out of the Starting XI', after.squad_role !== 'Starting XI', after.squad_role)
  check('HIS SAVED INSTRUCTION IS CLEARED, not remembered', after.instruction === null,
    JSON.stringify(after))

  // 3. and the engine sees nothing of it at kickoff
  process.env.NEXT_PUBLIC_SUPABASE_URL = url
  process.env.SUPABASE_SECRET_KEY = process.env.TEST_SUPABASE_SECRET_KEY
  const { toEngineTeam } = await import('../lib/playMatch')
  const clubRow = (await db.query(
    'select id, name, selected_formation, selected_tactic, stadium_level from clubs where id = $1',
    [club.id])).rows[0]
  const xiRows = (await db.query(
    `select id, club_id, name, position, overall_rating, squad_role, profile, freshness, injured_for,
            plays, push, instruction, pace, shooting, passing, defending, dribbling, physical, finishing,
            crossing, tackling, composure, decisions, leadership, work_rate, positioning, agility,
            stamina, strength, jumping, handling, reflexes, kicking
       from players where club_id = $1 and squad_role = 'Starting XI'`, [club.id])).rows
  const team = toEngineTeam(clubRow as never, xiRows as never)
  check('he is not in the side the engine is given', !team.players.some((p) => p.id === striker.id))
  check('NOBODY in that side carries an instruction', team.players.every((p) => !p.instruction),
    JSON.stringify(team.players.filter((p) => p.instruction).map((p) => `${p.name}:${p.instruction}`)))

  // 4. bringing him back does not bring it back
  r = await post({ startingXI: [...xi.map((p) => p.id)] })
  const back = (await db.query(
    'select squad_role, instruction from players where id = $1', [striker.id])).rows[0] as
    { squad_role: string; instruction: string | null }
  check('he can be brought back into the eleven', r.status === 200, `${r.status} ${r.json.error}`)
  check('...and it is still gone, so it was cleared and not hidden',
    back.squad_role === 'Starting XI' && back.instruction === null, JSON.stringify(back))

  // ------------------------------------------------------------------ put back
  await putBack()
  await db.query('update clubs set claimed_by = $2 where id = $1', [club.id, club.claimed_by])
  await db.query('delete from managers where id = $1', [userId])
  await admin.auth.admin.deleteUser(userId)
  unlinkSync(SAVE)

  const nowRows = (await db.query(
    'select id, squad_role, plays, instruction from players where club_id = $1', [club.id])).rows as typeof was
  const byId = new Map(nowRows.map((p) => [p.id, p]))
  const changed = was.filter((p) => {
    const n = byId.get(p.id)
    return !n || n.squad_role !== p.squad_role || n.plays !== p.plays || n.instruction !== p.instruction
  })
  console.log('')
  check('every player is back to what this run found', changed.length === 0, JSON.stringify(changed.slice(0, 3)))
  const owner = (await db.query(
    'select claimed_by from clubs where id = $1', [club.id])).rows[0] as { claimed_by: string }
  check('the club is its own manager’s again', owner.claimed_by === club.claimed_by)

  await db.end()
  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
