/**
 * Tactix FM — did the training deploy touch anybody's data?
 *
 *   npx --yes tsx sim/training-before-after.ts save    (before the deploy)
 *   npx --yes tsx sim/training-before-after.ts check   (after it)
 *
 * READ ONLY against production: selects only, no rpc that writes.
 *
 * Ola, point 5: "Ensure no existing training selections or coins have
 * changed because of the deployment." A deploy of frontend code should
 * not be able to move a row, but "should not" is not evidence. This
 * writes the exact set of focused players and every manager's coins to
 * a local file first, then compares.
 *
 * COINS MOVE ON THEIR OWN. Matches, training and wages change them every
 * day and none of that is the deploy's doing, so a difference is reported
 * with the matches that explain it rather than failed outright. The focus
 * SELECTIONS are the thing that must be identical: nothing but
 * set_training_focus() and sell_player() can change those, and neither
 * runs during a deployment.
 */
import './env'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const FILE = 'snapshots/training-before.json'
const say = (s = '') => console.log(s)

interface Shot {
  at: string
  focused: { id: string; name: string; club_id: string }[]
  hubs: { id: string; level: number }[]
  coins: { id: string; coins: number }[]
  totals: { focused: number; coins: number; players: number }
}

async function take(): Promise<Shot> {
  const focused: Shot['focused'] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('players')
      .select('id, name, club_id')
      .eq('training_focus', true)
      .order('id')
      .range(from, from + 999)
    if (error) throw new Error(`players: ${error.message}`)
    const page = (data ?? []) as Shot['focused']
    focused.push(...page)
    if (page.length < 1000) break
  }

  const { data: clubs, error: cErr } = await db
    .from('clubs')
    .select('id, training_facilities_level')
    .not('claimed_by', 'is', null)
    .order('id')
  if (cErr) throw new Error(`clubs: ${cErr.message}`)

  const { data: mgrs, error: mErr } = await db
    .from('managers')
    .select('id, coins')
    .order('id')
  if (mErr) throw new Error(`managers: ${mErr.message}`)

  const { count: players } = await db
    .from('players')
    .select('id', { count: 'exact', head: true })

  const coins = (mgrs ?? []) as Shot['coins']
  return {
    at: new Date().toISOString(),
    focused,
    hubs: ((clubs ?? []) as { id: string; training_facilities_level: number | null }[])
      .map((c) => ({ id: c.id, level: c.training_facilities_level ?? 1 })),
    coins,
    totals: {
      focused: focused.length,
      coins: coins.reduce((t, m) => t + (m.coins ?? 0), 0),
      players: players ?? 0,
    },
  }
}

;(async () => {
  const mode = process.argv[2]

  if (mode === 'save') {
    const shot = await take()
    writeFileSync(FILE, JSON.stringify(shot, null, 2))
    say(`saved ${FILE} at ${shot.at}`)
    say(`  ${shot.totals.focused} players on focus`)
    say(`  ${shot.totals.coins.toLocaleString()} coins across ${shot.coins.length} managers`)
    say(`  ${shot.hubs.length} human clubs, hub levels ` +
        `${shot.hubs.map((h) => h.level).sort().join('')}`)
    say(`  ${shot.totals.players} players in the game`)
    return
  }

  if (!existsSync(FILE)) { say(`no ${FILE} -- run "save" first`); process.exit(1) }
  const before = JSON.parse(readFileSync(FILE, 'utf8')) as Shot
  const after = await take()
  let fail = 0
  const check = (ok: boolean, what: string, detail = '') => {
    if (!ok) fail++
    say(`  ${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
  }

  say(`before ${before.at}`)
  say(`after  ${after.at}`)
  say()

  // THE FOCUS SELECTIONS, man by man rather than by count: two changes
  // that cancel out would leave the count identical and the squads wrong.
  const key = (xs: Shot['focused']) => xs.map((p) => p.id).sort().join(',')
  check(key(before.focused) === key(after.focused),
        'exactly the same players are on focus',
        `${after.focused.length} of them`)
  const gone = before.focused.filter((p) => !after.focused.some((q) => q.id === p.id))
  const added = after.focused.filter((p) => !before.focused.some((q) => q.id === p.id))
  for (const p of gone) say(`      LOST focus: ${p.name}`)
  for (const p of added) say(`      GAINED focus: ${p.name}`)

  const hubKey = (xs: Shot['hubs']) => xs.map((h) => `${h.id}:${h.level}`).sort().join(',')
  check(hubKey(before.hubs) === hubKey(after.hubs),
        'every training hub is at the level it was', `${after.hubs.length} clubs`)

  check(before.totals.players === after.totals.players,
        'the same number of players exist', `${after.totals.players}`)

  // Coins: reported, not asserted equal. A deploy cannot move them; a
  // match can, and does, several times an hour.
  const delta = after.totals.coins - before.totals.coins
  say()
  say(`  coins: ${before.totals.coins.toLocaleString()} -> ${after.totals.coins.toLocaleString()}` +
      ` (${delta >= 0 ? '+' : ''}${delta.toLocaleString()})`)
  const moved = after.coins.filter((m) => {
    const was = before.coins.find((b) => b.id === m.id)
    return was && was.coins !== m.coins
  })
  say(`  ${moved.length} of ${after.coins.length} managers' balances moved`)

  if (delta !== 0) {
    const { count: finished } = await db
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .gte('full_time_at', before.at)
    say(`  ${finished ?? 0} matches finished in between -- the ordinary cause`)
    check((finished ?? 0) > 0 || moved.length === 0,
          'the coin movement has a cause that is not the deploy',
          `${moved.length} managers, ${finished ?? 0} matches`)
  } else {
    check(true, 'no coins moved at all')
  }

  // And a transfer is the only other thing that touches focus (sell_player
  // clears it), so it is worth knowing whether one happened.
  const { count: transfers } = await db
    .from('transfers').select('id', { count: 'exact', head: true })
    .gte('created_at', before.at)
  check((transfers ?? 0) === 0, 'no transfer happened in between', `${transfers ?? 0}`)

  say()
  say(fail === 0 ? 'ALL PASS' : `${fail} FAILED`)
  process.exit(fail === 0 ? 0 : 1)
})().catch((e) => { say(`threw: ${e.message}`); process.exit(1) })
