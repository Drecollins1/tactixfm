/**
 * Tactix FM — a snapshot either side of the 069/070 correction.
 *
 *   npx --yes tsx sim/before-after.ts save <file>     take the snapshot
 *   npx --yes tsx sim/before-after.ts check <file>    compare against it
 *
 * READ ONLY both ways. It records every manager's coins, every club's
 * starting eleven, and the twelve transfer rows the repair touches, so that
 * "no coin balance moved" and "nobody lost a starter" are checked rather
 * than asserted.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'
import { readFileSync, writeFileSync } from 'node:fs'

const IDS = [
  '32a6830d-cf21-4509-8913-f5c6b669f53e', '327c6111-867d-48b4-b5de-b183368089bc',
  '57721aba-715b-4e0a-a630-97398e7f77d8', '4c8e409c-9c9c-40a2-bc3b-dc4aafd3999b',
  'eec280e4-5679-4d14-9319-c17e5642a702', '5d17bd5e-c938-4c6e-9d37-39606c7143c7',
  '53e840f1-850e-4128-9cc9-5fe7801eebf3', '13f328d9-5c0a-4741-94c9-402d907defd4',
  '76fe5914-13d9-42ae-9157-31a0b69ca6cd', '46cd57ab-b782-4b0b-86f5-634c1d9d3e8e',
  '1f636874-ac1b-4fec-b0ee-c00e8dcf9436', '9e3ee9f3-1bbf-4a8d-accd-03795f3609df',
]

async function page<T>(table: string, cols: string): Promise<T[]> {
  const { count } = await db.from(table).select('id', { count: 'exact', head: true })
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).order('id').range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...(data ?? []) as T[])
    if (!data || data.length < 1000) break
  }
  if (out.length !== count) throw new Error(`${table}: read ${out.length} of ${count}`)
  return out
}

async function take() {
  const managers = await page<{ id: string; coins: number }>('managers', 'id, coins')
  const players = await page<{ id: string; club_id: string | null; squad_role: string | null }>(
    'players', 'id, club_id, squad_role')
  const { data: rows } = await db.from('transfers')
    .select('id, price, swap_with, transfer_type, player_id').in('id', IDS).order('id')
  const { count: transfers } = await db.from('transfers').select('id', { count: 'exact', head: true })

  const xi: Record<string, number> = {}
  for (const p of players) {
    if (p.club_id && p.squad_role === 'Starting XI') xi[p.club_id] = (xi[p.club_id] ?? 0) + 1
  }
  return {
    at: new Date().toISOString(),
    coins: Object.fromEntries(managers.map((m) => [m.id, Number(m.coins ?? 0)])),
    xi,
    players: players.length,
    transfers,
    rows: (rows ?? []).map((r) => ({
      id: r.id as string, price: Number(r.price), swap_with: (r.swap_with as string) ?? null,
    })),
  }
}

;(async () => {
  const [mode, file] = process.argv.slice(2)
  if (mode === 'save') {
    const s = await take()
    writeFileSync(file, JSON.stringify(s, null, 1))
    console.log(`snapshot at ${s.at}`)
    console.log(`  managers ${Object.keys(s.coins).length} | clubs with an eleven ${Object.keys(s.xi).length}` +
      ` | players ${s.players} | transfers ${s.transfers}`)
    console.log(`  the twelve rows: ${s.rows.map((r) => r.price).join(', ')}`)
    console.log(`  swap_with set on ${s.rows.filter((r) => r.swap_with).length} of ${s.rows.length}`)
    return
  }

  const was = JSON.parse(readFileSync(file, 'utf8')) as Awaited<ReturnType<typeof take>>
  const now = await take()
  let bad = 0
  const ok = (name: string, cond: boolean, got = '') => {
    console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
    if (!cond) bad++
  }

  console.log(`before ${was.at}`)
  console.log(`after  ${now.at}`)
  console.log('')

  const moved = Object.keys(was.coins).filter((id) => was.coins[id] !== now.coins[id])
  ok('no manager\'s coins moved', moved.length === 0,
    moved.map((id) => `${id.slice(0, 8)} ${was.coins[id]} -> ${now.coins[id]}`).join(', '))

  const shrank = Object.keys(was.xi).filter((id) => was.xi[id] !== now.xi[id])
  ok('every club still fields the same eleven', shrank.length === 0,
    shrank.map((id) => `${id.slice(0, 8)} ${was.xi[id]} -> ${now.xi[id]}`).join(', '))
  ok('and all of them field exactly 11',
    Object.values(now.xi).every((n) => n === 11), 'some club is short')

  ok('no transfer row was added or removed', was.transfers === now.transfers,
    `${was.transfers} -> ${now.transfers}`)
  ok('no player was added or removed', was.players === now.players,
    `${was.players} -> ${now.players}`)

  const byId = new Map(now.rows.map((r) => [r.id, r]))
  const pairFee = new Map<string, number[]>()
  for (const r of now.rows) {
    const key = String(Math.floor(IDS.indexOf(r.id) / 2))
    pairFee.set(key, [...(pairFee.get(key) ?? []), r.price])
  }
  ok('all twelve rows now name the other man',
    now.rows.length === 12 && now.rows.every((r) => r.swap_with !== null),
    `${now.rows.filter((r) => r.swap_with).length} of ${now.rows.length}`)
  ok('each pair carries one fee and one zero',
    [...pairFee.values()].every((p) => p.length === 2 && p.filter((x) => x > 0).length === 1),
    [...pairFee.values()].map((p) => p.join('/')).join('  '))
  ok('the fee kept is the one that was recorded twice',
    IDS.every((id, i) => i % 2 === 1
      ? byId.get(id)!.price === 0
      : byId.get(id)!.price === was.rows.find((r) => r.id === id)!.price),
    now.rows.map((r) => r.price).join(', '))

  console.log('')
  console.log(bad === 0 ? 'Everything that should not have moved did not move.' : `${bad} check(s) failed.`)
  process.exit(bad === 0 ? 0 : 1)
})()
