/**
 * Tactix FM — the approved discipline policy, against the bench
 *
 *   npx --yes tsx sim/discipline-e2e.ts
 *   npx --yes tsx sim/discipline-e2e.ts restore
 *
 * THE BENCH ONLY (zmbyehqbmvbooxrhxhkw). The address is checked before a
 * client is built, so production is never dialled.
 *
 * WHAT IT CHECKS, in the words the policy was approved in:
 *
 *   every five qualifying yellows -> one match
 *   second-yellow dismissal       -> one match, and THAT match's two
 *                                    yellows do not accumulate, while
 *                                    earlier qualifying yellows remain
 *   straight red                  -> three matches, including a straight
 *                                    red that followed a booking
 *   friendlies                    -> neither generate nor serve
 *   completed league matches      -> serve
 *   played abandonments           -> serve
 *   unplayed forfeits             -> do not serve
 *   the rollover                  -> clears yellows AND unserved bans,
 *                                    and preserves the cards themselves
 *   a retry                       -> changes nothing, including a retry of
 *                                    an old match after the rollover
 *
 * RECORDED, THEN PUT BACK. Every row it touches is written to
 * .discipline-e2e/recorded.json before the first write and restored in a
 * `finally`.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { assertBenchHttpUrl } from './benchOnly'

const RESTORE_ONLY = process.argv.includes('restore')
const SAVE = '.discipline-e2e/recorded.json'

function env() {
  for (const f of ['.env.test.local']) {
    let t = ''
    try { t = readFileSync(f, 'utf8') } catch { continue }
    for (const line of t.split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
}

const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
let pass = 0
const fail: string[] = []
const ok = (what: string, cond: boolean, detail = '') => {
  if (cond) { pass++; say(`   PASS  ${what}${detail ? `  (${detail})` : ''}`) }
  else { fail.push(what + (detail ? ` -- ${detail}` : '')); say(`   FAIL  ${what}${detail ? `  (${detail})` : ''}`) }
}

interface Saved {
  matchIds: string[]
  matches: Record<string, unknown>[]
  players: Record<string, unknown>[]
  seasons: Record<string, unknown>[]
}

async function putBack(admin: SupabaseClient, s: Saved) {
  for (const m of s.matches) {
    const { id, ...rest } = m as { id: string }
    await admin.from('matches').update(rest).eq('id', id)
  }
  for (const p of s.players) {
    const { id, ...rest } = p as { id: string }
    await admin.from('players').update(rest).eq('id', id)
  }
  for (const se of s.seasons) {
    const { id, ...rest } = se as { id: string }
    await admin.from('seasons').update(rest).eq('id', id)
  }
}

async function main() {
  env()
  const URL = process.env.TEST_SUPABASE_URL
  const SECRET = process.env.TEST_SUPABASE_SECRET_KEY
  if (!URL || !SECRET) throw new Error('.env.test.local is incomplete')
  const ref = assertBenchHttpUrl(URL)
  say(`target: ${ref} (bench)`)

  const admin = createClient(URL, SECRET, { auth: { persistSession: false } })

  if (RESTORE_ONLY) {
    if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
    await putBack(admin, JSON.parse(readFileSync(SAVE, 'utf8')) as Saved)
    say('put back from the recording.')
    return
  }

  // ----------------------------------------------------------- the fixture
  rule('1. A CLUB, A SEASON AND FIVE LEAGUE FIXTURES')

  const { data: club } = await admin.from('clubs')
    .select('id, name').not('claimed_by', 'is', null).order('id').limit(1).maybeSingle()
  if (!club) throw new Error('no claimed club on the bench')

  const { data: fixtures } = await admin.from('matches')
    .select('*')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
    .order('match_date').limit(6)
  if (!fixtures || fixtures.length < 5) throw new Error('need five fixtures for this club')

  const { data: squad } = await admin.from('players')
    .select('id, name, position, squad_role, yellows_season, ban_matches, ban_since, ban_reason, bans')
    .eq('club_id', club.id).order('id')
  if (!squad || squad.length < 4) throw new Error('squad too small')

  const seasonId = fixtures[0].season_id as string
  const { data: seasonRow } = await admin.from('seasons')
    .select('id, discipline_cleared_at').eq('id', seasonId).maybeSingle()

  mkdirSync('.discipline-e2e', { recursive: true })
  const saved: Saved = {
    matchIds: fixtures.map((m) => m.id as string),
    matches: fixtures.map((m) => ({
      id: m.id, status: m.status, commentary: m.commentary, is_friendly: m.is_friendly,
      forfeit: m.forfeit, abandoned: m.abandoned, discipline_applied: m.discipline_applied,
      league_id: m.league_id, lineup_before: m.lineup_before,
    })),
    players: squad.map((p) => ({
      id: p.id, yellows_season: p.yellows_season, ban_matches: p.ban_matches,
      ban_since: p.ban_since, ban_reason: p.ban_reason, bans: p.bans,
    })),
    seasons: seasonRow ? [{ id: seasonRow.id, discipline_cleared_at: seasonRow.discipline_cleared_at }] : [],
  }
  writeFileSync(SAVE, JSON.stringify(saved, null, 1))
  say(`   recorded ${fixtures.length} matches, ${squad.length} players, 1 season`)

  try {
    const [m1, m2, m3, m4, m5] = fixtures
    const [a, b, c, d] = squad
    const side = (m: Record<string, unknown>) => (m.home_club_id === club.id ? 'home' : 'away')

    const card = (min: number, m: Record<string, unknown>, p: { id: string; name: string }, type: string, redKind?: string) =>
      ({ minute: min, type, team: side(m), player: p.name, playerId: p.id, ...(redKind ? { redKind } : {}), commentary: `${p.name}.` })

    const zero = async () => {
      for (const p of squad) {
        /* the list goes with the counters: since 092 they are derived from
           it, and a stale list would serve a ban this suite thought it had
           cleared */
        await admin.from('players').update({
          yellows_season: 0, ban_matches: 0, bans: [],
          ban_since: null, ban_reason: null,
        }).eq('id', p.id)
      }
    }
    const read = async (id: string) => (await admin.from('players')
      .select('yellows_season, ban_matches').eq('id', id).maybeSingle()).data as { yellows_season: number; ban_matches: number }

    const league = async (m: Record<string, unknown>, commentary: unknown[], extra: Record<string, unknown> = {}) =>
      admin.from('matches').update({
        status: 'completed', is_friendly: false, forfeit: null, abandoned: null,
        /* NO TEAM SHEET, deliberately. 093 serves a ban only from a match
           he was not part of, and a null lineup_before cannot say he played
           -- the documented lenient edge, and what these fixtures need:
           every one of them is a match he missed. */
        discipline_applied: false, commentary, lineup_before: null, ...extra,
      }).eq('id', m.id as string)

    await zero()
    await admin.from('seasons').update({ discipline_cleared_at: null }).eq('id', seasonId)

    // ------------------------------------------------------------- 2 -----
    rule('2. FIVE QUALIFYING YELLOWS IS ONE MATCH, AND IT IS EVERY FIVE')

    await league(m1, [
      card(10, m1, a, 'yellow_card'), card(20, m1, a, 'yellow_card'),
      card(30, m1, a, 'yellow_card'), card(40, m1, a, 'yellow_card'),
    ])
    await admin.rpc('apply_match_discipline', { p_match: m1.id })
    let s = await read(a.id)
    ok('four yellows, no ban yet', s.ban_matches === 0 && s.yellows_season === 4, `y=${s.yellows_season} b=${s.ban_matches}`)

    await league(m2, [card(10, m2, a, 'yellow_card')])
    await admin.rpc('apply_match_discipline', { p_match: m2.id })
    s = await read(a.id)
    ok('the fifth earns one match', s.ban_matches === 1, `b=${s.ban_matches}`)
    ok('and the count starts again, so the next ban is at ten', s.yellows_season === 0, `y=${s.yellows_season}`)

    // ------------------------------------------------------------- 3 -----
    rule('3. SERVING, AND WHAT COUNTS AS SERVED')

    await league(m3, [])
    await admin.rpc('apply_match_discipline', { p_match: m3.id })
    s = await read(a.id)
    ok('a completed league match serves it', s.ban_matches === 0, `b=${s.ban_matches}`)

    // an unplayed forfeit
    await admin.from('players').update({
      ban_matches: 2, ban_reason: 'straight-red',
      bans: [{ since: null, matches: 2, why: 'straight-red' }],
    }).eq('id', a.id)
    await league(m4, [], { forfeit: 'home' })
    await admin.rpc('apply_match_discipline', { p_match: m4.id })
    s = await read(a.id)
    ok('an unplayed forfeit serves nothing', s.ban_matches === 2, `b=${s.ban_matches}`)

    // a played abandonment
    await league(m5, [], { abandoned: { why: 'floodlights' } })
    await admin.rpc('apply_match_discipline', { p_match: m5.id })
    s = await read(a.id)
    ok('a played abandonment serves one', s.ban_matches === 1, `b=${s.ban_matches}`)

    // a friendly
    await admin.from('players').update({
      ban_matches: 1, ban_reason: 'straight-red',
      bans: [{ since: null, matches: 1, why: 'straight-red' }],
    }).eq('id', a.id)
    await admin.from('matches').update({
      status: 'completed', is_friendly: true, league_id: null, forfeit: null,
      abandoned: null, discipline_applied: false,
      commentary: [card(10, m3, b, 'yellow_card')],
    }).eq('id', m3.id as string)
    await admin.rpc('apply_match_discipline', { p_match: m3.id })
    s = await read(a.id)
    const sb = await read(b.id)
    ok('a friendly serves nothing', s.ban_matches === 1, `b=${s.ban_matches}`)
    ok('and generates nothing', sb.yellows_season === 0, `y=${sb.yellows_season}`)

    // ------------------------------------------------------------- 4 -----
    rule('4. THE TWO KINDS OF RED')

    await zero()
    await league(m1, [
      card(20, m1, c, 'yellow_card'),
      card(70, m1, c, 'yellow_card'),
      card(70, m1, c, 'red_card', 'second-yellow'),
    ])
    await admin.rpc('apply_match_discipline', { p_match: m1.id })
    s = await read(c.id)
    ok('a second-yellow dismissal is one match', s.ban_matches === 1, `b=${s.ban_matches}`)
    ok('and THAT match’s two yellows do not accumulate', s.yellows_season === 0, `y=${s.yellows_season}`)

    // earlier qualifying yellows are retained
    await zero()
    await admin.from('players').update({ yellows_season: 3 }).eq('id', c.id)
    await admin.from('matches').update({ discipline_applied: false }).eq('id', m1.id as string)
    await admin.rpc('apply_match_discipline', { p_match: m1.id })
    s = await read(c.id)
    ok('earlier qualifying yellows are retained', s.yellows_season === 3, `y=${s.yellows_season}`)

    await zero()
    await league(m2, [
      card(30, m2, d, 'yellow_card'),
      card(80, m2, d, 'red_card', 'straight'),
    ])
    await admin.rpc('apply_match_discipline', { p_match: m2.id })
    s = await read(d.id)
    ok('a straight red after a booking is three matches', s.ban_matches === 3, `b=${s.ban_matches}`)
    ok('and the booking that preceded it still counts', s.yellows_season === 1, `y=${s.yellows_season}`)

    // ------------------------------------------------------------- 5 -----
    rule('5. A RETRY CHANGES NOTHING')

    const again = await admin.rpc('apply_match_discipline', { p_match: m2.id })
    s = await read(d.id)
    ok('the second call says it was already done', (again.data as { already?: boolean })?.already === true,
      JSON.stringify(again.data))
    ok('and the ban is unchanged', s.ban_matches === 3, `b=${s.ban_matches}`)

    // ------------------------------------------------------------- 6 -----
    rule('6. THE ROLLOVER CLEARS EVERYTHING, AND KEEPS THE CARDS')

    await admin.from('players').update({ yellows_season: 4 }).eq('id', a.id)
    const { data: cardsBefore } = await admin.from('matches')
      .select('commentary').eq('id', m2.id as string).maybeSingle()
    const cardCount = ((cardsBefore?.commentary ?? []) as unknown[]).length

    const cleared = await admin.rpc('clear_discipline_at_rollover', { p_season: seasonId })
    const sa = await read(a.id), sd = await read(d.id)
    ok('accumulated yellows are cleared', sa.yellows_season === 0, `y=${sa.yellows_season}`)
    ok('unserved red-card bans are cleared too', sd.ban_matches === 0, `b=${sd.ban_matches}`)
    const { data: cardsAfter } = await admin.from('matches')
      .select('commentary').eq('id', m2.id as string).maybeSingle()
    ok('every card is still in the match record',
      ((cardsAfter?.commentary ?? []) as unknown[]).length === cardCount,
      `${((cardsAfter?.commentary ?? []) as unknown[]).length} of ${cardCount}`)

    const twice = await admin.rpc('clear_discipline_at_rollover', { p_season: seasonId })
    ok('clearing twice is a no-op', (twice.data as { already?: boolean })?.already === true,
      JSON.stringify(twice.data))

    // ------------------------------------------------------------- 7 -----
    rule('7. A LATE RETRY CANNOT REINSTATE A LIFTED BAN')

    // the exact hazard: an old match from the closed season is processed
    // again after the rollover has already lifted everything
    await admin.from('matches').update({ discipline_applied: false }).eq('id', m2.id as string)
    const late = await admin.rpc('apply_match_discipline', { p_match: m2.id })
    const sd2 = await read(d.id)
    ok('it refuses, naming the cleared season',
      (late.data as { skipped?: string })?.skipped === 'SEASON_CLEARED', JSON.stringify(late.data))
    ok('and no ban comes back', sd2.ban_matches === 0, `b=${sd2.ban_matches}`)
  } finally {
    await putBack(admin, saved)
    const { data: backP } = await admin.from('players')
      .select('yellows_season, ban_matches').eq('club_id', club.id)
    const dirty = (backP ?? []).filter((p) => p.yellows_season !== 0 || p.ban_matches !== 0).length
    say()
    say(`restored: ${(backP ?? []).length} players read back, ${dirty} carrying anything`)
  }

  say()
  say('='.repeat(62))
  if (fail.length) {
    say(`${pass} passed, ${fail.length} FAILED`)
    for (const f of fail) say('  FAIL  ' + f)
    process.exit(1)
  }
  say(`Every check passed (${pass}).`)
}

main().catch((e) => { console.error('FAILED:', e.message ?? e); process.exit(1) })
