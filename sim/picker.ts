import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

type Row = { season_id: string | null; season_number: number | null; league_id: string | null; league_name: string | null; is_current: boolean }

let bad = 0
const say = (w: string, ok: boolean, d = '') => { if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${w}${d ? '  ->  ' + d : ''}`) }

async function main() {
  const { data: clubs } = await db.from('clubs').select('id, name, claimed_by')
  const managed = (clubs ?? []).filter((c) => c.claimed_by)

  console.log('=== THE PICKER, FOR EVERY MANAGED CLUB ===')
  let nullRows = 0, missingCurrent = 0, wrongDefault = 0
  for (const c of managed) {
    const { data } = await db.rpc('seasons_for_club', { p_club: c.id })
    const rows = (data ?? []) as Row[]
    // the route sorts by season_number desc and takes [0] as the default
    const sorted = [...rows].sort((a, b) => (b.season_number ?? 0) - (a.season_number ?? 0))
    const def = sorted[0]
    const nulls = rows.filter((r) => r.season_id === null || r.season_number === null)
    const current = rows.filter((r) => r.is_current)
    nullRows += nulls.length
    if (current.length !== 1) missingCurrent++
    if (def?.season_number !== 9) wrongDefault++
    console.log(
      `  ${String(c.name).padEnd(18)} default season ${def?.season_number ?? '-'} ` +
        `(${def?.league_name ?? '-'})   rows ${rows.length}   nulls ${nulls.length}   current ${current.length}`,
    )
  }

  console.log('\n=== CHECKS ===')
  say('no blank entry for any club', nullRows === 0, `${nullRows} null rows`)
  say('exactly one current season each', missingCurrent === 0, `${missingCurrent} wrong`)
  say('the picker defaults to season 9, not 8', wrongDefault === 0, `${wrongDefault} wrong`)

  // Da Newbreed in detail
  const mine = managed.find((c) => c.name === 'Da Newbreed FC')!
  const { data: d } = await db.rpc('seasons_for_club', { p_club: mine.id })
  console.log('\n=== DA NEWBREED FC ===')
  for (const r of (d ?? []) as Row[]) {
    console.log(`  season ${r.season_number}  ${r.league_name}  ${r.is_current ? 'CURRENT' : 'history'}`)
  }
  const rows = (d ?? []) as Row[]
  say('season 9 is present and current',
    rows.some((r) => r.season_number === 9 && r.is_current))
  say('season 8 is still available as history',
    rows.some((r) => r.season_number === 8 && !r.is_current))

  // the friendly must not appear
  const { count: friendlies } = await db.from('matches')
    .select('id', { count: 'exact', head: true }).eq('is_friendly', true).eq('status', 'completed')
  say('his completed friendlies produce no entry', rows.every((r) => r.season_id !== null),
    `${friendlies} completed friendlies exist`)

  // every club, including the 65 AI ones, with no matches this season
  let noMatchOk = 0
  for (const c of (clubs ?? [])) {
    const { data: r } = await db.rpc('seasons_for_club', { p_club: c.id })
    if (((r ?? []) as Row[]).some((x) => x.is_current && x.season_number === 9)) noMatchOk++
  }
  say('all 80 clubs see season 9 with no matches played', noMatchOk === (clubs ?? []).length,
    `${noMatchOk} of ${(clubs ?? []).length}`)

  console.log(bad === 0 ? '\nALL PASSED' : `\n${bad} FAILED`)
}
main()
