/**
 * Tactix FM — run the rename plan on the BENCH, and prove it changed nothing else.
 *
 *   npx --yes tsx sim/plan-renames.ts            # build the plan first
 *   npx --yes tsx sim/apply-renames-to-bench.ts
 *   npx --yes tsx sim/apply-renames-to-bench.ts --undo
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw). requireBenchConnection reads the
 * project ref out of the connection string and requireBenchServer then asks
 * the server itself which project it is, before one statement runs. Production
 * is refused by the server's own answer, not by a substring check.
 *
 * WHY IT IS NOT JUST "RUN THE SQL".
 *
 * The claim this change has to support is that a cleanup touches a NAME and
 * nothing else -- not a rating, not an age, not a club, not a loan, not an
 * appearance, not a coin. A claim like that is worth nothing asserted. So:
 *
 *   1. every column of every player row is read and fingerprinted BEFORE
 *   2. 115 is applied, then the generated rename file
 *   3. every column of every player row is read again
 *   4. the two are compared cell by cell, and the ONLY differences allowed
 *      are `name`, on exactly the ids the plan named
 *
 * It also fingerprints the tables a rename could plausibly disturb -- loans,
 * market_log, transfers, notifications, matches.commentary -- and insists
 * they are untouched, because "history keeps the name it was written with" is
 * the other half of the promise and is just as easy to get wrong.
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { Client } from 'pg'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const BATCH = process.env.NAME_BATCH ?? 'repetition-cleanup-2026-11-29'
const PLAN_SQL = `.name-cleanup/renames-${BATCH}.sql`
const PLAN_CSV = `.name-cleanup/plan-${BATCH}.csv`
const UNDO = process.argv.includes('--undo')
/** --undo --rollback-sql runs supabase/migrations/115_ROLLBACK.sql itself */
const ROLLBACK_SQL = process.argv.includes('--rollback-sql')

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function ok(name: string, cond: boolean, got = '') {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
  return cond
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

type Row = Record<string, unknown>

/** every player, every column, keyed by id */
async function snapshot(db: Client): Promise<Map<string, Row>> {
  const res = await db.query('select * from players order by id')
  const out = new Map<string, Row>()
  for (const r of res.rows as Row[]) out.set(String(r.id), r)
  return out
}

function digest(v: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(v ?? null)).digest('hex').slice(0, 16)
}

/** a fingerprint of a whole table, so "untouched" is checkable */
async function fingerprint(db: Client, sql: string): Promise<string> {
  const res = await db.query(sql)
  return digest(res.rows)
}


/** how many (squad, surname) groups hold more than one man, right now */
async function repeatedSurnameGroups(db: Client): Promise<number> {
  const res = await db.query(`
    with named as (
      select p.id, p.name, p.club_id, p.academy_club_id, p.owner_club_id,
             (regexp_split_to_array(trim(p.name), '\\s+')) as parts
        from players p where p.name is not null
    ), b as (
      select n.*,
             case when n.club_id is not null and (n.owner_club_id is null or n.owner_club_id = n.club_id)
                    then n.club_id
                  when n.club_id is null and n.academy_club_id is not null
                    then n.academy_club_id end as squad_id,
             n.parts[array_length(n.parts, 1)] as surname
        from named n
    )
    select count(*)::int as groups from (
      select squad_id, surname from b where squad_id is not null
       group by 1, 2 having count(*) > 1
    ) x`)
  return res.rows[0].groups as number
}

async function main() {
  env()
  if (!fs.existsSync(PLAN_SQL)) {
    console.error(`no plan at ${PLAN_SQL}. Run: npx --yes tsx sim/plan-renames.ts`)
    process.exit(1)
  }

  const planned = new Map<string, { oldName: string; newName: string }>()
  const csv = fs.readFileSync(PLAN_CSV, 'utf8').split(/\r?\n/).filter((l) => l.trim())
  for (const line of csv.slice(1)) {
    const cells = line.match(/"((?:[^"]|"")*)"|[^,]+/g) ?? []
    const clean = cells.map((c) => c.replace(/^"|"$/g, '').replace(/""/g, '"'))
    planned.set(clean[0], { oldName: clean[4], newName: clean[5] })
  }

  const ref = requireBenchConnection(process.env.TEST_PG)
  const db = new Client({ connectionString: process.env.TEST_PG })
  await db.connect()
  await requireBenchServer(db, ref)

  say(`THE RENAME, ON THE BENCH   batch ${BATCH}`)
  say(`   plan        ${PLAN_SQL}`)
  say(`   players in it ${planned.size}`)
  say(`   mode        ${UNDO ? 'UNDO' : 'APPLY'}`)

  rule('1. EVERYTHING ABOUT EVERY PLAYER, BEFORE')
  const before = await snapshot(db)
  const cols = [...new Set([...before.values()].flatMap((r) => Object.keys(r)))].sort()
  say(`   players ${before.size}, columns ${cols.length}`)
  const histBefore = {
    loans: await fingerprint(db, 'select id, player_id, player_name, owner_club_name, borrow_club_name, status from loans order by id'),
    market_log: await fingerprint(db, 'select id, player_id, player_name, rating, action, coins from market_log order by id'),
    transfers: await fingerprint(db, 'select id, player_id, swap_with_name, from_club_name, to_club_name from transfers order by id'),
    notifications: await fingerprint(db, 'select id, club_id, kind, title, body from notifications order by id'),
    commentary: await fingerprint(db, 'select id, commentary from matches where commentary is not null order by id'),
    clubs: await fingerprint(db, 'select id, name, claimed_by, league_tier from clubs order by id'),
  }
  for (const [k, v] of Object.entries(histBefore)) say(`   ${k.padEnd(14)} ${v}`)
  const groupsBefore = await repeatedSurnameGroups(db)
  say(`   squads reading as the same man: ${groupsBefore} (squad, surname) group(s)`)

  rule(UNDO ? '2. PUTTING THEM BACK' : '2. APPLYING 115 AND THEN THE PLAN')
  if (UNDO && ROLLBACK_SQL) {
    /**
     * THE FILE OLA WOULD ACTUALLY RUN, not a reimplementation of it. An undo
     * written here and an undo written in 115_ROLLBACK.sql could disagree,
     * and the one that matters is the one in the migrations folder -- so this
     * mode runs that file, byte for byte, and then holds it to the same
     * before-and-after comparison.
     */
    const sql = fs.readFileSync('supabase/migrations/115_ROLLBACK.sql', 'utf8')
      .split('\r\n').join('\n')
    if (!sql.includes(`'${BATCH}'`)) {
      console.error(`115_ROLLBACK.sql does not name the batch ${BATCH}. Refusing.`)
      process.exit(1)
    }
    const res = await db.query(sql)
    for (const r of (Array.isArray(res) ? res : [res])) {
      if (r.rows?.length) for (const row of r.rows as Row[]) say(`   ${Object.values(row).join('  ')}`)
    }
    say('   (115_ROLLBACK.sql leaves the records in place, on purpose)')
  } else if (UNDO) {
    const res = await db.query(
      `update players p set name = c.old_name
         from player_name_changes c
        where c.player_id = p.id and c.batch = $1 and p.name = c.new_name`,
      [BATCH],
    )
    say(`   put back: ${res.rowCount}`)
    await db.query('delete from player_name_changes where batch = $1', [BATCH])
    say('   and the records for this batch removed, so the bench is as it was')
  } else {
    const mig = fs.readFileSync('supabase/migrations/115_a_player_can_be_renamed.sql', 'utf8')
    await db.query(mig.split('\r\n').join('\n'))
    say('   115 applied (the table exists)')
    const sql = fs.readFileSync(PLAN_SQL, 'utf8').split('\r\n').join('\n')
    const res = await db.query(sql)
    const sets = Array.isArray(res) ? res : [res]
    for (const r of sets) {
      if (r.rows?.length) {
        for (const row of r.rows as Row[]) say(`   ${Object.values(row).join('  ')}`)
      }
    }
  }

  rule('3. EVERYTHING ABOUT EVERY PLAYER, AFTER')
  const after = await snapshot(db)
  ok('the same players exist, no more and no fewer',
    after.size === before.size, `${before.size} -> ${after.size}`)
  ok('no id changed',
    [...before.keys()].every((id) => after.has(id)),
    [...before.keys()].filter((id) => !after.has(id)).slice(0, 3).join(','))

  /* the cell-by-cell comparison */
  const changedCells = new Map<string, Set<string>>()
  const nameChanged = new Set<string>()
  for (const [id, b] of before) {
    const a = after.get(id)
    if (!a) continue
    for (const c of cols) {
      if (digest(b[c]) === digest(a[c])) continue
      if (!changedCells.has(c)) changedCells.set(c, new Set())
      changedCells.get(c)!.add(id)
      if (c === 'name') nameChanged.add(id)
    }
  }
  const other = [...changedCells.keys()].filter((c) => c !== 'name')
  say(`   columns that changed at all: ${[...changedCells.keys()].join(', ') || 'none'}`)
  ok('ONLY the name column changed, in the whole players table',
    other.length === 0,
    other.map((c) => `${c} (${changedCells.get(c)!.size} rows)`).join('; '))

  if (UNDO) {
    /* an undo that has already run changes nothing, and that is correct --
       the same point the apply side makes below */
    const strays = [...nameChanged].filter((id) => !planned.has(id))
    ok('nobody outside the batch had his name changed', strays.length === 0,
      `${strays.length}: ${strays.slice(0, 3).join(', ')}`)
    say(`   names that moved in THIS run: ${nameChanged.size} `
      + `(${nameChanged.size === 0 ? 'already undone' : 'the undo'})`)
    let wrong = 0
    let gone = 0
    for (const [id, p] of planned) {
      if (!after.has(id)) { gone++; continue }
      if (after.get(id)?.name !== p.oldName) wrong++
    }
    ok('every one still here carries his ORIGINAL name again', wrong === 0, `${wrong} wrong`)
    if (gone > 0) say(`   ${gone} of them no longer exist on the bench (squad replaced since)`)
  } else {
    /**
     * A RERUN MUST CHANGE NOTHING, so this cannot demand that 98 names moved.
     * What it demands is the thing that is true on the first run and on every
     * run after it: nobody outside the plan was touched, and everybody in it
     * ends on the name the plan gave him. The first run reports 98 changed,
     * the second 0, and both are correct -- which is what "safe to run twice"
     * has to mean.
     */
    const strays = [...nameChanged].filter((id) => !planned.has(id))
    ok('nobody outside the plan had his name changed', strays.length === 0,
      `${strays.length}: ${strays.slice(0, 3).join(', ')}`)
    say(`   names that moved in THIS run: ${nameChanged.size} `
      + `(${nameChanged.size === 0 ? 'a rerun -- nothing left to do' : 'the first run'})`)
    let wrong = 0
    for (const [id, p] of planned) if (after.get(id)?.name !== p.newName) wrong++
    ok('every one of them carries the name the plan gave him', wrong === 0, `${wrong} wrong`)
    const rec = await db.query(
      'select count(*)::int as n from player_name_changes where batch = $1', [BATCH])
    ok('and every change is recorded, so it can be undone',
      rec.rows[0].n === planned.size, `${rec.rows[0].n} records, ${planned.size} changes`)
  }

  rule('4. HISTORY IS UNTOUCHED')
  const histAfter = {
    loans: await fingerprint(db, 'select id, player_id, player_name, owner_club_name, borrow_club_name, status from loans order by id'),
    market_log: await fingerprint(db, 'select id, player_id, player_name, rating, action, coins from market_log order by id'),
    transfers: await fingerprint(db, 'select id, player_id, swap_with_name, from_club_name, to_club_name from transfers order by id'),
    notifications: await fingerprint(db, 'select id, club_id, kind, title, body from notifications order by id'),
    commentary: await fingerprint(db, 'select id, commentary from matches where commentary is not null order by id'),
    clubs: await fingerprint(db, 'select id, name, claimed_by, league_tier from clubs order by id'),
  }
  for (const k of Object.keys(histBefore) as (keyof typeof histBefore)[]) {
    ok(`${k} is byte-for-byte what it was`, histBefore[k] === histAfter[k],
      `${histBefore[k]} -> ${histAfter[k]}`)
  }

  rule('5. AND NOW NO SQUAD READS AS THE SAME MAN TWICE')
  {
    /**
     * MEASURED BOTH SIDES OF THE OPERATION, not compared with a number
     * written down earlier. This check used to expect exactly 76 groups back
     * after an undo, which was true on the day it was written and became
     * false the moment a bench squad was replaced with freshly generated
     * players -- 69, and the harness cried wolf. A count taken before and
     * after in the same run cannot go stale.
     */
    const groupsAfter = await repeatedSurnameGroups(db)
    say(`   before ${groupsBefore}, after ${groupsAfter}`)
    if (UNDO) {
      ok('the repetition is back, which is what an undo means',
        groupsAfter >= groupsBefore, `${groupsBefore} -> ${groupsAfter}`)
    } else {
      ok('no squad has a repeated surname left', groupsAfter === 0,
        `${groupsAfter} group(s) still`)
      /* only on the run that actually did the work: a rerun starts from 0
         groups because the first run removed them, and that is the point */
      if (nameChanged.size > 0) {
        ok('and there were some to remove in the first place', groupsBefore > 0,
          'nothing to do')
      } else {
        say('   (a rerun: there was nothing left to remove, which is correct)')
      }
    }
  }

  await db.end()
  say()
  say(fail === 0
    ? (UNDO ? 'UNDONE, and nothing else moved.' : 'APPLIED, and nothing but the name moved.')
    : `${fail} CHECK(S) FAILED.`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
