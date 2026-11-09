/**
 * Tactix FM — how often does a club end up with no goalkeeper? (chat 60)
 *
 *   npx --yes tsx sim/goalkeeper-projection.ts
 *
 * READ ONLY AGAINST PRODUCTION for the starting state; the rest is
 * arithmetic in memory. Nothing is written anywhere.
 *
 * sim/goalkeeper-supply.ts says Bronze is "tight". Tight is not a number,
 * and a forfeit rule should not be switched on against an adjective. This
 * runs the real keepers -- their real ages, club by club -- forward
 * through the game's own retirement curve, several seasons at a time, ten
 * thousand times, and counts how often a human club starts a season with
 * no goalkeeper at all.
 *
 * WHAT IS BEING MODELLED. From the season the retirement change ships:
 *
 *   - the rollover no longer generates a keeper for a human club. That
 *     line in lib/ageing.ts is the whole of today's safety net, and
 *     removing it is Ola's instruction.
 *   - a manager replaces a keeper by buying one, in his own tier, if the
 *     tier has one to sell.
 *   - the pool refills towards thirty, of which about one in ten is a
 *     keeper, and only when somebody opens the market.
 *
 * THREE MANAGERS ARE MODELLED, because the answer depends far more on
 * what managers do than on the curve:
 *
 *   PROMPT    buys the moment he is down to one keeper. He has the
 *             warning, he reads it, he acts.
 *   LATE      buys only when he has none -- after the forfeit, in other
 *             words. The warning did not reach him.
 *   NEVER     does not buy. The upper bound: what the rule costs a
 *             manager who has stopped playing but whose club still has
 *             fixtures.
 *
 * WHERE THIS MODEL FLATTERS THE LATE MANAGER, and it should be read with
 * that in mind: he buys in the same step as the rollover that emptied
 * him, so he never actually takes the field without a keeper and his
 * numbers come out low. A real late manager finds out when the fixture is
 * awarded against him. The LATE row is therefore a floor on the harm, not
 * an estimate of it.
 *
 * THE PROMPT ROW IS THE ONE THAT MATTERS. It is the behaviour the
 * readiness warning is designed to produce, so it is the fair test of
 * whether the policy works when everybody does what they are asked.
 *
 * AND IT SHOWS THE OPPOSITE OF WHAT YOU WOULD EXPECT: with today's market
 * the prompt manager does WORSE than the late one, because nineteen
 * Bronze clubs all keeping a spare keeper exhaust a pool that refills at
 * about one keeper in ten. That is not a quirk of the model. It is the
 * shortage, and it is the finding.
 */
import './env'
import { createClient } from '@supabase/supabase-js'
// THE MARKET'S OWN RULE, not a copy of it. If these drifted, the evidence
// below would be for a policy the game does not have.
import { keeperFloor } from '../lib/keeperFloor'

const PRODUCTION_REF = 'wsqkmdopnqsipteswngx'
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
if (!url.includes(PRODUCTION_REF)) {
  console.error('This reads production. Point it there or not at all.')
  process.exit(2)
}
const db = createClient(url, process.env.SUPABASE_SECRET_KEY as string, {
  auth: { persistSession: false },
})

const RETIRE_CHANCE: Record<number, number> = {
  33: 0.1, 34: 0.25, 35: 0.45, 36: 0.7, 37: 0.9,
}
const retireChance = (age: number) => (age >= 38 ? 1 : RETIRE_CHANCE[age] ?? 0)

const POOL_SIZE = 30
const GK_PER_REFILL = 3 / 30
const SEASONS = 8
const RUNS = 10000

type Habit = 'prompt' | 'late' | 'never'

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const pad = (v: unknown, n: number) => String(v).padStart(n)

interface Club { id: string; name: string; tier: string; keeperAges: number[] }

async function main() {
  const { data: clubs, error } = await db
    .from('clubs').select('id, name, league_tier, claimed_by')
  if (error) throw new Error(error.message)

  const players: { club_id: string | null; market_tier: string | null; position: string; age: number }[] = []
  for (let p = 0; ; p++) {
    const { data, error: e } = await db
      .from('players')
      .select('club_id, market_tier, position, age')
      .is('retired_at', null)
      .order('id', { ascending: true })
      .range(p * 1000, p * 1000 + 999)
    if (e) throw new Error(e.message)
    if (!data || data.length === 0) break
    players.push(...(data as never[]))
    if (data.length < 1000) break
  }

  const human: Club[] = (clubs ?? [])
    .filter((c) => c.claimed_by)
    .map((c) => ({
      id: String(c.id),
      name: String(c.name),
      tier: String(c.league_tier),
      keeperAges: players
        .filter((p) => p.club_id === c.id && p.position === 'GK')
        .map((p) => Number(p.age)),
    }))

  const poolGk: Record<string, number> = {}
  const poolSize: Record<string, number> = {}
  for (const t of new Set(human.map((c) => c.tier))) {
    const free = players.filter((p) => !p.club_id && p.market_tier === t)
    poolGk[t] = free.filter((p) => p.position === 'GK').length
    poolSize[t] = free.length
  }

  say('WHAT HAPPENS WITH NO AUTOMATIC KEEPER')
  say(`${human.length} managed clubs, ${SEASONS} seasons, ${RUNS.toLocaleString()} runs each`)

  /**
   * ONE RUN. Every managed club in a tier draws on that tier's pool, so
   * the tiers are simulated whole rather than club by club -- the point
   * of a shortage is that it is shared.
   */
  function once(
    habit: Habit,
    tier: string,
    /**
     * The proposed change to topUpPool: as well as holding the COUNT at
     * thirty, hold at least this many GOALKEEPERS for sale. Zero means
     * the rule as it stands today, where the shape is left to a shuffle.
     */
    gkFloor = 0,
  ): { clubSeasonsWithNone: number; clubsEverEmpty: Set<string>; refused: number } {
    const inTier = human.filter((c) => c.tier === tier)
    const ages = new Map(inTier.map((c) => [c.id, [...c.keeperAges]]))
    let gkForSale = Math.max(poolGk[tier] ?? 0, gkFloor)
    let pool = poolSize[tier] ?? 0
    let clubSeasonsWithNone = 0
    let refused = 0
    const everEmpty = new Set<string>()

    for (let s = 0; s < SEASONS; s++) {
      // ---- the rollover: everyone ages, some retire, NO youth keeper
      for (const [id, list] of ages) {
        const kept: number[] = []
        for (const a of list) {
          const next = a + 1
          if (Math.random() < retireChance(next)) continue
          kept.push(next)
        }
        ages.set(id, kept)
      }

      // ---- the market is topped up when somebody opens it. Towards 30,
      //      and about one in ten of what arrives is a keeper.
      const missing = Math.max(0, POOL_SIZE - pool)
      let added = 0
      for (let i = 0; i < missing; i++) if (Math.random() < GK_PER_REFILL) added++
      gkForSale += added
      pool = POOL_SIZE
      // and the proposed floor, which refills keepers SPECIFICALLY rather
      // than hoping the shuffle produces one
      if (gkFloor > 0 && gkForSale < gkFloor) gkForSale = gkFloor

      // ---- managers buy, in a random order: a shortage is first come
      const order = [...ages.keys()].sort(() => Math.random() - 0.5)
      for (const id of order) {
        const list = ages.get(id) as number[]
        const wants = habit === 'prompt' ? list.length <= 1
          : habit === 'late' ? list.length === 0
            : false
        if (!wants) continue
        if (gkForSale > 0) {
          gkForSale--
          pool--
          // a bought keeper is 24 to 31; the pool is not all veterans
          list.push(24 + Math.floor(Math.random() * 8))
        } else {
          refused++
        }
      }

      // ---- and who starts the season unable to field a side
      for (const [id, list] of ages) {
        if (list.length === 0) {
          clubSeasonsWithNone++
          everEmpty.add(id)
        }
      }
    }
    return { clubSeasonsWithNone, clubsEverEmpty: everEmpty, refused }
  }

  const tiers = [...new Set(human.map((c) => c.tier))].sort()

  for (const habit of ['prompt', 'late', 'never'] as Habit[]) {
    rule(`THE ${habit.toUpperCase()} MANAGER`)
    say(habit === 'prompt'
      ? '   buys as soon as he is down to one keeper -- he read the warning'
      : habit === 'late'
        ? '   buys only once he has none -- that is, after the forfeit'
        : '   never buys. The upper bound.')
    say()
    say('              clubs   club-seasons with no keeper   clubs ever stuck   purchases refused')
    for (const t of tiers) {
      const inTier = human.filter((c) => c.tier === t)
      if (inTier.length === 0) continue
      let none = 0
      let ever = 0
      let refused = 0
      for (let r = 0; r < RUNS; r++) {
        const out = once(habit, t)
        none += out.clubSeasonsWithNone
        ever += out.clubsEverEmpty.size
        refused += out.refused
      }
      const clubSeasons = inTier.length * SEASONS
      say(`   ${t.padEnd(10)}${pad(inTier.length, 5)}`
        + `${pad((none / RUNS / clubSeasons * 100).toFixed(2) + '%', 25)}`
        + `${pad((ever / RUNS / inTier.length * 100).toFixed(1) + '%', 19)}`
        + `${pad((refused / RUNS).toFixed(2), 18)}`)
    }
  }

  rule('AND WITH A KEEPER FLOOR IN THE MARKET')
  /**
   * The change this measurement argues for: topUpPool keeps the COUNT at
   * thirty but not the SHAPE, so a tier can run out of keepers however
   * many free agents it has. Holding a floor of three for sale costs one
   * line and removes the shortage entirely -- so the question becomes
   * whether a manager acts, which is what Ola wants it to be.
   */
  say('   topUpPool holds the COUNT at thirty but not the SHAPE, so a tier')
  say('   can run out of keepers however many free agents it has. The fix is')
  say('   to hold a floor of keepers for sale. How big does it need to be?')
  say()
  say('   Bronze, the tier that matters -- 19 clubs, the prompt manager:')
  say()
  say('   keeper floor   club-seasons with no keeper   clubs ever stuck   refused')
  for (const floor of [0, 2, 3, 5, 8, 12]) {
    const t = 'Bronze'
    const inTier = human.filter((c) => c.tier === t)
    let none = 0
    let ever = 0
    let refused = 0
    for (let r = 0; r < RUNS; r++) {
      const out = once('prompt', t, floor)
      none += out.clubSeasonsWithNone
      ever += out.clubsEverEmpty.size
      refused += out.refused
    }
    const clubSeasons = inTier.length * SEASONS
    say(`   ${(floor === 0 ? 'none (today)' : String(floor)).padEnd(15)}`
      + `${pad((none / RUNS / clubSeasons * 100).toFixed(2) + '%', 22)}`
      + `${pad((ever / RUNS / inTier.length * 100).toFixed(1) + '%', 19)}`
      + `${pad((refused / RUNS).toFixed(1), 10)}`)
  }
  /* ------------------------------------------------------------------ */
  rule('THE FLOOR THE MARKET NOW HOLDS')
  /**
   * keeperFloor() is imported from lib/, which is what app/api/market
   * calls. So this is a measurement of the shipped rule rather than of a
   * number retyped to match it.
   */
  say('   lib/keeperFloor.ts, imported rather than retyped, so this cannot')
  say('   describe a rule the game does not have. Applied to today\'s leagues:')
  say()
  say('              managed clubs   floor   keepers for sale now')
  for (const t of tiers) {
    const n = human.filter((c) => c.tier === t).length
    say(`   ${t.padEnd(10)}${pad(n, 13)}${pad(keeperFloor(n), 8)}${pad(poolGk[t] ?? 0, 22)}`)
  }

  say()
  say('   And the outcome, with every manager acting on his warning:')
  say()
  say('              clubs   club-seasons with no keeper   clubs ever stuck   refused')
  for (const habit of ['prompt', 'late'] as Habit[]) {
    for (const t of tiers) {
      const inTier = human.filter((c) => c.tier === t)
      if (inTier.length === 0) continue
      const floor = keeperFloor(inTier.length)
      let none = 0
      let ever = 0
      let refused = 0
      for (let r = 0; r < RUNS; r++) {
        const out = once(habit, t, floor)
        none += out.clubSeasonsWithNone
        ever += out.clubsEverEmpty.size
        refused += out.refused
      }
      const clubSeasons = inTier.length * SEASONS
      say(`   ${t.padEnd(10)}${pad(inTier.length, 5)}`
        + `${pad((none / RUNS / clubSeasons * 100).toFixed(2) + '%', 25)}`
        + `${pad((ever / RUNS / inTier.length * 100).toFixed(1) + '%', 19)}`
        + `${pad((refused / RUNS).toFixed(1), 10)}   ${habit}`)
    }
    say()
  }

  say()
  say('READ ONLY. Nothing was written.')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
