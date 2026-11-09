/**
 * Tactix FM — Squad
 *
 * GET  /api/squad   -> the manager's players, plus formation and tactic
 * POST /api/squad   -> save the tactic, and/or the Starting XI and bench
 *   body: { tactic?, formation?, startingXI?: string[], bench?: string[] }
 *
 * Both identify the manager from the access token, never from the request,
 * so nobody can read or change another club's setup.
 *
 * STARTING XI (chat 39): the manager picks 11 players. The rules are checked
 * here with clear messages, and again inside the set_lineup() database
 * function, which changes every player's role in ONE statement -- so a club
 * can never be left half-saved with no valid XI.
 *
 * The bench is the 7 substitutes for a match -- only they can come on (chat
 * 39). A manager chooses them; if an XI is sent without a bench, the best 7 of
 * the rest are used, so nobody is ever left without substitutes.
 *
 * FORMATION (chat 39): the engine now uses it, so the Starting XI must match
 * the shape chosen -- pick 3-5-2 and you field 3 defenders, 5 midfielders and
 * 2 forwards. The rules come from the engine itself, so the two can never
 * drift apart.
 */

import { NextResponse } from 'next/server'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { matchInPlay, IN_PLAY_MESSAGE } from '../../../lib/inPlay'
import { FORMATIONS as SHAPES, DEFAULT_FORMATION } from '../../../lib/engine/match-engine'
import { lineupProblem } from '../../../lib/lineup'
import { playsValue, positionWrites, reshape, slotsFor } from '../../../lib/squadShape'

export const FORMATIONS = Object.keys(SHAPES)

export const TACTICS = ['attacking', 'balanced', 'defensive', 'counter']

const XI_SIZE = 11
const BENCH_SIZE = 7

const GROUPS = {
  gk: { label: 'goalkeeper', positions: ['GK'] },
  def: { label: 'defenders', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  mid: { label: 'midfielders', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  fwd: { label: 'forwards', positions: ['ST', 'CF', 'LW', 'RW'] },
}

/** Exactly the shape the chosen formation calls for. */
export function xiRulesFor(formation: string | null | undefined) {
  const shape = (SHAPES[formation ?? ''] ?? SHAPES[DEFAULT_FORMATION]).shape
  return [
    { ...GROUPS.gk, min: 1, max: 1 },
    { ...GROUPS.def, min: shape.def, max: shape.def },
    { ...GROUPS.mid, min: shape.mid, max: shape.mid },
    { ...GROUPS.fwd, min: shape.fwd, max: shape.fwd },
  ]
}

/**
 * Put the eleven into the shape the manager has chosen (chat 42, corrected
 * chat 49).
 *
 * WHAT WAS WRONG WITH IT. It read each man's `position` and ignored his
 * `plays`, then wrote a value for every man in the side: null for anyone
 * whose own line had room, and CB/CM/ST for anyone it had to move. So a
 * manager who had put his holding midfielder on the left, or his full-back
 * into the middle of a back three, lost that the next time he touched the
 * formation -- and he lost it silently, because the server never said a
 * word about it. Every man in the XI was written on every save, whether
 * anything about him had changed or not.
 *
 * WHAT IT DOES NOW. It starts from where each man is actually playing
 * (`plays ?? position`), keeps everyone whose LINE the new shape still has
 * room for exactly where he was -- name and all -- and moves only the men a
 * line has no room for. It writes only the rows that changed. The rule is
 * lib/squadShape.ts's `reshape`, which is the same one the page runs, so
 * the shape a manager is shown is the shape he gets.
 */
async function slotIntoShape(clubId: string, formation: string) {
  const shape = (SHAPES[formation] ?? SHAPES[DEFAULT_FORMATION]).shape

  const { data: xi } = await supabaseAdmin
    .from('players')
    .select('id, name, position, overall_rating, plays')
    .eq('club_id', clubId)
    .eq('squad_role', 'Starting XI')

  const men = (xi ?? []).map((p) => ({
    id: p.id as string,
    name: (p.name ?? '') as string,
    position: p.position as string,
    overall_rating: Number(p.overall_rating ?? 0),
  }))
  if (men.length === 0) return

  const baseline = new Map(
    (xi ?? []).map((p) => [p.id as string, (p.plays as string | null) ?? (p.position as string)]),
  )
  const { want } = reshape(men, baseline, slotsFor(formation, shape))

  const was = new Map((xi ?? []).map((p) => [p.id as string, (p.plays as string | null) ?? null]))
  for (const p of men) {
    const next = playsValue(p.position, want.get(p.id) ?? p.position)
    if (next === (was.get(p.id) ?? null)) continue
    await supabaseAdmin.from('players').update({ plays: next }).eq('id', p.id)
  }
}

/**
 * Save the positions the manager actually chose on the pitch.
 *
 * The page sends the whole eleven, so this is one request rather than one
 * per man. The rule is pure and lives in lib/squadShape.ts, which is where
 * the page reads it from too; only the rows that changed are written.
 */
async function applyPositions(
  clubId: string,
  requested: { playerId: string; plays: string | null }[],
): Promise<string | null> {
  const { data: xi, error } = await supabaseAdmin
    .from('players')
    .select('id, position, plays')
    .eq('club_id', clubId)
    .eq('squad_role', 'Starting XI')
  if (error) throw new Error(`Could not read your Starting XI: ${error.message}`)

  const outcome = positionWrites(
    (xi ?? []).map((p) => ({
      id: p.id as string,
      position: p.position as string,
      plays: (p.plays as string | null) ?? null,
    })),
    requested,
  )
  if ('error' in outcome) return outcome.error

  for (const w of outcome.writes) {
    const { error: saveErr } = await supabaseAdmin
      .from('players')
      .update({ plays: w.plays })
      .eq('id', w.id)
    if (saveErr) throw new Error(`Could not save a position: ${saveErr.message}`)
  }
  return null
}

/**
 * WHERE EACH MAN STANDS ON THE PITCH — players.pitch_slot.
 *
 * A manager swapped his 83-rated centre-back with his 70-rated one and
 * neither moved (Ola, 9 November, with a recording). Both play CB, and the
 * only thing a side stored about a man's place was what he PLAYS, so there
 * was nothing in the database that could tell the two apart. There is now.
 *
 * IT IS A DRAWING AND NOTHING ELSE. The match engine never reads it: it
 * reads `plays`, through slotFit and through which line a man is counted
 * in, and a swap of two centre-backs changes neither. Left against right
 * is still worth exactly nothing in a match, which is as it was.
 *
 * BOTH OF THESE ARE ALLOWED TO FAIL, and that is deliberate. The column
 * arrives in migration 087, and until it has been applied every read here
 * comes back empty and every write is skipped -- so the page swaps men
 * perfectly well and simply does not remember it over a refresh, rather
 * than failing to load a squad at all. A preview build pointed at a
 * database without the column keeps working.
 */
const PLACES = 11

async function readSpots(clubId: string): Promise<Map<string, number>> {
  const { data, error } = await supabaseAdmin
    .from('players')
    .select('id, pitch_slot')
    .eq('club_id', clubId)
  if (error || !data) return new Map()
  return new Map(
    data
      .filter((r) => typeof (r as { pitch_slot?: unknown }).pitch_slot === 'number')
      .map((r) => [r.id as string, (r as { pitch_slot: number }).pitch_slot]),
  )
}

/**
 * Store the arrangement the manager is looking at.
 *
 * The whole eleven comes in one request, so this also clears the place of
 * everyone outside it: a man dropped to the bench with a place still
 * against his name would be pinned to it the next time he was picked. A
 * save therefore heals whatever was there, whoever wrote it.
 */
async function applyPlaces(
  clubId: string,
  places: { playerId: string; slot: number }[],
): Promise<string | null> {
  const { data: xi, error } = await supabaseAdmin
    .from('players')
    .select('id, pitch_slot')
    .eq('club_id', clubId)
    .eq('squad_role', 'Starting XI')
  if (error) return null // no column, or no read: the arrangement is not stored

  const inXi = new Set((xi ?? []).map((p) => p.id as string))
  const was = new Map(
    (xi ?? []).map((p) => [p.id as string, (p as { pitch_slot?: number | null }).pitch_slot ?? null]),
  )

  const taken = new Set<number>()
  const wanted = new Map<string, number>()
  for (const p of places) {
    if (!inXi.has(p.playerId)) return 'One of those players is not in your Starting XI.'
    if (!Number.isInteger(p.slot) || p.slot < 0 || p.slot >= PLACES) {
      return 'That is not a place on the pitch.'
    }
    if (taken.has(p.slot) || wanted.has(p.playerId)) {
      return 'Two players cannot stand in the same place.'
    }
    taken.add(p.slot)
    wanted.set(p.playerId, p.slot)
  }

  for (const [id, slot] of wanted) {
    if (was.get(id) === slot) continue
    await supabaseAdmin.from('players').update({ pitch_slot: slot }).eq('id', id)
  }
  // the same blanket clear the route already does for `plays` and `push`
  // when a man leaves the eleven, for the same reason
  await supabaseAdmin
    .from('players')
    .update({ pitch_slot: null })
    .eq('club_id', clubId)
    .neq('squad_role', 'Starting XI')
  return null
}

async function managerFrom(request: Request) {
  const header = request.headers.get('authorization') ?? ''
  const token = header.toLowerCase().startsWith('bearer ')
    ? header.slice(7).trim()
    : ''

  if (!token) return { error: 'You are not signed in.', status: 401 as const }

  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data?.user) {
    return { error: 'Your session has expired. Sign in again.', status: 401 as const }
  }
  return { managerId: data.user.id }
}

export async function GET(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, name, league_tier, selected_formation, selected_tactic, squad_selected_at, training_facilities_level')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    const { data: players, error: playerErr } = await supabaseAdmin
      .from('players')
      .select(
        'id, name, age, position, squad_role, overall_rating, potential_rating, profile, freshness, injured_for, plays, push, retiring, apps, training_focus, pace, shooting, passing, defending',
      )
      .eq('club_id', club.id)
      .order('overall_rating', { ascending: false })

    if (playerErr) throw new Error(`Could not read your squad: ${playerErr.message}`)

    // where each man stands, read on its own so a database without the
    // column yet simply has no arrangement (see readSpots)
    const spots = await readSpots(club.id)

    /**
     * THE HUB'S PRICE, FOR THE TRAINING PAGE.
     *
     * Two additive fields, read only. /training shows the hub's level
     * beside what the next one costs and whether the manager can afford
     * it, and nothing here could tell it either: this route returned
     * trainingSlots and no coins at all.
     *
     * training_cost() is IMMUTABLE and returns NULL above level 5 --
     * which is how upgrade_training() knows to raise CAPPED. A null here
     * means the hub is finished, and the page says so instead of
     * offering a purchase that cannot succeed.
     *
     * Neither field changes anything the squad page already reads.
     */
    const level = Number(club.training_facilities_level ?? 1)
    const [{ data: manager }, { data: nextCost }] = await Promise.all([
      supabaseAdmin.from('managers').select('coins').eq('id', who.managerId).maybeSingle(),
      supabaseAdmin.rpc('training_cost', { p_level: level + 1 }),
    ])

    return NextResponse.json({
      ok: true,
      coins: Number((manager as { coins?: number } | null)?.coins ?? 0),
      hubNextCost: nextCost === null || nextCost === undefined ? null : Number(nextCost),
      club: {
        id: club.id,
        name: club.name,
        tier: club.league_tier,
        formation: club.selected_formation ?? '4-4-2',
        tactic: club.selected_tactic ?? 'balanced',
        squadPicked: Boolean(club.squad_selected_at),
        // how many players can be on training focus (chat 41)
        trainingSlots: Number(club.training_facilities_level ?? 1),
      },
      players: (players ?? []).map((p) => ({
        ...p,
        pitch_slot: spots.get(p.id as string) ?? null,
      })),
      formations: FORMATIONS,
      shapes: Object.fromEntries(Object.entries(SHAPES).map(([k, v]) => [k, v.shape])),
      tactics: TACTICS,
      xiRules: xiRulesFor(club.selected_formation),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not load your squad.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}

/** Which line each position belongs to: 0 keeper, 1 defence, 2 midfield, 3 attack. */
const LINE_OF: Record<string, number> = {
  GK: 0,
  CB: 1, LB: 1, RB: 1, LWB: 1, RWB: 1,
  CDM: 2, CM: 2, CAM: 2, LM: 2, RM: 2,
  ST: 3, CF: 3, LW: 3, RW: 3,
}

export async function POST(request: Request) {
  try {
    const who = await managerFrom(request)
    if ('error' in who) {
      return NextResponse.json({ ok: false, error: who.error }, { status: who.status })
    }

    const body = await request.json().catch(() => null)
    const formation = body?.formation ? String(body.formation) : null
    const tactic = body?.tactic ? String(body.tactic) : null
    const startingXI: string[] | null = Array.isArray(body?.startingXI)
      ? body.startingXI.map((x: unknown) => String(x))
      : null
    const chosenBench: string[] | null = Array.isArray(body?.bench)
      ? body.bench.map((x: unknown) => String(x))
      : null

    /**
     * WHERE EACH MAN PLAYS, for the whole eleven at once (chat 49).
     *
     * The pitch lets a manager move anyone, so a save has to carry the
     * positions he chose. Without this the route read the eleven and worked
     * the positions out again from scratch, which threw his arrangement
     * away the moment he pressed Save.
     */
    const positions: { playerId: string; plays: string | null }[] | null =
      Array.isArray(body?.positions)
        ? body.positions.map((p: { playerId?: unknown; plays?: unknown }) => ({
            playerId: String(p?.playerId ?? ''),
            plays: p?.plays === null || p?.plays === undefined || p?.plays === '' ? null : String(p.plays),
          }))
        : null

    /**
     * AND WHERE EACH OF THEM STANDS (9 November).
     *
     * `positions` cannot carry this: two centre-backs trading sides both
     * still play CB, so the whole swap is invisible to it. The places come
     * alongside, and are stored separately.
     */
    const places: { playerId: string; slot: number }[] | null =
      Array.isArray(body?.places)
        ? body.places.map((p: { playerId?: unknown; slot?: unknown }) => ({
            playerId: String(p?.playerId ?? ''),
            slot: Number(p?.slot),
          }))
        : null

    const playerAction = body?.action === 'player'


    /**
     * TRAINING FOCUS (chat 41): body { action: 'focus', playerId, on }.
     * Decided inside set_training_focus(), which locks the club, so two quick
     * taps can never put more players on focus than the hub has room for.
     */
    if (body?.action === 'focus') {
      const { data, error } = await supabaseAdmin.rpc('set_training_focus', {
        p_manager: who.managerId,
        p_player: String(body?.playerId ?? ''),
        p_on: Boolean(body?.on),
      })
      if (error) {
        const m = error.message
        const text = m.includes('FOCUS_FULL')
          ? 'Your training hub is full. Take someone off focus, or build the hub up.'
          : m.includes('NOT_YOURS')
            ? 'That player is not in your squad.'
            : 'Could not change training focus just now.'
        return NextResponse.json({ ok: false, error: text }, { status: 400 })
      }
      return NextResponse.json({ ok: true, result: data })
    }

    if (!formation && !tactic && !startingXI && !positions && !places && !playerAction) {
      return NextResponse.json(
        { ok: false, error: 'Nothing to save.' },
        { status: 400 },
      )
    }

    if (formation && !FORMATIONS.includes(formation)) {
      return NextResponse.json(
        { ok: false, error: 'That is not a formation you can play.' },
        { status: 400 },
      )
    }

    if (tactic && !TACTICS.includes(tactic)) {
      return NextResponse.json(
        { ok: false, error: 'That is not a tactic you can play.' },
        { status: 400 },
      )
    }

    const { data: club, error: clubErr } = await supabaseAdmin
      .from('clubs')
      .select('id, selected_formation')
      .eq('claimed_by', who.managerId)
      .maybeSingle()

    if (clubErr) throw new Error(`Could not read your club: ${clubErr.message}`)

    if (!club) {
      return NextResponse.json(
        { ok: false, error: 'You have not claimed a club yet.' },
        { status: 400 },
      )
    }

    /**
     * NOT WHILE THE MATCH IS ON (chat 43, Ola: "I was able to make
     * substitutions from the squad page during a match and it worked").
     *
     * It did, because the engine reads the eleven out of the players table
     * every time it advances. Saving a side here during a live match put men
     * straight onto the pitch -- no stoppage, no three-sub limit, nothing
     * written into subs_used -- while the opponent played by the rules. The
     * formation goes the same way: teamFor falls back to the club's standing
     * shape when the match has no override, so changing it here reshaped the
     * side mid-game.
     *
     * The tactic is deliberately NOT blocked. The match screen lets a manager
     * change it whenever he likes and counts nothing for it, so going through
     * the squad page wins him nothing he could not already have.
     *
     * Training focus and a single player's instructions are not blocked
     * either: focus is about the week, and instructions are what the match
     * screen itself offers at any minute.
     */
    if (startingXI || formation || positions || places) {
      if (await matchInPlay(club.id)) {
        return NextResponse.json({ ok: false, error: IN_PLAY_MESSAGE }, { status: 400 })
      }
    }

    /**
     * ONE PLAYER: WHERE HE PLAYS, AND HIS INSTRUCTION (chat 41).
     *
     * body: { action: 'player', playerId, plays?: position | null, push?: -1 | 0 | 1 }
     *
     * A man may be moved anywhere within his own line -- a CM to the left, a
     * CAM into the middle -- and plays a little worse out of his own position
     * (the engine's slotFit). He is never moved into another line from here:
     * who plays in which line is what the Starting XI and the formation decide.
     * Nobody is moved into goal, and a keeper is never moved out of it.
     */
    if (playerAction) {
      const playerId = String(body?.playerId ?? '')
      const { data: man, error: manErr } = await supabaseAdmin
        .from('players')
        .select('id, position, squad_role')
        .eq('id', playerId)
        .eq('club_id', club.id)
        .maybeSingle()
      if (manErr) throw new Error(`Could not read that player: ${manErr.message}`)
      if (!man) {
        return NextResponse.json({ ok: false, error: 'That player is not in your squad.' }, { status: 400 })
      }
      if (man.squad_role !== 'Starting XI') {
        return NextResponse.json(
          { ok: false, error: 'Only a man in your Starting XI can be moved or given an instruction.' },
          { status: 400 },
        )
      }

      const change: { plays?: string | null; push?: number } = {}

      if ('plays' in (body ?? {})) {
        const want = body.plays === null || body.plays === '' ? null : String(body.plays)
        if (want !== null && !(want in LINE_OF)) {
          return NextResponse.json({ ok: false, error: 'That is not a position.' }, { status: 400 })
        }
        /**
         * ANY OUTFIELD SLOT (chat 42). A man could only be moved within his
         * own line, which is what stopped Ola putting a right winger he had
         * paid 99,000 coins for into his midfield. He plays where his manager
         * puts him now; the engine already knows what that costs him -- full
         * strength in his own line, about 0.85 of himself one line away, 0.75
         * two lines away. Only the goalkeeper is fixed: a keeper stays in
         * goal, and nobody else goes in it.
         */
        if (want !== null && (want === 'GK') !== (man.position === 'GK')) {
          return NextResponse.json(
            {
              ok: false,
              error:
                man.position === 'GK'
                  ? 'A goalkeeper stays in goal.'
                  : 'Only a goalkeeper can play in goal.',
            },
            { status: 400 },
          )
        }
        // back in his own position is the same as having no slot at all
        change.plays = want === null || want === man.position ? null : want
      }

      if ('push' in (body ?? {})) {
        const n = Number(body.push)
        if (![-1, 0, 1].includes(n)) {
          return NextResponse.json({ ok: false, error: 'That is not an instruction.' }, { status: 400 })
        }
        if (man.position === 'GK' && n !== 0) {
          return NextResponse.json(
            { ok: false, error: 'A goalkeeper stays in his goal.' },
            { status: 400 },
          )
        }
        change.push = n
      }

      if (Object.keys(change).length === 0) {
        return NextResponse.json({ ok: false, error: 'Nothing to save.' }, { status: 400 })
      }

      const { error: saveErr } = await supabaseAdmin.from('players').update(change).eq('id', man.id)
      if (saveErr) throw new Error(`Could not save: ${saveErr.message}`)

      return NextResponse.json({ ok: true, player: { id: man.id, ...change } })
    }

    /**
     * THE SHAPE IS WHAT THE MANAGER PICKED (chat 42, Ola: "people are really
     * complaining about the stiffness of the formation... if they are using
     * 4-4-2 and they want to change to 3-5-2, let the shape be 3-5-2. That is
     * why some of the managers don't come online again").
     *
     * Choosing a formation used to be REFUSED unless the eleven already
     * matched it -- "3-5-2: that leaves you a midfielder short. Change your
     * Starting XI first." So a manager had to rebuild his side by hand before
     * the game would let him play the shape he wanted, which is the code
     * making him do its work.
     *
     * Now the choice stands and the men are moved into it. Each man keeps his
     * own line where the shape has room for him, by rating; whoever is left
     * fills the gaps in the nearest line, which costs him something in the
     * engine (0.90 one line away, 0.75 two) and is shown on the pitch.
     */
    if (formation && !startingXI && !positions) {
      await slotIntoShape(club.id, formation)
    }

    // ---- Starting XI ------------------------------------------------------
    if (startingXI) {
      const unique = Array.from(new Set(startingXI))
      if (unique.length !== XI_SIZE) {
        return NextResponse.json(
          { ok: false, error: `Pick exactly ${XI_SIZE} different players.` },
          { status: 400 },
        )
      }

      const { data: squad, error: squadErr } = await supabaseAdmin
        .from('players')
        .select('id, position, overall_rating, squad_role, injured_for, name')
        .eq('club_id', club.id)

      if (squadErr) throw new Error(`Could not read your squad: ${squadErr.message}`)

      const byId = new Map((squad ?? []).map((p) => [p.id as string, p]))
      const chosen = unique.map((id) => byId.get(id))

      if (chosen.some((p) => !p)) {
        return NextResponse.json(
          { ok: false, error: 'One of those players is not in your squad.' },
          { status: 400 },
        )
      }

      // An injured man cannot be picked (chat 40). The game puts one out two
      // minutes before kickoff if he is still there, but it should never have
      // been possible to choose him in the first place.
      const unfit = chosen.filter((p) => (p!.injured_for ?? 0) > 0)
      if (unfit.length > 0) {
        const names = unfit.map((p) => p!.name).join(', ')
        return NextResponse.json(
          {
            ok: false,
            error:
              unfit.length === 1
                ? `${names} is injured and cannot play yet.`
                : `${names} are injured and cannot play yet.`,
          },
          { status: 400 },
        )
      }

      // The shape is judged against the formation being saved, or the one
      // already chosen if the manager is only changing the side. A line may go
      // short only when there is nobody fit left to fill it (chat 41).
      const chosenIds = new Set(unique)
      const outside = (squad ?? []).filter((p) => !chosenIds.has(p.id as string))
      // The same eleven as now, sent only because the SUBSTITUTES changed, is
      // not judged again (chat 42, from Dare): moving a tired substitute to the
      // reserves must never be refused over the shape of the side.
      const sameEleven =
        !formation &&
        (squad ?? []).filter((p) => p.squad_role === 'Starting XI').length === XI_SIZE &&
        (squad ?? []).every((p) => (p.squad_role === 'Starting XI') === chosenIds.has(p.id as string))
      const wrong = sameEleven
        ? null
        : lineupProblem(
            chosen as { position: string; injured_for?: number | null }[],
            outside,
            xiRulesFor(formation ?? club.selected_formation),
          )
      if (wrong) {
        return NextResponse.json({ ok: false, error: wrong }, { status: 400 })
      }

      // the bench: the manager's choice, else the best 7 of everyone else
      const xiSet = new Set(unique)
      const rest = (squad ?? []).filter((p) => !xiSet.has(p.id as string))

      let bench: string[]
      if (chosenBench) {
        bench = Array.from(new Set(chosenBench)).filter((id) => !xiSet.has(id))
        if (bench.length > BENCH_SIZE) {
          return NextResponse.json(
            { ok: false, error: `Pick at most ${BENCH_SIZE} substitutes.` },
            { status: 400 },
          )
        }
        const ids = new Set(rest.map((p) => p.id as string))
        if (bench.some((id) => !ids.has(id))) {
          return NextResponse.json(
            { ok: false, error: 'One of those substitutes is not in your squad.' },
            { status: 400 },
          )
        }
        /**
         * Keep a FIT substitute keeper, if the squad has one to spare (chat
         * 42). An injured keeper counted as cover, which is how Opefc ended up
         * with an injured man holding the only bench keeper's place -- and,
         * when his starting keeper was hurt two minutes before kickoff, with
         * no keeper on the pitch at all.
         *
         * WHAT IT ASKS NOW (chat 56). It used to refuse whenever the bench
         * being saved had no fit keeper and the squad had one anywhere. For
         * a manager whose bench ALREADY had none that refused everything:
         * Ola could not swap his keepers, could not move an outfielder, could
         * not save at all, because every save was judged against a state he
         * was already in and could not leave. The rule now refuses the thing
         * it was written to stop -- a save that TAKES the last fit keeper off
         * the bench -- and lets a bench that was already short be saved
         * without being made worse. Nobody's bench is rebuilt for them; the
         * squad page says plainly when a keeper is missing and offers to fix
         * it.
         */
        const fit = (p: { injured_for?: number | null }) => (p.injured_for ?? 0) === 0
        const isKeeper = (p: { position?: string; injured_for?: number | null }) =>
          p.position === 'GK' && fit(p)
        const benchKeepers = rest.filter(
          (p) => bench.includes(p.id as string) && isKeeper(p),
        ).length
        const hadBenchKeeper = (squad ?? []).some(
          (p) => p.squad_role === 'Bench' && isKeeper(p),
        )
        if (benchKeepers < 1 && hadBenchKeeper) {
          return NextResponse.json(
            {
              ok: false,
              error:
                'Keep a fit goalkeeper among your substitutes. Swap him for one of your reserve keepers instead.',
            },
            { status: 400 },
          )
        }
      } else {
        /**
         * AN INJURED MAN IS NOT A SUBSTITUTE (chat 42, Ola: "I am moving
         * injured A. Diallo to reserves but he is coming back to substitute").
         *
         * When only the eleven is sent, the bench is chosen here: the best
         * seven outside the XI. It took the highest ratings and ignored
         * injuries, so Ola's injured 73 -- the best man in the squad -- was
         * picked again every time he changed anything, taking one of the seven
         * places for a player who cannot come on. A fit man is always
         * preferred; an injured one only fills a place nobody else can.
         */
        const fit = rest.filter((p) => (p.injured_for ?? 0) === 0)
        const hurt = rest.filter((p) => (p.injured_for ?? 0) > 0)
        const byRating = (a: { overall_rating?: number | null }, b: { overall_rating?: number | null }) =>
          (b.overall_rating ?? 0) - (a.overall_rating ?? 0)
        bench = [...fit.sort(byRating), ...hurt.sort(byRating)]
          .slice(0, BENCH_SIZE)
          .map((p) => p.id as string)
      }

      // Anyone coming INTO the XI arrives in his own position with no
      // instruction, even if he had one the last time he played (chat 41).
      await supabaseAdmin
        .from('players')
        .update({ plays: null, push: 0 })
        .eq('club_id', club.id)
        .neq('squad_role', 'Starting XI')

      const { error: lineupErr } = await supabaseAdmin.rpc('set_lineup', {
        p_club_id: club.id,
        p_xi: unique,
        p_bench: bench,
      })

      if (lineupErr) {
        throw new Error(
          `Could not save your Starting XI: ${lineupErr.message.replace('BAD_LINEUP: ', '')}. Nothing was changed.`,
        )
      }

      // A man who leaves the XI takes no slot and no instruction with him, so
      // one brought back later starts fresh in his own position (chat 41).
      await supabaseAdmin
        .from('players')
        .update({ plays: null, push: 0 })
        .eq('club_id', club.id)
        .neq('squad_role', 'Starting XI')

      /**
       * The manager's own arrangement if he sent one, otherwise the shape
       * he picked (chat 42). Only one of the two ever runs: working the
       * positions out again after he has chosen them is exactly the bug
       * this pair of lines used to be.
       */
      if (positions) {
        const wrong = await applyPositions(club.id, positions)
        if (wrong) return NextResponse.json({ ok: false, error: wrong }, { status: 400 })
      } else {
        await slotIntoShape(club.id, formation ?? club.selected_formation ?? DEFAULT_FORMATION)
      }
    }

    // positions on their own, with no change to the eleven
    if (positions && !startingXI) {
      const wrong = await applyPositions(club.id, positions)
      if (wrong) return NextResponse.json({ ok: false, error: wrong }, { status: 400 })
    }

    /**
     * The arrangement, last, because set_lineup decides who is in the
     * eleven and a place can only be stored against a man who is in it.
     */
    if (places) {
      const wrong = await applyPlaces(club.id, places)
      if (wrong) return NextResponse.json({ ok: false, error: wrong }, { status: 400 })
    }

    // ---- tactic (and formation, still stored) --------------------------------
    const update: Record<string, string> = {}
    if (formation) update.selected_formation = formation
    if (tactic) update.selected_tactic = tactic

    let savedFormation: string | null = null
    let savedTactic: string | null = null

    if (Object.keys(update).length > 0) {
      const { data: saved, error: saveErr } = await supabaseAdmin
        .from('clubs')
        .update(update)
        .eq('id', club.id)
        .select('selected_formation, selected_tactic')

      if (saveErr) throw new Error(`Could not save: ${saveErr.message}`)

      savedFormation = saved?.[0]?.selected_formation ?? null
      savedTactic = saved?.[0]?.selected_tactic ?? null
    }

    return NextResponse.json({
      ok: true,
      formation: savedFormation,
      tactic: savedTactic,
      lineupSaved: Boolean(startingXI),
      benchSaved: Boolean(chosenBench),
      positionsSaved: Boolean(positions),
      placesSaved: Boolean(places),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not save.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
