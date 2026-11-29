/**
 * Tactix FM — put borrowed players on the bench, so the rename plan's
 * handling of them can be exercised instead of described.
 *
 *   npx --yes tsx sim/bench-loan-scenario.ts setup
 *   npx --yes tsx sim/bench-loan-scenario.ts teardown
 *
 * THE BENCH ONLY, AND IT WRITES. Production has no loans in flight at all,
 * so the one part of the plan that cannot be checked against the real data
 * is the part that matters most to get right: a man on loan is in two
 * squads, moves for neither, and may make a collision that nothing is
 * allowed to fix.
 *
 * WHAT IT BUILDS, deliberately, two cases:
 *
 *   A  a borrowed man whose surname is ALSO carried by someone at the club
 *      he is visiting. The visitor must keep his name and the host's man
 *      must be the one renamed -- the opposite of the usual ranking, because
 *      a loan may not rename anybody.
 *
 *   B  TWO borrowed men at one club who share a surname with each other.
 *      Neither may be renamed, so the collision cannot be removed, and the
 *      plan has to SAY SO rather than report a clean squad.
 *
 * It writes club_id and owner_club_id and nothing else, exactly as
 * answer_loan does (110), and teardown puts both back.
 */
import fs from 'node:fs'
import { Client } from 'pg'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { surnameOf } from '../lib/playerName'

const MODE = process.argv.includes('teardown') ? 'teardown' : 'setup'
const MARK = '.name-cleanup/bench-loan-scenario.json'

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

interface Row { id: string; name: string; club_id: string; club_name: string }

async function main() {
  env()
  const ref = requireBenchConnection(process.env.TEST_PG)
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, ref)

  if (MODE === 'teardown') {
    if (!fs.existsSync(MARK)) { console.log('nothing recorded; nothing to undo'); await db.end(); return }
    const made = JSON.parse(fs.readFileSync(MARK, 'utf8')) as { id: string; home: string }[]
    /**
     * players_on_loan_guard (110) refuses ANY hand-written update of club_id
     * or owner_club_id while owner_club_id is set -- it raises ON_LOAN unless
     * `tactix.loan_move` is announced for that one statement, which is how
     * answer_loan and end_loan do it. Setting up the loan did not trip it,
     * because the trigger's WHEN reads OLD.owner_club_id and that was null on
     * the way in. Undoing it does.
     *
     * The rename never touches either column, which is why it runs with
     * borrowed players present and this does not.
     */
    for (const m of made) {
      await db.query('begin')
      await db.query("set local tactix.loan_move = 'on'")
      await db.query(
        'update players set club_id = $2, owner_club_id = null where id = $1', [m.id, m.home])
      await db.query("set local tactix.loan_move = 'off'")
      await db.query('commit')
    }
    fs.rmSync(MARK)
    console.log(`put ${made.length} borrowed player(s) back where they came from`)
    await db.end()
    return
  }

  const { rows } = await db.query<Row>(`
    select p.id, p.name, p.club_id, c.name as club_name
      from players p join clubs c on c.id = p.club_id
     where p.owner_club_id is null
     order by p.id`)

  const byClub = new Map<string, Row[]>()
  for (const r of rows) {
    if (!byClub.has(r.club_id)) byClub.set(r.club_id, [])
    byClub.get(r.club_id)!.push(r)
  }
  const clubIds = [...byClub.keys()].sort()
  if (clubIds.length < 4) throw new Error('not enough clubs on the bench')

  const host = clubIds[0]
  const hostSurnames = new Set(byClub.get(host)!.map((r) => surnameOf(r.name)))
  const made: { id: string; home: string }[] = []

  /* A -- a visitor whose surname the host already carries */
  let caseA: Row | null = null
  for (const cid of clubIds.slice(1)) {
    const found = byClub.get(cid)!.find((r) => hostSurnames.has(surnameOf(r.name)))
    if (found) { caseA = found; break }
  }
  if (!caseA) throw new Error('no visitor found who shares a surname with the host')

  /* B -- two visitors from different clubs who share a surname with each other */
  let caseB: [Row, Row] | null = null
  outer:
  for (let i = 1; i < clubIds.length; i++) {
    for (let j = i + 1; j < clubIds.length; j++) {
      if (clubIds[i] === caseA.club_id || clubIds[j] === caseA.club_id) continue
      for (const a of byClub.get(clubIds[i])!) {
        const b = byClub.get(clubIds[j])!.find((x) => surnameOf(x.name) === surnameOf(a.name))
        if (b) { caseB = [a, b]; break outer }
      }
    }
  }
  if (!caseB) throw new Error('no pair of visitors found sharing a surname')

  const lend = async (r: Row) => {
    await db.query(
      'update players set club_id = $2, owner_club_id = $3 where id = $1',
      [r.id, host, r.club_id])
    made.push({ id: r.id, home: r.club_id })
  }

  const hostName = byClub.get(host)![0].club_name
  console.log(`HOST CLUB: ${hostName}`)
  console.log()
  console.log('A -- a visitor the host already has a namesake for')
  const clash = byClub.get(host)!.filter((r) => surnameOf(r.name) === surnameOf(caseA.name))
  console.log(`   borrowed  ${caseA.name}  (owned by ${caseA.club_name})`)
  console.log(`   the host already has: ${clash.map((r) => r.name).join(', ')}`)
  await lend(caseA)

  console.log()
  console.log('B -- two visitors who share a surname with each other')
  console.log(`   borrowed  ${caseB[0].name}  (owned by ${caseB[0].club_name})`)
  console.log(`   borrowed  ${caseB[1].name}  (owned by ${caseB[1].club_name})`)
  await lend(caseB[0])
  await lend(caseB[1])

  fs.mkdirSync('.name-cleanup', { recursive: true })
  fs.writeFileSync(MARK, JSON.stringify(made, null, 1))

  const { rows: check } = await db.query(
    `select count(*)::int as n from players
      where club_id is not null and owner_club_id is not null and owner_club_id <> club_id`)
  console.log()
  console.log(`players out on loan on the bench now: ${check[0].n}`)
  console.log(`recorded in ${MARK} so teardown can put them back`)
  await db.end()
}

main().catch((e) => { console.error(e); process.exit(1) })
