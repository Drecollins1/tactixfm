/**
 * Tactix FM — is there a goalkeeper to buy, in every tier? (chat 60)
 *
 *   npx --yes tsx sim/goalkeeper-supply.ts
 *
 * READ ONLY AGAINST PRODUCTION. Counts and arithmetic; no insert, update
 * or delete, and the project ref is checked before anything is read.
 *
 * WHY. The retirement change removes this line from lib/ageing.ts:
 *
 *   while (squad.filter((x) => x.position === 'GK').length < 2)
 *     addYouth('GK', 'Reserve')
 *
 * which is the rollover GUARANTEEING every human club two goalkeepers by
 * generating them out of nothing. Ola's instruction is that it goes. Once
 * it does, the transfer market is the only place a human club can get a
 * keeper -- and buy_player sells only within a club's own tier.
 *
 * So the question is not "are there keepers anywhere". It is: in each
 * tier, does supply cover the demand retirement creates, season after
 * season, given how the pool refills?
 *
 * THE REFILL DOES NOT GUARANTEE KEEPERS. topUpPool() in app/api/market
 * keeps a tier at POOL_SIZE = 30 free agents by shuffling a balanced
 * thirty -- SELECTION_POOL_SHAPE, of which exactly 3 are GK -- and taking
 * however many are missing. So about one refilled player in ten is a
 * keeper, by chance, and managers buy keepers in preference to the rest.
 * The COUNT is topped up; the SHAPE is not.
 */
import './env'
import { createClient } from '@supabase/supabase-js'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
if (!url.includes(PRODUCTION_REF)) {
  console.error('This reads production. Point it there or not at all.')
  process.exit(2)
}
const db = createClient(url, process.env.SUPABASE_SECRET_KEY as string, {
  auth: { persistSession: false },
})

/** lib/ageing.ts, so the projection uses the game's own curve. */
const RETIRE_CHANCE: Record<number, number> = {
  33: 0.1, 34: 0.25, 35: 0.45, 36: 0.7, 37: 0.9,
}
const retireChance = (age: number) => (age >= 38 ? 1 : RETIRE_CHANCE[age] ?? 0)

/** app/api/market/route.ts and lib/playerGenerator.ts */
const POOL_SIZE = 30
const GK_PER_REFILL = 3 / 30

interface P {
  id: string
  club_id: string | null
  market_tier: string | null
  position: string
  age: number
  squad_role: string | null
  injured_for: number | null
  retiring: boolean | null
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const pad = (v: unknown, n: number) => String(v).padStart(n)

async function main() {
  const { data: clubs, error: clubErr } = await db
    .from('clubs').select('id, name, league_tier, claimed_by')
  if (clubErr) throw new Error(clubErr.message)

  /**
   * PAGED. There are 2,600+ players and PostgREST caps a response at
   * 1,000. The unpaged version of a query like this once reported 77 clubs
   * unable to field a side, which was the missing pages and not the game.
   */
  const players: P[] = []
  for (let p = 0; ; p++) {
    const { data, error } = await db
      .from('players')
      .select('id, club_id, market_tier, position, age, squad_role, injured_for, retiring')
      .is('retired_at', null)
      .order('id', { ascending: true })
      .range(p * 1000, p * 1000 + 999)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) break
    players.push(...(data as unknown as P[]))
    if (data.length < 1000) break
  }

  say('GOALKEEPER SUPPLY, BEFORE ACTIVATION')
  say(`clubs: ${clubs?.length}   players read: ${players.length}`)

  const byClub = new Map<string, P[]>()
  for (const p of players) {
    if (!p.club_id) continue
    const k = String(p.club_id)
    if (!byClub.has(k)) byClub.set(k, [])
    byClub.get(k)!.push(p)
  }

  const tiers = [...new Set((clubs ?? []).map((c) => String(c.league_tier)))].sort()
  const supply: Record<string, number> = {}

  /* ------------------------------------------------------------------ 1 */
  rule('1. THE POOL, AND WHAT IT HOLDS')
  say('              free agents   keepers   share   a balanced 30 holds')
  for (const t of tiers) {
    const free = players.filter((p) => !p.club_id && p.market_tier === t)
    const gk = free.filter((p) => p.position === 'GK')
    supply[t] = gk.length
    const want = POOL_SIZE * GK_PER_REFILL
    say(`   ${t.padEnd(10)}${pad(free.length, 8)}${pad(gk.length, 10)}`
      + `${pad((gk.length / Math.max(1, free.length) * 100).toFixed(0) + '%', 8)}`
      + `${pad(want.toFixed(0), 10)}${gk.length < want ? '   <- below it' : ''}`)
  }
  say()
  say('   The refill keeps the COUNT at 30. The shape it draws from is 3 GK')
  say('   in 30, shuffled and sliced, so roughly one keeper in ten arrives by')
  say('   chance and none is guaranteed. Managers buy keepers in preference')
  say('   to the rest, so the share drifts down between refills.')

  /* ------------------------------------------------------------------ 2 */
  rule('2. HOW THIN THE CLUBS THEMSELVES ARE')
  say('              clubs  human     keepers per club       human clubs on')
  say('                               min  median    max      one      none')
  for (const t of tiers) {
    const inTier = (clubs ?? []).filter((c) => String(c.league_tier) === t)
    const human = inTier.filter((c) => c.claimed_by)
    const gkCount = (id: string) =>
      (byClub.get(String(id)) ?? []).filter((p) => p.position === 'GK').length
    const counts = inTier.map((c) => gkCount(String(c.id))).sort((a, b) => a - b)
    const humanCounts = human.map((c) => gkCount(String(c.id)))
    say(`   ${t.padEnd(10)}${pad(inTier.length, 5)}${pad(human.length, 7)}`
      + `${pad(counts[0] ?? 0, 7)}${pad(counts[Math.floor(counts.length / 2)] ?? 0, 8)}`
      + `${pad(counts[counts.length - 1] ?? 0, 7)}`
      + `${pad(humanCounts.filter((n) => n === 1).length, 11)}`
      + `${pad(humanCounts.filter((n) => n === 0).length, 10)}`)
  }

  /* ------------------------------------------------------------------ 3 */
  rule('3. THE DEMAND ALREADY DECIDED')
  say('   players.retiring is set a season ahead, so these go at the NEXT rollover.')
  say()
  say('              keepers retiring   at human clubs   human clubs left with none')
  for (const t of tiers) {
    const inTier = (clubs ?? []).filter((c) => String(c.league_tier) === t)
    let going = 0
    let humanGoing = 0
    let emptied = 0
    for (const c of inTier) {
      const gks = (byClub.get(String(c.id)) ?? []).filter((p) => p.position === 'GK')
      const leaving = gks.filter((p) => p.retiring)
      going += leaving.length
      if (c.claimed_by) {
        humanGoing += leaving.length
        if (gks.length - leaving.length === 0) emptied++
      }
    }
    say(`   ${t.padEnd(10)}${pad(going, 14)}${pad(humanGoing, 17)}${pad(emptied, 25)}`)
  }

  /* ------------------------------------------------------------------ 4 */
  rule('4. THE DEMAND COMING')
  say('   Every keeper aged one season, each weighted by the game\'s own curve:')
  say('   33: 10%   34: 25%   35: 45%   36: 70%   37: 90%   38+: certain')
  say()
  say('              human keepers   aged 33+   expected to go   keepers for sale')
  for (const t of tiers) {
    const human = (clubs ?? []).filter((c) => String(c.league_tier) === t && c.claimed_by)
    const gks = human.flatMap((c) =>
      (byClub.get(String(c.id)) ?? []).filter((p) => p.position === 'GK'))
    const old = gks.filter((p) => Number(p.age) >= 33)
    const expected = gks.reduce((n, p) => n + retireChance(Number(p.age) + 1), 0)
    const cover = supply[t] ?? 0
    const flag = human.length === 0 ? ''
      : expected > cover ? '   <- SHORT'
        : expected > cover * 0.5 ? '   <- tight' : ''
    say(`   ${t.padEnd(10)}${pad(gks.length, 13)}${pad(old.length, 11)}`
      + `${pad(expected.toFixed(1), 17)}${pad(cover, 18)}${flag}`)
  }
  say()
  say('   "Expected" is the MEAN, not the worst case. A tier whose expectation')
  say('   is 1.0 will sometimes lose three keepers in a season, and the clubs')
  say('   that lose them are not spread evenly either.')

  /* ------------------------------------------------------------------ 5 */
  rule('5. WHO REFILLS THE POOL, AND WHEN')
  say('   topUpPool() runs on a GET of /api/market and fills the tier of the')
  say('   manager who opened it. So:')
  say()
  for (const t of tiers) {
    const human = (clubs ?? []).filter((c) => String(c.league_tier) === t && c.claimed_by)
    say(`   ${t.padEnd(10)} ${human.length === 0
      ? 'NO HUMAN CLUB -- nothing ever opens the market page here, so this'
        + ' tier\'s pool is never topped up at all'
      : `${human.length} manager${human.length === 1 ? '' : 's'} can trigger a refill`}`)
  }
  say()
  say('   A tier with no manager is never refilled. A tier whose managers do')
  say('   not open the market is refilled only when one of them does -- which')
  say('   is the moment he needs a keeper, and the refill that answers him is')
  say('   one keeper in ten by chance.')

  say()
  say('READ ONLY. Nothing was written.')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
