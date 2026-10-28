/**
 * Tactix FM — how hard IS it to find a player and focus his training?
 *
 *   npx --yes tsx sim/training-audit.ts
 *
 * READ ONLY against production. Selects only; nothing writes.
 *
 * Ola says finding a particular player to change his training focus is
 * very difficult. Before proposing a redesign this measures the thing he
 * is complaining about: how many men a manager scrolls past, how many of
 * them sit in the flat RESERVES list with no search and no filter, and
 * how many focus slots there are to spend.
 */
import './env'
import { supabaseAdmin as db } from '../lib/supabaseAdmin'

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const pct = (n: number, d: number) => d ? `${Math.round((n / d) * 100)}%` : '-'

type P = {
  id: string; club_id: string; name: string; position: string
  squad_role: string | null; training_focus: boolean | null
  overall_rating: number; age: number
}

;(async () => {
  const { data: clubsRaw, error: cErr } = await db
    .from('clubs')
    .select('id, name, claimed_by, training_facilities_level')
  if (cErr) throw new Error(`clubs: ${cErr.message}`)
  const clubs = (clubsRaw ?? []) as {
    id: string; name: string; claimed_by: string | null
    training_facilities_level: number | null
  }[]

  // players is big; page it rather than trust the 1000-row cap.
  const players: P[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('players')
      .select('id, club_id, name, position, squad_role, training_focus, overall_rating, age')
      .range(from, from + 999)
    if (error) throw new Error(`players: ${error.message}`)
    const page = (data ?? []) as P[]
    players.push(...page)
    if (page.length < 1000) break
  }

  const human = clubs.filter((c) => c.claimed_by)
  say(`${clubs.length} clubs, ${human.length} with a human manager, ${players.length} players`)

  // ------------------------------------------------------------------
  rule('WHAT A MANAGER SCROLLS THROUGH')

  const byClub = new Map<string, P[]>()
  for (const p of players) {
    if (!p.club_id) continue
    const list = byClub.get(p.club_id) ?? []
    list.push(p)
    byClub.set(p.club_id, list)
  }

  const sizes: number[] = []
  const reserveCounts: number[] = []
  for (const c of human) {
    const squad = byClub.get(c.id) ?? []
    sizes.push(squad.length)
    // The flat RESERVES list is everyone not in the XI and not on the bench.
    reserveCounts.push(squad.filter(
      (p) => p.squad_role !== 'Starting XI' && p.squad_role !== 'Bench').length)
  }
  const stat = (xs: number[]) => xs.length
    ? `min ${Math.min(...xs)}, median ${xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)]}, max ${Math.max(...xs)}`
    : '(none)'
  say(`  squad size:            ${stat(sizes)}`)
  say(`  in the RESERVES list:  ${stat(reserveCounts)}   <- flat, no search, no filter`)

  // ------------------------------------------------------------------
  rule('THE FOCUS SLOTS THEY HAVE, AND WHETHER THEY USE THEM')

  const levels = new Map<number, number>()
  for (const c of human) {
    const l = c.training_facilities_level ?? 1
    levels.set(l, (levels.get(l) ?? 0) + 1)
  }
  for (const [l, n] of [...levels.entries()].sort((a, b) => a[0] - b[0])) {
    say(`  level ${l}: ${n} club${n === 1 ? '' : 's'}  (${l} focus slot${l === 1 ? '' : 's'})`)
  }

  let slotsTotal = 0, usedTotal = 0, clubsUsingNone = 0, clubsFull = 0
  for (const c of human) {
    const slots = c.training_facilities_level ?? 1
    const used = (byClub.get(c.id) ?? []).filter((p) => p.training_focus).length
    slotsTotal += slots
    usedTotal += used
    if (used === 0) clubsUsingNone++
    if (used >= slots) clubsFull++
  }
  say()
  say(`  focus slots across human clubs: ${slotsTotal}`)
  say(`  slots actually in use:          ${usedTotal}  (${pct(usedTotal, slotsTotal)})`)
  say(`  human clubs using NO slot:      ${clubsUsingNone} of ${human.length}  (${pct(clubsUsingNone, human.length)})`)
  say(`  human clubs with every slot in use: ${clubsFull} of ${human.length}`)

  // ------------------------------------------------------------------
  rule('WHERE THE FOCUSED MEN SIT')

  const focused = players.filter((p) => p.training_focus)
  const whereFrom = new Map<string, number>()
  for (const p of focused) {
    const k = p.squad_role ?? '(none)'
    whereFrom.set(k, (whereFrom.get(k) ?? 0) + 1)
  }
  say(`  ${focused.length} players on focus league-wide`)
  for (const [k, n] of whereFrom) say(`    ${k}: ${n}`)

  // The young are the ones focus is worth most for (033: 1-2 points a
  // season up to 23). Are those the ones being focused?
  const young = focused.filter((p) => p.age <= 23).length
  say(`  of those, aged 23 or under: ${young} (${pct(young, focused.length)})`)

  // ------------------------------------------------------------------
  rule('THE SPECIFIC COMPLAINT, SIZED')

  // Ola's club, since it is his experience that prompted this.
  const his = human.find((c) => (byClub.get(c.id) ?? []).length > 0 &&
    c.name.toLowerCase().includes('newbreed'))
  if (his) {
    const squad = (byClub.get(his.id) ?? []).slice()
      .sort((a, b) => b.overall_rating - a.overall_rating)
    const res = squad.filter((p) => p.squad_role !== 'Starting XI' && p.squad_role !== 'Bench')
    say(`  ${his.name}: ${squad.length} players, ${res.length} in the reserves list`)
    say(`  focus level ${his.training_facilities_level ?? 1}, ` +
        `${squad.filter((p) => p.training_focus).length} on focus`)
    say(`  to focus the 20th man a manager taps through a list of ${res.length} with no search,`)
    say(`  then reads a detail panel, then finds the button.`)
  } else {
    say('  (could not identify the club by name -- not important to the audit)')
  }

  // ------------------------------------------------------------------
  rule('IS THE FOCUS BEING SPENT WHERE THE ENGINE PAYS?')

  // lib/ageing.ts:213-218, the rule that actually runs at the rollover:
  //   <=23  +int(1,2) extra, even from the bench, capped at potential
  //   24-29 +1 extra, capped at potential
  //   30+   declines 1 less, no potential cap
  // So focus on a man already AT his potential buys literally nothing.
  const band = (p: P & { potential_rating?: number | null }) => {
    const pot = (p as { potential_rating?: number | null }).potential_rating
    if (p.age <= 29 && pot != null && p.overall_rating >= pot) return 'AT POTENTIAL - gains nothing'
    if (p.age <= 23) return 'under 24 - gains 1 to 2'
    if (p.age <= 29) return '24 to 29 - gains 1'
    return '30 or over - declines 1 less'
  }

  const withPot: (P & { potential_rating: number | null })[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('players')
      .select('id, club_id, name, position, squad_role, training_focus, overall_rating, age, potential_rating')
      .eq('training_focus', true).range(from, from + 999)
    if (error) throw new Error(`players(focus): ${error.message}`)
    const page = (data ?? []) as (P & { potential_rating: number | null })[]
    withPot.push(...page)
    if (page.length < 1000) break
  }

  const bands = new Map<string, number>()
  for (const p of withPot) bands.set(band(p), (bands.get(band(p)) ?? 0) + 1)
  for (const [k, n] of [...bands.entries()].sort((a, b) => b[1] - a[1])) {
    say(`  ${n} of ${withPot.length}  ${k}`)
  }
  const wasted = withPot.filter((p) => band(p).startsWith('AT POTENTIAL')).length
  say()
  say(`  slots buying nothing at all: ${wasted} of ${withPot.length} (${pct(wasted, withPot.length)})`)

  // How many DISTINCT positions, which is what a filter would cut by.
  const positions = new Map<string, number>()
  for (const p of players) positions.set(p.position, (positions.get(p.position) ?? 0) + 1)
  say()
  say(`  distinct positions in the game: ${positions.size}`)
  say(`    ${[...positions.entries()].sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k} ${v}`).join(', ')}`)
})().catch((e) => { say(`threw: ${e.message}`); process.exit(1) })
