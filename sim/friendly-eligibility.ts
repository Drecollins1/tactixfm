/**
 * Tactix FM — a league ban is a league ban
 *
 *   npx --yes tsx sim/friendly-eligibility.ts
 *   npx --yes tsx sim/friendly-eligibility.ts restore      (after a crash)
 *
 * APPROVED BY OLA, 12 November: a league-suspended player MAY play in a
 * friendly. Friendlies still neither generate nor serve a suspension, and a
 * man dismissed in a friendly still takes no further part in it.
 *
 * WHAT WAS MINE AND IS NOW REVERSED. 091 refused to let him be picked at
 * all, in any match, and I reported that as following from the approved
 * policy. It did not follow: the policy said nothing about whether he may
 * appear in a friendly. 095 moves every refusal to the FIXTURE, which is
 * the only thing that knows which kind of match it is, and takes
 * set_lineup's away altogether because it is squad-wide.
 *
 * SO EACH DOOR IS CHECKED BOTH WAYS -- the same request, on a league
 * fixture and on a friendly -- because "it is allowed now" is only half the
 * statement. The other half is that the league ban still bites, and a test
 * that only showed the friendly would not say so.
 *
 * NO DEV SERVER: these are the database's own functions, called directly,
 * which is where 095 changed things. The real-route evidence for the
 * friendly -- a suspended man in the eleven, the friendly kicking off with
 * him in it, his ban untouched -- is sim/kickoff-hold.ts section 4.
 *
 * THE BENCH ONLY. The project is checked by name before the first write;
 * every row touched is recorded to .friendly-eligibility/ first and put
 * back in a `finally`, on Ctrl-C, or afterwards with `restore`, and read
 * back field by field.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { assertBenchHttpUrl } from './benchOnly'
import { bestEleven, bestBench, type Candidate, type Shape } from '../lib/squadShape'

const SAVE = '.friendly-eligibility/before.json'
const RESTORE_ONLY = process.argv.includes('restore')

function env() {
  for (const f of ['.env.test.local', '.env.local']) {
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
  else { fail.push(what); say(`   FAIL  ${what}${detail ? `  (${detail})` : ''}`) }
}

type Row = Record<string, unknown>
interface Saved { match: Row; players: Row[] }

const MATCH_FIELDS = [
  'status', 'league_id', 'is_friendly', 'round', 'match_date', 'started_at',
  'full_time_at', 'commentary', 'paused_until', 'pause_minute', 'pause_started_at',
  'subs_used', 'home_queue', 'away_queue', 'home_orders', 'away_orders',
  'home_formation', 'away_formation', 'engine_state', 'discipline_applied',
  'lineup_before', 'stats_applied',
] as const

async function main() {
  env()
  const URL = process.env.TEST_SUPABASE_URL
  const SECRET = process.env.TEST_SUPABASE_SECRET_KEY
  if (!URL || !SECRET) throw new Error('.env.test.local is incomplete')
  const ref = assertBenchHttpUrl(URL)
  const db: SupabaseClient = createClient(URL, SECRET, { auth: { persistSession: false } })
  say(`A LEAGUE BAN IS A LEAGUE BAN   ${new Date().toISOString()}`)
  say(`   target: ${ref} (bench)`)

  const putBack = async (s: Saved) => {
    const patch: Row = {}
    for (const k of MATCH_FIELDS) patch[k] = (s.match as Row)[k] ?? null
    await db.from('matches').update(patch).eq('id', s.match.id as string)
    for (const p of s.players) {
      const { id, ...rest } = p as { id: string }
      await db.from('players').update(rest).eq('id', id)
    }
    let off = 0
    const { data: m } = await db.from('matches').select('*')
      .eq('id', s.match.id as string).maybeSingle()
    for (const k of MATCH_FIELDS) {
      if (JSON.stringify((s.match as Row)[k] ?? null)
        !== JSON.stringify((m as Row | null)?.[k] ?? null)) {
        off++; say(`   OFF  match.${k}`)
      }
    }
    for (const p of s.players) {
      const { id, ...rest } = p as { id: string }
      const { data } = await db.from('players')
        .select('squad_role, ban_matches, ban_since, ban_reason, bans, yellows_season')
        .eq('id', id).maybeSingle()
      for (const k of Object.keys(rest)) {
        if (JSON.stringify((rest as Row)[k] ?? null)
          !== JSON.stringify((data as Row | null)?.[k] ?? null)) {
          off++; say(`   OFF  player ${id.slice(0, 8)}.${k}`)
        }
      }
    }
    say(`   1 match and ${s.players.length} players read back,`
      + ` ${off} field(s) not as recorded`)
    return off === 0
  }

  if (RESTORE_ONLY) {
    if (!existsSync(SAVE)) throw new Error(`nothing recorded at ${SAVE}`)
    const good = await putBack(JSON.parse(readFileSync(SAVE, 'utf8')) as Saved)
    say(good ? 'put back from the recording.' : 'PUT BACK INCOMPLETE')
    process.exit(good ? 0 : 1)
  }

  /* ====================================================================
   *  A. AUTO-PICK, WITH NO DATABASE AT ALL
   * ================================================================== */
  rule('A. AUTO-PICK: ELIGIBLE MEN FIRST, AND HIM ONLY IF NOBODY ELSE')
  /**
   * These are the game's own selection functions, the same ones the squad
   * screen's Auto-pick posts the answer of. A suspended man can be saved
   * now, so the question is no longer "can he be picked" but "should
   * Auto-pick reach for him" -- and Auto-pick has a squad and a shape, not
   * a fixture, so it cannot know which kind of match is next.
   */
  const shape: Shape = { def: 4, mid: 4, fwd: 2 }
  const man = (n: number, position: string, rating: number, ban = 0): Candidate => ({
    id: `p${n}`, name: `Man ${n}`, position, overall_rating: rating,
    injured_for: 0, ban_matches: ban,
  })

  /* twelve men, the best outfielder suspended: eleven eligible remain */
  const twelve = [
    man(0, 'GK', 70), man(1, 'CB', 72), man(2, 'CB', 71), man(3, 'LB', 70),
    man(4, 'RB', 69), man(5, 'CM', 68), man(6, 'CM', 67), man(7, 'LM', 66),
    man(8, 'RM', 65), man(9, 'ST', 64), man(10, 'ST', 63), man(11, 'ST', 90, 3),
  ]
  const of12 = bestEleven(twelve, shape)
  ok('with eleven eligible men, the suspended star is left out',
    !of12.includes('p11') && of12.length === 11, of12.join(' '))

  /* eleven men, one of them suspended: there is nobody else */
  const eleven = twelve.filter((p) => p.id !== 'p10')
  const of11 = bestEleven(eleven, shape)
  ok('with only eleven men, he IS picked rather than the side left short',
    of11.includes('p11') && of11.length === 11, of11.join(' '))

  /* and on the bench: behind every eligible man, ahead of an injured one */
  const spare = [
    man(20, 'ST', 50), man(21, 'CM', 49),
    { ...man(22, 'CB', 80), injured_for: 3 } as Candidate,
    man(23, 'LB', 48, 2),
  ]
  /* four places for four men, so the ORDER is what is read and not who was
     left out: the first run asked for three and the injured man, who is the
     one he has to come before, never appeared at all */
  const sub = bestBench(spare, 4)
  ok('a suspended substitute comes after the fit men and before the injured',
    sub.indexOf('p23') > sub.indexOf('p21') && sub.indexOf('p23') < sub.indexOf('p22'),
    sub.join(' '))

  /* ====================================================================
   *  the stage: one of his club's fixtures, and one suspended man
   * ================================================================== */
  const { data: club } = await db.from('clubs')
    .select('id, name, claimed_by').not('claimed_by', 'is', null)
    .order('id').limit(1).maybeSingle()
  if (!club) throw new Error('no claimed club on the bench')
  const manager = club.claimed_by as string

  const { data: fixtures } = await db.from('matches').select('*')
    .or(`home_club_id.eq.${club.id},away_club_id.eq.${club.id}`)
    .eq('status', 'scheduled').not('league_id', 'is', null)
    .order('match_date').limit(1)
  if (!fixtures || fixtures.length < 1) {
    throw new Error('needs one scheduled league fixture for that club')
  }
  const F = (fixtures as Row[])[0]
  const side = F.home_club_id === club.id ? 'home' : 'away'

  const { data: squad } = await db.from('players')
    .select('id, name, position, squad_role, ban_matches, ban_since, ban_reason, bans, yellows_season')
    .eq('club_id', club.id).order('id')
  if (!squad || squad.length < 14) throw new Error('that club has too few players')
  const keeper = (squad as Row[]).find((p) => p.position === 'GK')!
  const outfield = (squad as Row[]).filter((p) => p.position !== 'GK')
  const HIM = outfield[0]        // the suspended man
  const OFF = outfield[1]        // the man he would replace
  const SPARE = outfield[2]      // a man with nothing against him

  mkdirSync('.friendly-eligibility', { recursive: true })
  const savedMatch: Row = { id: F.id }
  for (const k of MATCH_FIELDS) savedMatch[k] = F[k] ?? null
  const saved: Saved = {
    match: savedMatch,
    players: (squad as Row[]).map((p) => ({
      id: p.id, squad_role: p.squad_role, ban_matches: p.ban_matches,
      ban_since: p.ban_since, ban_reason: p.ban_reason, bans: p.bans,
      yellows_season: p.yellows_season,
    })),
  }
  writeFileSync(SAVE, JSON.stringify(saved, null, 1))
  say()
  say(`   ${club.name} · ${HIM.name} suspended · fixture ${String(F.id).slice(0, 8)}`
    + ` · ${squad.length} players recorded`)

  let restored = false
  const restore = async () => {
    if (restored) return
    restored = true
    rule('PUTTING THE BENCH BACK')
    const good = await putBack(saved)
    if (good) rmSync(SAVE, { force: true })
    else say(`   LEFT ${SAVE} IN PLACE: put it back with "restore"`)
  }
  process.on('SIGINT', () => { void restore().then(() => process.exit(130)) })

  const foul = {
    minute: 30, type: 'foul', team: side, player: OFF.name,
    playerId: OFF.id, commentary: 'A foul.',
  }
  /** the fixture live and paused, as a substitution needs it, league or not */
  const stage = async (friendly: boolean, extra: Row[] = []) => {
    await db.from('players').update({
      ban_matches: 3, ban_reason: 'straight-red',
      ban_since: new Date(Date.now() - 3600_000).toISOString(),
      bans: [{ since: new Date(Date.now() - 3600_000).toISOString(), matches: 3, why: 'straight-red' }],
    }).eq('id', HIM.id as string)
    for (const [id, role] of [
      [keeper.id, 'Starting XI'], [OFF.id, 'Starting XI'],
      [HIM.id, 'Bench'], [SPARE.id, 'Bench'],
    ] as [string, string][]) {
      await db.from('players').update({ squad_role: role }).eq('id', id)
    }
    await db.from('matches').update({
      status: 'live',
      league_id: friendly ? null : F.league_id,
      is_friendly: friendly,
      round: friendly ? null : F.round,
      started_at: new Date(Date.now() - 10 * 60_000).toISOString(),
      full_time_at: new Date(Date.now() + 60 * 60_000).toISOString(),
      stats_applied: true,
      paused_until: new Date(Date.now() + 5 * 60_000).toISOString(),
      commentary: [foul, ...extra],
      subs_used: {}, home_queue: {}, away_queue: {},
      discipline_applied: false,
    }).eq('id', F.id as string)
  }
  const roleOf = async (id: string) => (await db.from('players')
    .select('squad_role').eq('id', id).maybeSingle()).data?.squad_role as string
  const banOf = async (id: string) => (await db.from('players')
    .select('ban_matches').eq('id', id).maybeSingle()).data?.ban_matches as number

  try {
    /* ================================================== B. set_lineup == */
    rule('B. SET_LINEUP NO LONGER REFUSES HIM, IN THE XI OR ON THE BENCH')
    await stage(false)
    const xi = [keeper.id as string, HIM.id as string,
      ...outfield.filter((p) => p.id !== HIM.id).slice(0, 9).map((p) => p.id as string)]
    const bench = outfield.filter((p) => !xi.includes(p.id as string))
      .slice(0, 5).map((p) => p.id as string)
    const inXi = await db.rpc('set_lineup', { p_club_id: club.id, p_xi: xi, p_bench: bench })
    ok('a suspended man may be saved in the Starting XI',
      !inXi.error, inXi.error?.message ?? 'saved')
    ok('and the save really put him there',
      (await roleOf(HIM.id as string)) === 'Starting XI',
      await roleOf(HIM.id as string))

    /* eleven DIFFERENT men without him, built from the squad rather than by
       swapping somebody who was in the eleven already -- which is what the
       first run did, and set_lineup refused it for having ten */
    const field = outfield.filter((p) => p.id !== HIM.id).map((p) => p.id as string)
    const xi2 = [keeper.id as string, ...field.slice(0, 10)]
    const onBench = await db.rpc('set_lineup', {
      p_club_id: club.id, p_xi: xi2, p_bench: [HIM.id as string, ...field.slice(10, 14)],
    })
    ok('and on the bench', !onBench.error, onBench.error?.message ?? 'saved')
    ok('which is where he ended up',
      (await roleOf(HIM.id as string)) === 'Bench', await roleOf(HIM.id as string))

    /* =================================================== C. make_sub === */
    rule('C. BRINGING HIM ON: REFUSED IN A LEAGUE MATCH, ALLOWED IN A FRIENDLY')
    await stage(false)
    const leagueSub = await db.rpc('make_sub', {
      p_manager: manager, p_match: F.id, p_off: OFF.id, p_on: HIM.id,
    })
    ok('a league match refuses him, with the reason and the count',
      /^SUSPENDED: /.test(leagueSub.error?.message ?? '')
      && (leagueSub.error?.message ?? '').includes('3 more'),
      leagueSub.error?.message ?? 'he came on')
    ok('and he did not come on',
      (await roleOf(HIM.id as string)) === 'Bench', await roleOf(HIM.id as string))

    await stage(true)
    const friendlySub = await db.rpc('make_sub', {
      p_manager: manager, p_match: F.id, p_off: OFF.id, p_on: HIM.id,
    })
    ok('a FRIENDLY lets him come on', !friendlySub.error,
      friendlySub.error?.message ?? JSON.stringify(friendlySub.data).slice(0, 90))
    ok('and he is on the pitch',
      (await roleOf(HIM.id as string)) === 'Starting XI', await roleOf(HIM.id as string))
    ok('with his league ban untouched by the friendly',
      (await banOf(HIM.id as string)) === 3, String(await banOf(HIM.id as string)))

    /* =============================================== D. set_sub_queue == */
    rule('D. QUEUEING HIM: THE SAME TWO ANSWERS, WHEN THE PLAN IS CONFIRMED')
    await stage(false)
    const plan = { subs: [{ off: OFF.id, on: HIM.id }] }
    const leagueQueue = await db.rpc('set_sub_queue', {
      p_manager: manager, p_match: F.id, p_queue: plan,
    })
    ok('a league plan is refused when it is confirmed',
      /^SUSPENDED: /.test(leagueQueue.error?.message ?? ''),
      leagueQueue.error?.message ?? 'accepted')

    await stage(true)
    const friendlyQueue = await db.rpc('set_sub_queue', {
      p_manager: manager, p_match: F.id, p_queue: plan,
    })
    ok('and a friendly plan is accepted', !friendlyQueue.error,
      friendlyQueue.error?.message ?? JSON.stringify(friendlyQueue.data).slice(0, 90))

    /* ============================================= E. flush_sub_queue == */
    rule('E. AND AT THE WHISTLE: DROPPED IN A LEAGUE MATCH, MADE IN A FRIENDLY')
    /**
     * A plan is checked twice -- once when it is confirmed, once when the
     * clock reaches the stoppage -- because a man can be suspended in
     * between. The queue is written straight into the row here, which is
     * the state flush_sub_queue would find if the ban had arrived after the
     * plan was confirmed.
     */
    await stage(false)
    await db.from('matches').update({
      [`${side}_queue`]: plan,
    }).eq('id', F.id as string)
    const leagueFlush = await db.rpc('flush_sub_queue', { p_match: F.id, p_minute: 30 })
    const lf = JSON.stringify(leagueFlush.data ?? leagueFlush.error)
    ok('the league plan drops him by name, with SUSPENDED as the reason',
      lf.includes('SUSPENDED'), lf.slice(0, 160))
    ok('and he is still on the bench',
      (await roleOf(HIM.id as string)) === 'Bench', await roleOf(HIM.id as string))

    await stage(true)
    await db.from('matches').update({
      [`${side}_queue`]: plan,
    }).eq('id', F.id as string)
    const friendlyFlush = await db.rpc('flush_sub_queue', { p_match: F.id, p_minute: 30 })
    const ff = JSON.stringify(friendlyFlush.data ?? friendlyFlush.error)
    ok('the friendly plan is carried out, with nothing dropped',
      !ff.includes('SUSPENDED'), ff.slice(0, 160))
    ok('and he came on', (await roleOf(HIM.id as string)) === 'Starting XI',
      await roleOf(HIM.id as string))

    /* ========================================= F. a dismissal, in one == */
    rule('F. A MAN DISMISSED IN A FRIENDLY STILL TAKES NO FURTHER PART IN IT')
    /**
     * 089's rule, and 095 does not touch it. The ban is a league matter;
     * being sent off is about THIS match, whatever kind it is.
     */
    await stage(true, [{
      minute: 40, type: 'red_card', redKind: 'straight', team: side,
      player: HIM.name, playerId: HIM.id, commentary: `${HIM.name}.`,
    }])
    const sentOff = await db.rpc('make_sub', {
      p_manager: manager, p_match: F.id, p_off: OFF.id, p_on: HIM.id,
    })
    ok('he cannot be brought on in the friendly he was sent off in',
      (sentOff.error?.message ?? '').includes('SENT_OFF'),
      sentOff.error?.message ?? 'he came on')
    /**
     * AND HE HAS TO BE ON THE PITCH TO ASK THE QUESTION. The staging has
     * him on the bench, where make_sub's own NOT_ON_PITCH answers first --
     * which is a true answer to a different question, and is what the
     * first run of this measured. A man sent off IS in the eleven as far
     * as squad_role is concerned: nothing moves him out of it.
     */
    await db.from('players').update({ squad_role: 'Starting XI' }).eq('id', HIM.id as string)
    const outAgain = await db.rpc('make_sub', {
      p_manager: manager, p_match: F.id, p_off: HIM.id, p_on: SPARE.id,
    })
    ok('nor replaced in it, because he already left the field',
      (outAgain.error?.message ?? '').includes('SENT_OFF'),
      outAgain.error?.message ?? 'he was replaced')

    /* ====================================== G. and it imposes nothing == */
    rule('G. AND A COMPLETED FRIENDLY NEITHER IMPOSES NOR SERVES')
    await stage(true, [
      {
        minute: 40, type: 'red_card', redKind: 'straight', team: side,
        player: SPARE.name, playerId: SPARE.id, commentary: `${SPARE.name}.`,
      },
      {
        minute: 55, type: 'yellow_card', team: side, player: OFF.name,
        playerId: OFF.id, commentary: `${OFF.name}.`,
      },
    ])
    await db.from('matches').update({
      status: 'completed', discipline_applied: false,
      full_time_at: new Date(Date.now() - 60_000).toISOString(),
      /* nobody on the sheet, which is the state that would let a league
         match serve a ban: so if anything here serves one, it is not for
         want of a reason to */
      lineup_before: null,
    }).eq('id', F.id as string)

    const out = await db.rpc('apply_match_discipline', { p_match: F.id })
    const said = (out.data ?? {}) as { skipped?: string; served?: number; banned?: unknown[] }
    ok('the friendly is skipped as a friendly',
      said.skipped === 'FRIENDLY', JSON.stringify(said).slice(0, 120))
    ok('the straight red in it imposed nothing',
      (await banOf(SPARE.id as string)) === 0, String(await banOf(SPARE.id as string)))
    ok('the yellow in it was not counted',
      ((await db.from('players').select('yellows_season').eq('id', OFF.id).maybeSingle())
        .data?.yellows_season ?? 0) === 0)
    ok('and the suspension it did not generate, it did not serve either',
      (await banOf(HIM.id as string)) === 3, String(await banOf(HIM.id as string)))
    const claimed = (await db.from('matches').select('discipline_applied')
      .eq('id', F.id as string).maybeSingle()).data?.discipline_applied
    ok('but the match is claimed, so no pass will come back to it for ever',
      claimed === true, String(claimed))
  } finally {
    await restore()
  }

  say()
  say('='.repeat(64))
  if (fail.length) {
    say(`${pass} passed, ${fail.length} FAILED`)
    for (const f of fail) say('  FAIL  ' + f)
    process.exit(1)
  }
  say(`Every check passed (${pass}).`)
}

main().catch((e: unknown) => {
  console.error('FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
