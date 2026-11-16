/**
 * Tactix FM — does 107 replace ONE constraint, and only the right one?
 *
 *   npx --yes tsx sim/instructions-constraint-107.ts
 *
 * THE BENCH ONLY. It rearranges `players`' check constraints and puts them
 * back, so it goes through the same two guards every writing harness uses.
 *
 * WHY THIS EXISTS. 107's first draft dropped every check constraint on
 * `players` whose definition mentioned `instruction`, then added its own.
 * That works on the database we happen to have and quietly deletes any rule
 * we do not: a later "not blank", a hand-added hotfix, anything. The
 * rewritten 107 reads the definition of the one constraint it owns, compares
 * it to 106's character for character, and refuses anything else.
 *
 * SO THIS PROVES FOUR THINGS, each against the real file:
 *   1. from 106's state it widens the column, and an UNRELATED constraint
 *      that also mentions `instruction` is still there afterwards
 *   2. saved values ('behind') are untouched across the change
 *   3. run again on its own result it does nothing and says so
 *   4. shown a definition it does not recognise, or none at all, it RAISES
 *      and changes nothing
 *
 * Everything it does to the bench is undone before it returns, except the
 * widened constraint itself, which is 107 applied and is meant to stay.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

const FILE = 'supabase/migrations/107_the_rest_of_the_side_can_be_told_something.sql'
const MIGRATION = readFileSync(FILE, 'utf8')
const SPARE = 'players_instruction_not_blank'

const WAS = "CHECK (((instruction IS NULL) OR (instruction = ANY (ARRAY['behind'::text, 'hold'::text]))))"
const WANTED = "CHECK (((instruction IS NULL) OR (instruction = ANY (ARRAY['behind'::text, 'hold'::text, 'press'::text, 'bringout'::text]))))"

let failures = 0
function check(what: string, ok: boolean, detail = '') {
  if (!ok) failures++
  console.log(`   ${ok ? 'ok  ' : 'FAIL'}  ${what}${detail ? `  -- ${detail}` : ''}`)
}

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

async function defOf(c: Client, name: string): Promise<string | null> {
  const r = await c.query(
    `select pg_get_constraintdef(oid) as d from pg_constraint
      where conrelid = 'public.players'::regclass and contype = 'c' and conname = $1`, [name])
  return r.rows.length ? String((r.rows[0] as { d: string }).d) : null
}

async function main() {
  env()
  const conn = process.env.TEST_PG
  if (!conn) throw new Error('TEST_PG is not set; .env.test.local is where it lives')
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    const before = await defOf(c, 'players_instruction_check')
    console.log(`the bench has: ${before ?? 'NOTHING'}\n`)

    // ---- put the bench back to 106, and plant an unrelated rule beside it
    console.log("ARRANGING: 106's constraint, plus an unrelated one on the same column")
    await c.query('begin')
    await c.query('alter table players drop constraint if exists players_instruction_check')
    await c.query(`alter table players add constraint players_instruction_check
                     check (instruction is null or instruction in ('behind', 'hold'))`)
    await c.query(`alter table players drop constraint if exists ${SPARE}`)
    await c.query(`alter table players add constraint ${SPARE}
                     check (instruction is null or length(instruction) > 0)`)
    await c.query('commit')
    check("106's constraint is back", (await defOf(c, 'players_instruction_check')) === WAS)
    check('the unrelated constraint is planted', (await defOf(c, SPARE)) !== null)

    // a saved value to carry across the change
    const victim = (await c.query(
      `select id from players where squad_role = 'Starting XI'
        and position in ('ST','CF','LW','RW') order by id limit 1`)).rows[0] as { id: string }
    if (!victim) throw new Error('no forward on the bench to park a value on')
    await c.query(`update players set instruction = 'behind' where id = $1`, [victim.id])
    console.log('')

    // ---- 1 & 2: the real file, from the real 106 state
    console.log('1. APPLYING THE REAL 107')
    await c.query(MIGRATION)
    check('the column is widened', (await defOf(c, 'players_instruction_check')) === WANTED)
    check('the UNRELATED constraint survived', (await defOf(c, SPARE)) !== null,
      (await defOf(c, SPARE)) ?? 'GONE')
    const kept = (await c.query('select instruction from players where id = $1', [victim.id]))
      .rows[0] as { instruction: string | null }
    check("a saved 'behind' is untouched", kept.instruction === 'behind', String(kept.instruction))
    const both = (await c.query(
      `select count(*) filter (where pg_get_constraintdef(oid) ilike '%instruction%') as n
         from pg_constraint where conrelid = 'public.players'::regclass and contype = 'c'`))
      .rows[0] as { n: string }
    check('both constraints mentioning the column are present', Number(both.n) === 2, `${both.n} found`)
    console.log('')

    // ---- 3: run it again
    console.log('2. APPLYING IT A SECOND TIME, on its own result')
    let said = ''
    c.on('notice', (n) => { said += n.message ?? '' })
    await c.query(MIGRATION)
    check('it does not throw', true)
    check('it says it has already been applied', said.includes('already been applied'), said.trim())
    check('the constraint is unchanged', (await defOf(c, 'players_instruction_check')) === WANTED)
    console.log('')

    // ---- 4: a definition it does not recognise
    console.log('3. SHOWN A CONSTRAINT IT DOES NOT RECOGNISE')
    await c.query('begin')
    await c.query('alter table players drop constraint players_instruction_check')
    await c.query(`alter table players add constraint players_instruction_check
                     check (instruction is null or instruction in ('behind'))`)
    let raised = ''
    try { await c.query(MIGRATION) } catch (e) { raised = (e as Error).message }
    check('it REFUSES', raised.includes('not what 106 left'), raised.split('\n')[0] || 'no error')
    await c.query('rollback')
    check('nothing changed', (await defOf(c, 'players_instruction_check')) === WANTED)
    console.log('')

    console.log('4. SHOWN NO CONSTRAINT AT ALL')
    await c.query('begin')
    await c.query('alter table players drop constraint players_instruction_check')
    raised = ''
    try { await c.query(MIGRATION) } catch (e) { raised = (e as Error).message }
    check('it REFUSES', raised.includes('will not invent one'), raised.split('\n')[0] || 'no error')
    await c.query('rollback')
    check('nothing changed', (await defOf(c, 'players_instruction_check')) === WANTED)
    console.log('')

    // ---- put the bench back: the widened constraint stays, the rest goes
    console.log('RESTORING THE BENCH')
    await c.query('update players set instruction = null where id = $1', [victim.id])
    await c.query(`alter table players drop constraint if exists ${SPARE}`)
    const left = (await c.query(
      `select count(*) as n from players where instruction is not null`)).rows[0] as { n: string }
    check('no instruction is saved on the bench', Number(left.n) === 0, `${left.n} set`)
    check('the planted constraint is gone', (await defOf(c, SPARE)) === null)
    check('107 is left applied', (await defOf(c, 'players_instruction_check')) === WANTED)

    console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
    if (failures) process.exitCode = 1
  } finally {
    await c.end()
  }
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
