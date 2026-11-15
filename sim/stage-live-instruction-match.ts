/**
 * Tactix FM — a real live match on the bench, to look at instructions in
 *
 *   npx --yes tsx sim/stage-live-instruction-match.ts         stage
 *   npx --yes tsx sim/stage-live-instruction-match.ts undo    put it back
 *
 * NOT A HAND-BUILT ROW. The first attempt inserted a match with
 * status 'live' and no engine_state, which isLiveEngine() correctly reads as
 * a LEGACY match -- one played whole at kickoff -- so every change during it
 * was announced with announce_change() instead of announce_live(). The bench
 * has announce_live and not announce_change, which is why it came back 400,
 * and why the conclusion "the bench is missing a dependency" was wrong: the
 * fixture was.
 *
 * So the fixture is made the way the game makes one: a SCHEDULED match due
 * now, kicked off by /api/simulate-due, exactly as the scheduler does it.
 * engine_state arrives with the kickoff and isLiveEngine() is then true.
 *
 * Everything it touches is written to .live-instruction.json first.
 */
import { Client } from 'pg'
import { createClient } from '@supabase/supabase-js'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { requireBenchConnection, requireBenchServer, BENCH_REF } from './benchOnly'

const SAVE = '.live-instruction.json'
const BASE = process.env.TACTIX_BASE ?? 'http://localhost:3100'
const CRON = process.env.CRON_SECRET ?? 'bench-only-not-a-secret'
const ROUND = 998

type Saved = { clubId: string; claimedBy: string; userId: string; matchId: string; email: string }

function env() {
  for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
  }
}

async function main() {
  env()
  const undo = process.argv.includes('undo')
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, requireBenchConnection(process.env.TEST_PG))
  const url = process.env.TEST_SUPABASE_URL as string
  if (!url.includes(BENCH_REF)) throw new Error('TEST_SUPABASE_URL is not the bench')
  const admin = createClient(url, process.env.TEST_SUPABASE_SECRET_KEY as string, {
    auth: { persistSession: false },
  })

  if (undo) {
    if (!existsSync(SAVE)) throw new Error('nothing recorded to put back')
    const s = JSON.parse(readFileSync(SAVE, 'utf8')) as Saved
    await db.query('delete from matches where id = $1', [s.matchId])
    await db.query('delete from matches where round = $1', [ROUND])
    await db.query('update players set instruction = null where club_id = $1', [s.clubId])
    await db.query('update clubs set claimed_by = $2 where id = $1', [s.clubId, s.claimedBy])
    await db.query('delete from managers where id = $1', [s.userId])
    await admin.auth.admin.deleteUser(s.userId)
    const back = (await db.query(
      'select c.claimed_by, m.email from clubs c left join managers m on m.id = c.claimed_by where c.id = $1',
      [s.clubId])).rows[0] as { claimed_by: string; email: string | null }
    const left = (await db.query(
      "select count(*)::text n from managers where email like 'live-%@tactix.test'")).rows[0] as { n: string }
    const told = (await db.query(
      'select count(*)::text n from players where instruction is not null')).rows[0] as { n: string }
    const matches = (await db.query(
      'select count(*)::text n from matches where round = $1', [ROUND])).rows[0] as { n: string }
    console.log('club back to  :', back.claimed_by === s.claimedBy, back.email)
    console.log('managers left :', left.n)
    console.log('instructions  :', told.n)
    console.log('staged matches:', matches.n)
    unlinkSync(SAVE)
    await db.end()
    return
  }

  if (existsSync(SAVE)) throw new Error(`${SAVE} is already there -- run "undo" first`)

  const club = (await db.query(
    'select id, name, claimed_by from clubs where claimed_by is not null order by id limit 1')).rows[0] as
    { id: string; name: string; claimed_by: string }
  const league = (await db.query(
    'select league_id from league_clubs where club_id = $1', [club.id])).rows[0] as { league_id: string }
  const season = (await db.query(
    'select id from seasons order by season_number desc limit 1')).rows[0] as { id: string }
  const other = (await db.query(
    `select c.id, c.name from clubs c join league_clubs lc on lc.club_id = c.id
      where lc.league_id = $1 and c.id <> $2 limit 1`, [league.league_id, club.id])).rows[0] as
    { id: string; name: string }

  const email = `live-${randomUUID().slice(0, 8)}@tactix.test`
  const password = `Bench-${randomUUID().slice(0, 12)}`
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (made.error || !made.data.user) throw new Error(`auth user: ${made.error?.message}`)
  const userId = made.data.user.id
  const matchId = randomUUID()

  writeFileSync(SAVE, JSON.stringify(
    { clubId: club.id, claimedBy: club.claimed_by, userId, matchId, email }, null, 1))

  await db.query('insert into managers (id, username, email, coins) values ($1,$2,$3,50000)',
    [userId, `live-${userId.slice(0, 6)}`, email])
  await db.query('update clubs set claimed_by = $2 where id = $1', [club.id, userId])

  // a fixture the scheduler would pick up: due a minute ago, nothing else set
  await db.query('delete from matches where round = $1', [ROUND])
  await db.query(
    `insert into matches (id, season_id, league_id, home_club_id, away_club_id, match_date, status, round)
     values ($1,$2,$3,$4,$5, now() - interval '1 minute', 'scheduled', $6)`,
    [matchId, season.id, league.league_id, club.id, other.id, ROUND])

  // ...and kicked off the way the scheduler kicks one off
  const r = await fetch(`${BASE}/api/simulate-due`, { headers: { authorization: `Bearer ${CRON}` } })
  const body = await r.text()
  const row = (await db.query(
    'select status, engine_state, started_at, full_time_at from matches where id = $1', [matchId])).rows[0] as
    { status: string; engine_state: { fromMinute?: number } | null; started_at: string | null; full_time_at: string | null }

  console.log(`simulate-due: ${r.status} ${body.slice(0, 160)}`)
  console.log(`match ${club.name} v ${other.name}`)
  console.log(`  status        ${row.status}`)
  console.log(`  engine_state  ${JSON.stringify(row.engine_state)}`)
  console.log(`  isLiveEngine  ${Boolean(row.engine_state && typeof row.engine_state.fromMinute === 'number' && row.engine_state.fromMinute < 999)}`)
  console.log(`  id            ${matchId}`)
  console.log(`  email ${email}   pass ${password}`)
  console.log(`recorded to ${SAVE}; run with "undo" to put it all back`)
  await db.end()
}

main().catch((e) => { console.error(e); process.exit(1) })
