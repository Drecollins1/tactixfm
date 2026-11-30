/**
 * Tactix FM — does a name-only update set anything off? BENCH ONLY, writes.
 *
 *   npx --yes tsx sim/bench-name-side-effects.ts
 *
 * WHY A SEPARATE HARNESS. "The trigger is gated on columns a rename does not
 * touch" is read off the catalogue, and "notifications came out byte-for-byte
 * identical" is true but proves less than it looks: the bench has no shortlist
 * rows, so shortlist_news would have written nothing even if it HAD fired.
 * A clean result from an experiment that could not fail is not evidence.
 *
 * So this does both halves:
 *
 *   POSITIVE CONTROL  put a real shortlist entry on a player and move him to
 *                     another club. shortlist_news fires on club_id, so a
 *                     notification MUST appear. If it does not, the test
 *                     itself is broken and the negative half means nothing.
 *
 *   THE REAL QUESTION with that same entry in place, change ONLY his name.
 *                     Nothing may appear.
 *
 * Everything it writes, it puts back.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { Client } from 'pg'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = fs.readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const digest = (v: unknown) =>
  crypto.createHash('sha256').update(JSON.stringify(v ?? null)).digest('hex').slice(0, 16)

async function main() {
  env()
  const ref = requireBenchConnection(process.env.TEST_PG)
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, ref)

  const cols = (await db.query(
    `select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'shortlists'`)).rows.map((r) => r.column_name)
  say(`shortlists columns: ${cols.join(', ')}`)

  const manager = (await db.query(
    'select claimed_by from clubs where claimed_by is not null order by id limit 1')).rows[0]
  const player = (await db.query(
    `select id, name, club_id, market_tier from players
      where club_id is not null order by id limit 1`)).rows[0]
  const otherClub = (await db.query(
    'select id from clubs where id <> $1 order by id limit 1', [player.club_id])).rows[0]

  say(`manager  ${manager.claimed_by}`)
  say(`player   ${player.name}`)

  const countNotifications = async () =>
    Number((await db.query('select count(*)::int as n from notifications')).rows[0].n)
  const notificationDigest = async () =>
    digest((await db.query('select id, club_id, kind, title, body from notifications order by id')).rows)

  /* a shortlist entry, so the trigger has something to say */
  await db.query(
    `insert into shortlists (manager_id, player_id, last_state)
     values ($1, $2, 'stale-on-purpose')
     on conflict do nothing`, [manager.claimed_by, player.id])
  const listed = Number((await db.query(
    'select count(*)::int as n from shortlists where player_id = $1', [player.id])).rows[0].n)
  ok('a shortlist entry exists for him', listed > 0, `${listed}`)

  rule('POSITIVE CONTROL -- moving him to another club MUST notify')
  const before1 = await countNotifications()
  await db.query("update players set club_id = null, market_tier = 'Bronze' where id = $1", [player.id])
  const after1 = await countNotifications()
  say(`   notifications ${before1} -> ${after1}`)
  ok('shortlist_news fired and wrote a notification', after1 > before1,
    'it wrote nothing -- the negative half below would prove nothing')

  /* put him back, and clear what the control produced */
  await db.query('update players set club_id = $2, market_tier = $3 where id = $1', [player.id, player.club_id, player.market_tier])
  await db.query('delete from notifications where id in (select id from notifications order by created_at desc limit $1)',
    [Math.max(0, (await countNotifications()) - before1)])
  const restored = await countNotifications()
  ok('the control is cleaned up', restored === before1, `${restored} vs ${before1}`)

  rule('THE REAL QUESTION -- changing ONLY his name')
  const digestBefore = await notificationDigest()
  const before2 = await countNotifications()
  await db.query('update players set name = $2 where id = $1', [player.id, 'A Different Name'])
  const after2 = await countNotifications()
  const digestAfter = await notificationDigest()
  say(`   notifications ${before2} -> ${after2}`)
  ok('no notification was written', after2 === before2, `${before2} -> ${after2}`)
  ok('notifications are byte-for-byte what they were', digestBefore === digestAfter,
    `${digestBefore} -> ${digestAfter}`)

  /* and nothing else moved on him either */
  const row = (await db.query('select * from players where id = $1', [player.id])).rows[0]
  await db.query('update players set name = $2 where id = $1', [player.id, player.name])
  const back = (await db.query('select * from players where id = $1', [player.id])).rows[0]
  const changed = Object.keys(row).filter((c) => digest(row[c]) !== digest(back[c]))
  ok('putting the name back changes only the name', changed.length === 1 && changed[0] === 'name',
    changed.join(', '))

  await db.query('delete from shortlists where player_id = $1 and manager_id = $2',
    [player.id, manager.claimed_by])
  ok('the shortlist entry is removed again',
    Number((await db.query('select count(*)::int as n from shortlists where player_id = $1',
      [player.id])).rows[0].n) === 0)

  await db.end()
  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} CHECK(S) FAILED.`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
