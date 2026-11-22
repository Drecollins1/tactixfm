/**
 * Tactix FM — the defaults the hand-made `offers` table is missing
 *
 *   npx --yes tsx sim/bench-offer-defaults.ts           report
 *   npx --yes tsx sim/bench-offer-defaults.ts --apply   and set them
 *
 * `offers` was made by hand, so no migration describes it and the bench's
 * copy and production's are only as alike as somebody made them. The
 * COLUMNS were put right by sim/bench-hand-made-columns.ts; this is about a
 * DEFAULT, which is the same class of divergence and just as invisible.
 *
 * HOW IT SURFACED. Section X3 of the loan harness asserted that a purchase
 * refused for want of coins leaves its offer `pending`, and read back null.
 * The row was there; its status had never been set. make_offer inserts
 *
 *     insert into offers (player_id, from_club_id, to_club_id, fee, swap_player_id)
 *
 * and names no status at all, so on production the column default supplies
 * 'pending' and on this bench it supplied nothing. Everything that reads
 * `status in ('pending','countered')` -- the inbox, ALREADY_OFFERED,
 * expire_offers, respond_offer -- is therefore testing something weaker here
 * than it tests in the live game: with a null status, ALREADY_OFFERED can
 * never fire, and an offer can be made for the same player twice.
 *
 * So this is not tidying up after a test. A bench whose offers have no
 * status cannot be used to make any claim at all about the offer paths, and
 * three of the loan tests run through complete_offer.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'

function env() {
  for (const file of ['.env.test.local', '.env.local']) {
    let t = ''
    try { t = readFileSync(file, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

/** column, the default it must carry, and who depends on it */
const WANTED: [string, string, string, string][] = [
  ['offers', 'status', `'pending'::text`,
    `respond_offer, expire_offers, make_offer's ALREADY_OFFERED and the inbox`
    + ` all test status in ('pending','countered')`],
]

async function main() {
  const apply = process.argv.includes('--apply')
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)
    for (const [table, col, want, why] of WANTED) {
      const r = await c.query(
        `select column_default, is_nullable from information_schema.columns
          where table_schema='public' and table_name=$1 and column_name=$2`,
        [table, col])
      if (r.rows.length === 0) {
        console.log(`${table}.${col}: THE COLUMN DOES NOT EXIST -- run sim/bench-hand-made-columns.ts`)
        continue
      }
      const have = (r.rows[0] as { column_default: string | null }).column_default
      console.log(`${table}.${col}`)
      console.log(`   default now:    ${have === null ? '(none)' : have}`)
      console.log(`   default wanted: ${want}`)
      console.log(`   why:            ${why}`)
      if (have !== null && have.includes(want.replace(/::text$/, ''))) {
        console.log('   already right.')
        continue
      }
      if (!apply) { console.log('   pass --apply to set it.'); continue }
      await c.query(`alter table public.${table} alter column ${col} set default ${want}`)
      /* and the rows already there with nothing in it */
      const fixed = await c.query(
        `update public.${table} set ${col} = ${want} where ${col} is null`)
      const now = await c.query(
        `select column_default from information_schema.columns
          where table_schema='public' and table_name=$1 and column_name=$2`,
        [table, col])
      console.log(`   SET: ${String((now.rows[0] as { column_default: string }).column_default)}`)
      console.log(`   and ${fixed.rowCount ?? 0} existing rows with no ${col} were given it`)
      /* 042 says `status text not null default 'pending'`, so the not-null
         goes back too -- it is the half of the declaration that would let a
         null in again tomorrow */
      await c.query(`alter table public.${table} alter column ${col} set not null`)
      const nn = await c.query(
        `select is_nullable from information_schema.columns
          where table_schema='public' and table_name=$1 and column_name=$2`,
        [table, col])
      console.log(`   nullable now: ${String((nn.rows[0] as { is_nullable: string }).is_nullable)}`
        + ' (042 declares it not null)')
    }
    const nulls = await c.query(
      `select count(*)::int as n from offers where status is null`)
    console.log(`\noffers with no status: ${String((nulls.rows[0] as { n: number }).n)}`)
    if (!apply) console.log('REPORT ONLY. Nothing was written.')
  } finally { await c.end() }
}
main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
