/**
 * Tactix FM — does the repair block do exactly what it claims?
 *
 *   npx --yes tsx sim/repair-test.ts
 *
 * pglite is a devDependency: PostgreSQL compiled to WASM, in this process,
 * nothing to install or run. It is in package.json because tsconfig covers
 * sim/ -- next build type-checks these files, so a dependency kept out of
 * the manifest builds here and fails on Vercel, which is exactly what it
 * did.
 *
 * Runs the generated block against a throwaway Postgres in this process,
 * seeded with the twelve rows in the broken state production holds today.
 * Three runs:
 *
 *   1. on the broken rows            -> twelve updated, values correct
 *   2. straight afterwards           -> aborts, and nothing moves
 *   3. with one row's price nudged   -> aborts, and the other eleven are
 *                                       left exactly as they were
 *
 * Run 3 is the one that matters: it proves all-or-nothing rather than
 * eleven-out-of-twelve.
 */
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** the block from migration 070, or a file named on the command line */
function block(): string {
  if (process.argv[2]) return readFileSync(process.argv[2], 'utf8')
  const sql = readFileSync(
    join(import.meta.dirname ?? __dirname, '..', 'supabase', 'migrations',
         '070_the_six_swaps_say_what_was_paid.sql'), 'utf8')
  const open = 'do $' + 'repair$'
  const close = '$' + 'repair$;'
  const start = sql.indexOf(open)
  const end = sql.indexOf(close, start)
  if (start < 0 || end < 0) throw new Error('no repair block in 070')
  return sql.slice(start, end + close.length)
}
const BLOCK = block()

/** the twelve rows exactly as production holds them, from the generator */
const ROWS: [string, number][] = [
  ['32a6830d-cf21-4509-8913-f5c6b669f53e', 51600],
  ['327c6111-867d-48b4-b5de-b183368089bc', 51600],
  ['57721aba-715b-4e0a-a630-97398e7f77d8', 23750],
  ['4c8e409c-9c9c-40a2-bc3b-dc4aafd3999b', 23750],
  ['eec280e4-5679-4d14-9319-c17e5642a702', 39000],
  ['5d17bd5e-c938-4c6e-9d37-39606c7143c7', 39000],
  ['53e840f1-850e-4128-9cc9-5fe7801eebf3', 287350],
  ['13f328d9-5c0a-4741-94c9-402d907defd4', 287350],
  ['76fe5914-13d9-42ae-9157-31a0b69ca6cd', 73100],
  ['46cd57ab-b782-4b0b-86f5-634c1d9d3e8e', 73100],
  ['1f636874-ac1b-4fec-b0ee-c00e8dcf9436', 298600],
  ['9e3ee9f3-1bbf-4a8d-accd-03795f3609df', 298600],
]
/** what each must become: the first of each pair keeps the fee, the second goes to 0 */
const WANT = ROWS.map(([id, p], i) => [id, i % 2 === 0 ? p : 0] as [string, number])

/** a row the block must not touch, to prove the blast radius */
const BYSTANDER = '00000000-0000-4000-8000-0000000000ff'

const SCHEMA = `
create table transfers (
  id uuid primary key, player_id uuid, from_club_id uuid, to_club_id uuid,
  price integer, transfer_type text, status text, season_id uuid,
  created_at timestamptz default now(), swap_with uuid);
`

const seed = () =>
  `delete from transfers;\n` +
  ROWS.map(([id, price]) =>
    `insert into transfers (id, price, transfer_type, swap_with) values ('${id}', ${price}, 'swap', null);`).join('\n') +
  `\ninsert into transfers (id, price, transfer_type, swap_with) values ('${BYSTANDER}', 999, 'swap', null);`

let fail = 0
const ok = (name: string, cond: boolean, got = '') => {
  console.log(`    ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

;(async () => {
  const db = await PGlite.create()
  await db.exec(SCHEMA)

  const state = async () => {
    const r = await db.query<{ id: string; price: number; swap_with: string | null }>(
      'select id, price, swap_with from transfers order by id')
    return r.rows
  }
  const apply = async (): Promise<string | null> => {
    try { await db.exec(BLOCK); return null } catch (e) {
      return (e instanceof Error ? e.message : String(e)).replace(/^.*?:\s*/, '').trim()
    }
  }

  console.log('the repair block, against a throwaway Postgres. Nothing touches Supabase.')

  console.log('')
  console.log('  1. on the rows as production holds them')
  await db.exec(seed())
  let err = await apply()
  ok('it completed', err === null, err ?? '')
  {
    const now = new Map((await state()).map((r) => [r.id, r]))
    const wrong = WANT.filter(([id, p]) => Number(now.get(id)?.price) !== p)
    ok('all twelve carry the right price', wrong.length === 0,
      wrong.map(([id, p]) => `${id.slice(0, 8)} want ${p} got ${now.get(id)?.price}`).join(', '))
    ok('all twelve now name the other man',
      ROWS.every(([id]) => now.get(id)?.swap_with !== null), 'some still null')
    ok('six fees survive, six rows go to zero',
      WANT.filter(([, p]) => p > 0).length === 6 &&
      ROWS.filter(([id]) => Number(now.get(id)?.price) === 0).length === 6,
      'the split is wrong')
    const by = now.get(BYSTANDER)!
    ok('the unrelated swap row is untouched', Number(by.price) === 999 && by.swap_with === null,
      `price ${by.price}`)
  }

  console.log('')
  console.log('  2. run a second time, on rows already repaired')
  const beforeTwo = await state()
  err = await apply()
  ok('it refuses', err !== null && /expected 12/.test(err), err ?? 'it ran again')
  ok('and nothing moved', JSON.stringify(await state()) === JSON.stringify(beforeTwo), 'rows changed')

  console.log('')
  console.log('  3. one row no longer holds the price the block expects')
  await db.exec(seed())
  await db.exec(`update transfers set price = 12345 where id = '${ROWS[4][0]}';`)
  const beforeThree = await state()
  err = await apply()
  ok('it refuses', err !== null && /expected 12/.test(err), err ?? 'it ran anyway')
  ok('and the other eleven are left exactly as they were',
    JSON.stringify(await state()) === JSON.stringify(beforeThree), 'some rows were changed')
  if (err) console.log('          ' + err)

  await db.close()
  console.log('')
  console.log(fail === 0 ? 'the block is all-or-nothing and idempotent.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
