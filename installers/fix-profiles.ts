/**
 * fix-profiles.ts -- Tactix FM, chat 42
 *
 * WHY: replace_squad() -- the database function that saves the squad a new
 * manager picks -- listed 23 of the 26 attribute columns. It left out
 * PROFILE, HANDLING, REFLEXES and KICKING. So every squad picked since
 * 18 September has players with no profile, and keepers with no keeping in
 * them at all: 275 players across nine clubs and the market. Ola spotted it
 * from the squad page: "why does the others squad not have Shot Stopper,
 * Box-to-Box etc in their squad list?"
 *
 * replace_squad has been fixed, so no new squad is affected. This repairs the
 * ones already in the game.
 *
 * WHAT IT DOES, per player with no profile:
 *   - rebuilds him with the game's own generator AT HIS CURRENT RATING, so he
 *     gets a profile that suits his position and attributes that match it
 *   - keeps his name, age, club, squad role, potential, appearances, legs --
 *     everything a manager has seen or earned
 *   - the generator is zero-sum, so his strength still lands on his rating:
 *     measured over 1,200 rebuilds, the worst drift was 0.54 of a point
 *
 * Run it twice and the second run finds nothing: it only touches rows where
 * profile is null.
 *
 *   npx --yes tsx fix-profiles.ts           <- shows what it would do
 *   npx --yes tsx fix-profiles.ts --apply   <- does it
 */

import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { generateFor, type Position, type Tier } from './lib/playerGenerator'
import { ATTRIBUTE_NAMES } from './lib/engine/attributes'

const APPLY = process.argv.includes('--apply')

// ---- the keys, from the file Next already uses -----------------------------
function env(): { url: string; key: string } {
  // .env.local WINS (chat 42). Reading .env afterwards let an older key in
  // it overwrite the good one, and Supabase answered "Invalid API key" with
  // the right key sitting in the right file.
  const values = new Map<string, string>()
  for (const file of ['.env.local', '.env']) {
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const at = line.indexOf('=')
      if (at < 1 || line.trim().startsWith('#')) continue
      const name = line.slice(0, at).trim()
      if (values.has(name)) continue
      values.set(name, line.slice(at + 1).trim().replace(/^["']|["']$/g, ''))
    }
  }
  const url = values.get('NEXT_PUBLIC_SUPABASE_URL') ?? ''
  // The SUPABASE secret key, by name. Matching anything with SECRET in it
  // picked up CRON_SECRET first time round (chat 42) and Supabase answered
  // "Invalid API key".
  const key =
    values.get('SUPABASE_SECRET_KEY') ??
    values.get('SUPABASE_SERVICE_ROLE_KEY') ??
    values.get('SUPABASE_SERVICE_KEY') ??
    ''
  if (!url || !key) {
    throw new Error('Could not find the Supabase URL and secret key in .env.local')
  }
  return { url, key }
}

const TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Elite']

async function main() {
  const { url, key } = env()
  const db = createClient(url, key)

  const { data: clubRows, error: clubErr } = await db
    .from('clubs')
    .select('id, name, league_tier, claimed_by')
  if (clubErr) throw new Error(clubErr.message)
  const clubs = new Map((clubRows ?? []).map((c) => [c.id as string, c]))

  // everyone still in the game with no profile
  const broken: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('players')
      .select('id, name, club_id, market_tier, position, overall_rating')
      .is('profile', null)
      .or('club_id.not.is.null,market_tier.not.is.null')
      .order('id')
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    broken.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }

  if (broken.length === 0) {
    console.log('Nothing to repair: every player has a profile.')
    return
  }

  const perClub = new Map<string, number>()
  let keepers = 0
  let done = 0
  let failed = 0

  for (const p of broken) {
    const club = p.club_id ? clubs.get(p.club_id as string) : null
    const where = club ? (club.name as string) : 'the market'
    perClub.set(where, (perClub.get(where) ?? 0) + 1)
    if (p.position === 'GK') keepers++

    const tierName = (club?.league_tier as string) ?? (p.market_tier as string) ?? 'Bronze'
    const tier = (TIERS.includes(tierName) ? tierName : 'Bronze') as Tier

    // the same man, rebuilt at the rating he already has
    const rebuilt = generateFor(tier, p.position as Position, {
      rating: Number(p.overall_rating),
    })

    const update: Record<string, unknown> = { profile: rebuilt.profile }
    for (const attr of ATTRIBUTE_NAMES) update[attr] = rebuilt[attr]

    if (!APPLY) continue

    const { error } = await db.from('players').update(update).eq('id', p.id as string)
    if (error) {
      failed++
      console.log(`  could not repair ${p.name}: ${error.message}`)
    } else {
      done++
    }
  }

  console.log(`${broken.length} players with no profile (${keepers} of them keepers):`)
  for (const [where, n] of [...perClub].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(4)}  ${where}`)
  }

  if (!APPLY) {
    console.log('\nNothing was changed. Run it again with --apply to repair them.')
    return
  }
  console.log(`\nRepaired ${done}. Failed ${failed}.`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
