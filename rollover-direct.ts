/**
 * rollover-direct.ts -- Tactix FM, chat 42
 *
 * Runs the rollover from your own machine, using the Supabase key in
 * .env.local, and prints the EXACT error if it fails.
 *
 * Season 7 would not roll: the scheduler called /api/rollover every five
 * minutes and got 400 each time, and the message went nowhere. Ola finished
 * 3rd in Silver, so this is the first rollover that has to create a Gold
 * league -- a division that has never existed.
 *
 *   npx --yes tsx rollover-direct.ts           <- preview, changes nothing
 *   npx --yes tsx rollover-direct.ts --apply   <- actually roll it over
 *
 * The apply is the same all-or-nothing database call the site makes. If it
 * fails, nothing is changed.
 */

import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { buildRolloverPlan } from './lib/rollover'

const APPLY = process.argv.includes('--apply')

function env(): { url: string; key: string } {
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
  const key =
    values.get('SUPABASE_SECRET_KEY') ??
    values.get('SUPABASE_SERVICE_ROLE_KEY') ??
    values.get('SUPABASE_SERVICE_KEY') ??
    ''
  if (!url || !key) throw new Error('Could not find the Supabase URL and secret key in .env.local')
  return { url, key }
}

async function main() {
  const { url, key } = env()
  const db = createClient(url, key)

  console.log('Building the plan...')
  const build = await buildRolloverPlan(db as never, { requireReady: true })

  console.log('ready:', build.ready)
  console.log('matches left:', build.remainingMatches)

  if (!build.ready || !build.plan) {
    console.log('\nThe season is not finished, so there is nothing to apply.')
    return
  }

  const plan = build.plan as unknown as Record<string, unknown>
  const count = (name: string) => (Array.isArray(plan[name]) ? (plan[name] as unknown[]).length : 0)

  console.log('\nThe plan says:')
  console.log('  clubs going up or down :', count('tier_changes'))
  console.log('  leagues kept           :', count('keep_league_ids'))
  console.log('  leagues created        :', count('new_leagues'))
  console.log('  leagues deleted        :', count('delete_league_ids'))
  console.log('  clubs created          :', count('new_clubs'))
  console.log('  clubs deleted          :', count('delete_club_ids'))
  console.log('  players created        :', count('new_players'))
  console.log('  memberships            :', count('memberships'))
  console.log('  fixtures               :', count('fixtures'))

  const leagues = (plan.new_leagues ?? []) as { name?: string; tier?: string }[]
  for (const l of leagues) console.log(`  new league: ${l.name} (${l.tier})`)

  if (!APPLY) {
    console.log('\nNothing was changed. Run it again with --apply to roll the season over.')
    return
  }

  console.log('\nApplying...')
  const { data, error } = await db.rpc('apply_rollover', { p_plan: build.plan })

  if (error) {
    console.log('\nFAILED. Nothing was changed.')
    console.log('ERROR:', error.message)
    if (error.details) console.log('DETAILS:', error.details)
    if (error.hint) console.log('HINT:', error.hint)
    process.exit(1)
  }

  console.log('\nRolled over:', JSON.stringify(data))

  await db.from('rollover_log').insert({
    season_id: (build.plan as { old_season_id: string }).old_season_id,
    summary: build.summary,
  })
  console.log('Logged.')
}

main().catch((err) => {
  console.error('\n' + (err instanceof Error ? err.message : String(err)))
  process.exit(1)
})
