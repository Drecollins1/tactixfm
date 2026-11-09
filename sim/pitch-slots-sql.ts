/**
 * Tactix FM — set_pitch_slots(), against a real PostgreSQL
 *
 *   npx --yes tsx sim/pitch-slots-sql.ts
 *
 * THE BENCH ONLY, AND IT WRITES — to one club, and it puts back exactly
 * what it found. The connection comes from .env.test.local and the project
 * ref is checked before anything runs.
 *
 * WHY A SEPARATE TEST. sim/squad-route.ts proves the ROUTE behaves when a
 * save is refused, against a fake database that refuses the same things.
 * Nothing there proves the real function refuses them -- or, much more
 * importantly, that a refusal leaves the eleven exactly as it was. An
 * arrangement is all-or-nothing, and "all or nothing" is a claim about a
 * transaction, which only a transaction can answer.
 *
 * It is also the first honest test of the migration itself: 085 shipped
 * with a mangled dollar-quote that no amount of reading caught and that
 * failed here in the first second.
 */
import { Client } from 'pg'
import { readFileSync } from 'node:fs'

const BENCH_REF = 'zmbyehqbmvbooxrhxhkw'
const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'

const test: Record<string, string> = {}
for (const line of readFileSync('.env.test.local', 'utf8').split(/\r?\n/)) {
  const at = line.indexOf('=')
  if (at < 1 || line.trim().startsWith('#')) continue
  test[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
}
const pg = test.TEST_PG ?? ''
if (!pg.includes(BENCH_REF) || pg.includes(PRODUCTION_REF)) {
  console.error(`REFUSING TO RUN: that is not the bench (${BENCH_REF}).`)
  process.exit(2)
}

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}
const same = (name: string, got: unknown, want: unknown) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want),
    `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)

const main = async () => {
  const c = new Client({ connectionString: pg })
  await c.connect()
  const q = async (s: string, p: unknown[] = []) => (await c.query(s, p)).rows

  say('set_pitch_slots() AGAINST A REAL POSTGRESQL')

  const club = (await q(
    `select club_id, count(*) as n from players
      where squad_role = 'Starting XI' group by club_id having count(*) = 11
      order by club_id limit 1`))[0]
  if (!club) { console.error('the bench has no club with a full eleven'); process.exit(1) }
  const clubId = club.club_id as string

  const xi = await q(
    `select id, name, pitch_slot from players
      where club_id = $1 and squad_role = 'Starting XI' order by id`, [clubId])
  const ids = xi.map((p) => p.id as string)
  /** exactly what was there when this started, to be put back at the end */
  const before = await q(
    `select id, pitch_slot from players where club_id = $1 order by id`, [clubId])
  say(`   club ${clubId.slice(0, 8)}, eleven of ${ids.length}`)

  /** id -> place, in id order, so two readings can be compared at all. */
  const inOrder = (pairs: [string, number | null][]) =>
    Object.fromEntries([...pairs].sort((x, y) => (x[0] < y[0] ? -1 : 1)))
  const slotsNow = async () => inOrder(
    (await q(`select id, pitch_slot from players where club_id = $1 and squad_role = 'Starting XI'`,
      [clubId])).map((r) => [r.id as string, r.pitch_slot as number | null]))

  const call = async (places: { playerId: string; slot: number }[]) => {
    try {
      const rows = await q('select set_pitch_slots($1, $2::jsonb) as n', [clubId, JSON.stringify(places)])
      return { ok: true as const, n: Number(rows[0].n) }
    } catch (e) {
      return { ok: false as const, message: (e as Error).message }
    }
  }

  try {
    /* --------------------------------------------------------------- 1 */
    rule('1. A WHOLE ARRANGEMENT GOES IN')
    const mine = ids.map((playerId, i) => ({ playerId, slot: i }))
    const first = await call(mine)
    same('it reports eleven men moved', first.ok && first.n, 11)
    same('and eleven men hold the places they were given',
      await slotsNow(), inOrder(mine.map((m) => [m.playerId, m.slot])))

    /* --------------------------------------------------------------- 2 */
    rule('2. A REFUSAL LEAVES THE ELEVEN EXACTLY AS IT WAS')
    /**
     * The claim the route makes to the manager -- "Nothing was
     * half-written" -- and the only one that cannot be tested anywhere but
     * here. Each bad arrangement below is a COMPLETE one with one thing
     * wrong, so the function gets far enough to be tempted.
     */
    const good = await slotsNow()

    const twoInOne = mine.map((m, i) => (i === 0 ? { ...m, slot: 1 } : m))
    const a = await call(twoInOne)
    ok('two men in one place is refused',
      !a.ok && /BAD_PLACES: two players cannot stand/.test(a.message), a.ok ? 'it was allowed' : a.message)
    same('and not one man moved', await slotsNow(), good)

    const twice = [...mine.slice(0, 10), { playerId: ids[0], slot: 10 }]
    const b = await call(twice)
    ok('a man in two places is refused',
      !b.ok && /BAD_PLACES: a player was given two places/.test(b.message), b.ok ? 'allowed' : b.message)
    same('and not one man moved', await slotsNow(), good)

    const short = mine.slice(0, 10)
    const d = await call(short)
    ok('an arrangement missing a man is refused',
      !d.ok && /BAD_PLACES: an arrangement must place all 11/.test(d.message), d.ok ? 'allowed' : d.message)
    same('and not one man moved', await slotsNow(), good)

    const offPitch = mine.map((m, i) => (i === 0 ? { ...m, slot: 11 } : m))
    const e = await call(offPitch)
    ok('a place off the pitch is refused',
      !e.ok && /BAD_PLACES: that is not a place on the pitch/.test(e.message), e.ok ? 'allowed' : e.message)
    same('and not one man moved', await slotsNow(), good)

    const outsider = (await q(
      `select id from players where club_id = $1 and squad_role <> 'Starting XI' limit 1`,
      [clubId]))[0]
    if (outsider) {
      const stranger = mine.map((m, i) =>
        (i === 0 ? { playerId: outsider.id as string, slot: 0 } : m))
      const g = await call(stranger)
      ok('a man outside the eleven is refused',
        !g.ok && /BAD_PLACES: one of those players is not in your Starting XI/.test(g.message),
        g.ok ? 'allowed' : g.message)
      same('and not one man moved', await slotsNow(), good)
    }

    const h = await call([])
    ok('an empty arrangement is refused',
      !h.ok && /BAD_PLACES/.test(h.message), h.ok ? 'allowed' : h.message)
    same('and not one man moved', await slotsNow(), good)

    /* --------------------------------------------------------------- 3 */
    rule('3. NOBODY OUTSIDE THE ELEVEN KEEPS A PLACE')
    if (outsider) {
      await q('update players set pitch_slot = 7 where id = $1', [outsider.id])
      const after = await call(mine)
      ok('a save goes through', after.ok)
      const held = (await q('select pitch_slot from players where id = $1', [outsider.id]))[0]
      same('and the man on the bench no longer holds one', held.pitch_slot, null)
    }

    /* --------------------------------------------------------------- 4 */
    rule('4. THE COLUMN ITSELF REFUSES A PLACE THAT IS NOT ON THE PITCH')
    let constrained = false
    try {
      await q('update players set pitch_slot = 11 where id = $1', [ids[0]])
    } catch (err) {
      constrained = /check constraint/i.test((err as Error).message)
    }
    ok('0 to 10, enforced by the table and not only by the function', constrained)
  } finally {
    /* put the club back exactly as it was found */
    for (const row of before) {
      await q('update players set pitch_slot = $2 where id = $1',
        [row.id, row.pitch_slot])
    }
    const after = await q(
      `select id, pitch_slot from players where club_id = $1 order by id`, [clubId])
    same('THE CLUB IS AS IT WAS FOUND', after, before)
    await c.end()
  }

  say()
  say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
  if (fail) process.exit(1)
}

main().catch((e) => { console.error(e); process.exit(1) })
