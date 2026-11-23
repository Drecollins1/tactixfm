/**
 * Tactix FM — line_need() in the database and linesFor() in the app must
 * agree, for every shape the game knows.
 *
 *   npx --yes tsx sim/line-need.ts
 *
 * Bench only, read-only: it calls two immutable functions and writes nothing.
 *
 * WHY THIS EXISTS. 111 needed the formation table in SQL, and the only copy
 * was in lib/aiStyle.ts. A second copy of a table is a second chance to
 * drift, and the drift would be silent -- a computer club quietly protecting
 * four midfielders in a 3-5-2 that wants five, refusing loans nobody could
 * explain. This is the treatment sim/loan-gate.ts gives the return date:
 * check the two against each other rather than trust them to stay in step.
 *
 * It also walks a name the game does NOT know, because the default arm is
 * where a silent disagreement would hide.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import { requireBenchConnection, requireBenchServer } from './benchOnly'
import { linesFor, lineOf } from '../lib/aiStyle'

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

let pass = 0
let fail = 0
const ok = (n: string, c: boolean, got = '') => {
  if (c) pass++; else fail++
  console.log(`   ${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '   -- ' + got}`)
}

/** every shape named in lib/aiStyle.ts, plus two that are not */
const SHAPES = ['4-4-2', '4-3-3', '3-5-2', '5-3-2', '4-2-3-1', '4-5-1',
  'not-a-shape', '']

const POSITIONS = ['GK', 'CB', 'LB', 'RB', 'LWB', 'RWB',
  'CDM', 'CM', 'CAM', 'LM', 'RM', 'ST', 'CF', 'LW', 'RW']

async function main() {
  env()
  const conn = process.env.TEST_PG
  const ref = requireBenchConnection(conn)
  const c = new Client({ connectionString: conn })
  await c.connect()
  try {
    await requireBenchServer(c, ref)

    for (const shape of SHAPES) {
      const want = linesFor(shape)
      const got = (await c.query(
        `select public.line_need($1,'GK')::int  as gk,
                public.line_need($1,'DEF')::int as def,
                public.line_need($1,'MID')::int as mid,
                public.line_need($1,'FWD')::int as fwd`, [shape])).rows[0] as
        Record<string, number>
      const label = shape === '' ? '(empty)' : shape
      ok(`${label}: DEF/MID/FWD agree with linesFor()`,
        got.def === want.def && got.mid === want.mid && got.fwd === want.fwd,
        `sql ${got.def}/${got.mid}/${got.fwd} vs ts ${want.def}/${want.mid}/${want.fwd}`)
      ok(`${label}: one keeper, and the eleven adds up`,
        got.gk === 1 && got.gk + got.def + got.mid + got.fwd === 11,
        `${got.gk}+${got.def}+${got.mid}+${got.fwd}`)
    }

    /* a null formation is a real row value: clubs.selected_formation is
       nullable, and a club that has never chosen one must still be read as
       4-4-2 rather than as nothing at all */
    const nul = (await c.query(
      `select public.line_need(null,'DEF')::int as def,
              public.line_need(null,'MID')::int as mid,
              public.line_need(null,'FWD')::int as fwd`)).rows[0] as Record<string, number>
    ok('a club with no formation chosen is read as 4-4-2',
      nul.def === 4 && nul.mid === 4 && nul.fwd === 2,
      `${nul.def}/${nul.mid}/${nul.fwd}`)

    /* and the line a position belongs to, the other half of the pair */
    for (const p of POSITIONS) {
      const got = await c.query(`select public.position_line($1) as l`, [p])
      ok(`${p} is a ${lineOf(p)} on both sides`,
        String((got.rows[0] as { l: string }).l) === lineOf(p),
        `sql ${String((got.rows[0] as { l: string }).l)} vs ts ${lineOf(p)}`)
    }
  } finally {
    await c.end()
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
