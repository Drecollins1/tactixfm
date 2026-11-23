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
import { LABEL, allows, isInstruction, keptAfterMove } from '../../../lib/instructions'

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
 * A DATABASE WITHOUT MIGRATION 087 IS NOT A FAULT, AND EVERYTHING ELSE IS
 * (Ola, 9 November, reviewing the first version of this: "a failed read
 * returns null as though successful, individual update errors are ignored,
 * and the response sets placesSaved based on whether a payload was
 * supplied. The page can consequently announce 'Saved' when the arrangement
 * was not stored").
 *
 * He was right, and the shape of the mistake was treating every error as
 * the one harmless error. So the two are told apart by their codes, which
 * PostgreSQL and PostgREST both give us:
 *
 *   42703    the column does not exist -- 087 has not been applied
 *   PGRST202 the function is not in the schema cache -- likewise
 *   anything else  a real fault, named and reported, never swallowed
 *
 * Without 087 the squad still LOADS, drawn the way it was drawn before any
 * of this existed, and the page says plainly that an arrangement cannot be
 * kept. What it never does is call an unsaved swap saved.
 */
/** A database message is not a sentence until it ends like one. */
const ended = (why: string) => (/[.!?]$/.test(why.trim()) ? why.trim() : why.trim() + '.')

const PLACES = 11

/**
 * 087 HAS NOT BEEN APPLIED. Not a fault: a database that is simply older.
 *
 * Two codes, and only these two, because each of them says that a schema
 * object is absent and is incapable of saying anything else:
 *
 *   42703     PostgreSQL, undefined_column. A select of pitch_slot against a
 *             table that has not got it -- or the function's own update,
 *             after someone dropped the column out from under it.
 *   PGRST202  PostgREST cannot find set_pitch_slots in the schema cache. The
 *             rpc below is the only thing that calls the function at all.
 *
 * WHAT IS NO LONGER HERE, AND WHY (Ola, 9 November: "a known permission
 * error must never be overridden by text mentioning the function"):
 *
 *   * A regex over the message. It read
 *     {code:'42501', message:'permission denied for function set_pitch_slots'}
 *     as an absent migration, because the text named the function -- and a
 *     statement timeout was worse still, because plpgsql writes
 *     'PL/pgSQL function set_pitch_slots(uuid,jsonb) line 58' into the
 *     CONTEXT of every error raised anywhere inside the function. The
 *     fallback therefore matched very nearly every real fault the function
 *     was capable of producing. The code is the evidence; the prose is not.
 *
 *   * PGRST203. "Could not choose the best candidate function between..."
 *     means set_pitch_slots exists TWICE, under two signatures. That is a
 *     deployment to be repaired, not a migration to be waited for, and
 *     calling it an absence would have hidden it for as long as it lasted.
 *
 * An error carrying no code at all is a fault, deliberately. Of the two ways
 * to be wrong here, telling a manager his arrangement was not kept when it
 * was costs him one press of Save; telling him it was kept when it was not
 * is the bug he reported in the first place.
 */
const NOT_INSTALLED = new Set(['42703', 'PGRST202'])
const notInstalled = (err: { code?: string | null; message?: string } | null) =>
  Boolean(err && NOT_INSTALLED.has(String(err.code ?? '')))

/** What the database can tell us, and what it cannot. */
type Spots =
  | { spots: Map<string, number>; available: true; why: null }
  | { spots: Map<string, number>; available: false; why: string }

async function readSpots(clubId: string): Promise<Spots> {
  const { data, error } = await supabaseAdmin
    .from('players')
    .select('id, pitch_slot')
    .eq('club_id', clubId)

  if (error) {
    /**
     * Either way the squad loads and the pitch is worked out, because a
     * drawing is not worth refusing a manager his squad over -- but the
     * reason is carried out to the page, and the page stops promising that
     * a swap will be kept.
     */
    return {
      spots: new Map(),
      available: false,
      why: notInstalled(error)
        ? 'Arrangements are not switched on for this database yet (migration 087).'
        : `The database could not be asked where your men stand: ${error.message}`,
    }
  }

  return {
    spots: new Map(
      (data ?? [])
        .filter((r) => typeof (r as { pitch_slot?: unknown }).pitch_slot === 'number')
        .map((r) => [r.id as string, (r as { pitch_slot: number }).pitch_slot]),
    ),
    available: true,
    why: null,
  }
}

/**
 * Is this arrangement one that could be stored at all?
 *
 * Run BEFORE anything is written, so a malformed arrangement costs the
 * manager nothing: his side is not half-saved and then refused. The same
 * rules are enforced again inside set_pitch_slots(), which is where they
 * actually hold -- these are here so the save can be refused before it
 * starts rather than unwound after it.
 *
 * `xi` is the eleven this request is SAVING, not the one on the database,
 * because the two are changed by the same request.
 */
function placesProblem(
  places: { playerId: string; slot: number }[],
  xi: string[],
): string | null {
  const wanted = new Map<string, number>()
  const taken = new Set<number>()
  const inXi = new Set(xi)

  for (const p of places) {
    if (!p.playerId) return 'An arrangement named a player with no id.'
    if (!inXi.has(p.playerId)) return 'One of those players is not in your Starting XI.'
    if (!Number.isInteger(p.slot) || p.slot < 0 || p.slot >= PLACES) {
      return 'That is not a place on the pitch.'
    }
    if (wanted.has(p.playerId)) return 'A player was given two places.'
    if (taken.has(p.slot)) return 'Two players cannot stand in the same place.'
    wanted.set(p.playerId, p.slot)
    taken.add(p.slot)
  }

  /**
   * ALL OF THEM OR NONE. A partial arrangement is not a drawing: the page
   * discards one that does not cover the whole eleven (squadShape's
   * validSpots) and works the pitch out instead, so storing one would be
   * storing something nothing will ever read.
   */
  if (wanted.size !== inXi.size) {
    return `An arrangement must place all ${inXi.size} of your eleven, not ${wanted.size}.`
  }
  return null
}

/** The eleven as the database holds it, for a save that is not changing it. */
async function storedXi(clubId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('players')
    .select('id')
    .eq('club_id', clubId)
    .eq('squad_role', 'Starting XI')
  if (error) throw new Error(`Could not read your Starting XI: ${error.message}`)
  return (data ?? []).map((p) => p.id as string)
}

/** What happened to the arrangement, in words the caller can act on. */
type PlacesOutcome =
  | { stored: true }
  /** 087 is not applied: everything else saved, and the page says so */
  | { stored: false; available: false; why: string }
  /** a real fault, after the rest of the save went through */
  | { stored: false; available: true; why: string }

/**
 * Store the arrangement the manager is looking at — all of it, or none.
 *
 * One call to set_pitch_slots(), which is one transaction. The loop of
 * eleven unchecked updates this replaces could fail on the fourth and
 * leave a side with two men in one place and the page saying "Saved".
 */
async function applyPlaces(
  clubId: string,
  places: { playerId: string; slot: number }[],
): Promise<PlacesOutcome> {
  const { error } = await supabaseAdmin.rpc('set_pitch_slots', {
    p_club_id: clubId,
    p_places: places.map((p) => ({ playerId: p.playerId, slot: p.slot })),
  })
  if (!error) return { stored: true }

  if (notInstalled(error)) {
    return {
      stored: false,
      available: false,
      why: 'Arrangements are not switched on for this database yet (migration 087).',
    }
  }

  // the function's own refusals, which the checks above should have caught
  const bad = /BAD_PLACES:\s*(.*)$/m.exec(error.message ?? '')
  return {
    stored: false,
    available: true,
    why: bad ? bad[1].trim() : `The database refused the arrangement: ${error.message}`,
  }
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

    /**
     * HIS CARDS COME WITH HIM (109). `yellows_season` is the bookings
     * counting toward his next five -- a cycle counter, not a season total,
     * because five are subtracted the moment a ban is imposed -- and `bans`
     * is the sanctions themselves, each one saying how many five-yellow
     * groups went into it. The screen needs both and must not add them;
     * lib/discipline.ts is the only thing that reads them.
     *
     * Two more columns on a select this route already makes. Every field is
     * passed straight through to the page below, so nothing else changes.
     */
    const { data: players, error: playerErr } = await supabaseAdmin
      .from('players')
      .select(
        /**
         * owner_club_id SAYS HE IS SOMEBODY ELSE'S (110). He is in this
         * squad and picked like anyone else -- club_id is what the eleven,
         * the engine and the discipline all read, and it is truthful -- but
         * the card has to say so, because he cannot be sold, swapped, marked
         * not for sale or lent on, and he goes home at the season's end.
         */
        /**
         * loan_listed SAYS HE IS ADVERTISED (112). The owner's own screen is
         * the only place the flag can be changed, so it is the only place
         * that has to read it. A WILLINGNESS TO BE ASKED and nothing more:
         * it reserves nothing, promises nothing and is not consulted by
         * propose_loan, so an unlisted man is exactly as requestable.
         */
        'id, name, age, position, squad_role, overall_rating, potential_rating, profile, freshness, injured_for, ban_matches, ban_reason, yellows_season, bans, plays, push, instruction, retiring, apps, training_focus, not_for_sale, owner_club_id, loan_until, loan_listed, pace, shooting, passing, defending',
      )
      .eq('club_id', club.id)
      .order('overall_rating', { ascending: false })

    if (playerErr) throw new Error(`Could not read your squad: ${playerErr.message}`)

    // where each man stands, read on its own so a database without 087
    // loads the squad anyway -- and says why it cannot keep an arrangement
    const where = await readSpots(club.id)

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

    /**
     * THE LIVE BIDS AGAINST THIS SQUAD (108), counted once for the whole of
     * it. Marking a man not for sale ends his bids, and the confirmation on
     * the squad screen says how many that is before the manager taps it.
     *
     * A failure here is a confirmation without a number, never a squad that
     * will not load: the count is a courtesy and set_not_for_sale reports
     * the real figure afterwards.
     */
    const bidsFor: Record<string, number> = {}
    try {
      const mine = new Set((players ?? []).map((p) => p.id as string))
      const { data: live } = await supabaseAdmin
        .from('offers')
        .select('player_id, swap_player_id')
        .or(`to_club_id.eq.${club.id},from_club_id.eq.${club.id}`)
        .in('status', ['pending', 'countered'])
        .gt('expires_at', new Date().toISOString())
      /**
       * BOTH WAYS HE CAN BE IN A DEAL, which is what set_not_for_sale ends:
       * a bid FOR him (player_id, in an offer to this club) and a bid that
       * offers HIM in exchange (swap_player_id, in an offer this club made).
       */
      for (const o of live ?? []) {
        for (const id of [o.player_id, o.swap_player_id]) {
          if (id && mine.has(id as string)) {
            bidsFor[id as string] = (bidsFor[id as string] ?? 0) + 1
          }
        }
      }
    } catch {
      // a missing number is not a reason to fail the screen
    }

    /**
     * WHAT EACH ADVERT IS WORTH TODAY (112), asked of loan_listing_state and
     * not worked out here.
     *
     * A listing is a willingness, and a willingness can be DORMANT: a man who
     * is in the eleven, marked not for sale, already out on loan, or whose
     * club has its two loan places full cannot be lent today, so the shop
     * window does not show him. His own manager is the one person who has to
     * be told that, or his advert simply appears nowhere and he never learns
     * why.
     *
     * ONE PLACE DECIDES. A second copy of that order of reasons on this side
     * is a second chance to tell him something the Loans screen disagrees
     * with -- the same division of labour /api/loans keeps with
     * loan_fee_cap. Only the men who are actually listed are asked about,
     * which is nought to a handful of calls.
     *
     * A failure here is a squad screen with no explanation, never a squad
     * screen that will not load: the words are a courtesy and
     * set_loan_listed returns the real state the moment it is tapped.
     */
    const listings: Record<string, string> = {}
    try {
      for (const p of players ?? []) {
        if (!p.loan_listed) continue
        const { data: state } = await supabaseAdmin.rpc('loan_listing_state', {
          p_player: p.id as string,
        })
        if (state) listings[p.id as string] = String(state)
      }
    } catch {
      // a missing word is not a reason to fail the screen
    }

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
        pitch_slot: where.spots.get(p.id as string) ?? null,
      })),
      /**
       * HOW MANY LIVE BIDS EACH MAN HAS (108), so that marking him not for
       * sale can name the cost BEFORE the tap rather than after it. One
       * query for the whole squad; a man nobody wants is simply absent.
       */
      bids: bidsFor,
      /**
       * WHY AN ADVERT IS DORMANT (112), keyed by player id and present only
       * for the men who are on the loan list. 'listed' means the shop window
       * is showing him; anything else is the reason it is not.
       */
      listings,
      /**
       * WHETHER A SWAP CAN BE KEPT AT ALL, so the page can say so before a
       * manager rearranges his side and loses it. `why` is the reason,
       * which is either "087 is not applied" or the database's own words.
       */
      arrangements: { available: where.available, why: where.why },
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

    /**
     * NOT FOR SALE (108): body { action: 'forsale', playerId, forSale }.
     *
     * Its own action rather than part of `player`, because that one is about
     * the Starting XI -- where a man stands and what he is told -- and this
     * is about any man in the squad, substitute and reserve alike.
     *
     * Everything that matters happens inside set_not_for_sale: it locks the
     * player, checks he is still YOURS after taking the lock, sets the mark
     * and ends the live bids in one transaction. The disabled button on the
     * other screens is manners; this is the rule.
     */
    if (body?.action === 'forsale') {
      const { data, error } = await supabaseAdmin.rpc('set_not_for_sale', {
        p_manager: who.managerId,
        p_player: String(body?.playerId ?? ''),
        p_on: Boolean(body?.forSale),
      })
      if (error) {
        const m = error.message
        /* ON_LOAN is 110-14: a borrower marking someone else's man not for
           sale would block his own return, because players_not_for_sale_guard
           raises on any club-to-club move of a marked man. The squad screen
           hides the button for a borrowed player, so this is the backstop --
           and a backstop that says "could not change that just now" tells a
           manager nothing about why. */
        const text = m.includes('ON_LOAN')
          ? 'He is on loan from another club, so you cannot mark him.'
          : m.includes('NOT_YOURS')
            ? 'He is not in your squad any more.'
            : m.includes('NO_PLAYER')
              ? 'That player does not exist.'
              : m.includes('NO_CLUB')
                ? 'You have not claimed a club yet.'
                : 'Could not change that just now.'
        return NextResponse.json({ ok: false, error: text }, { status: 400 })
      }
      return NextResponse.json({ ok: true, result: data })
    }

    /**
     * THE LOAN LIST (112): body { action: 'loanlist', playerId, listed }.
     *
     * Its own action beside 'forsale' and for the same reason: it is about
     * any man in the squad rather than about the eleven. The two are
     * independent -- this one does not read `not_for_sale`, does not clear
     * it, and is not refused by it.
     *
     * ONLY THE OWNING MANAGER, AND set_loan_listed IS WHAT ENFORCES IT: it
     * locks the player, checks he is still at this manager's club AFTER
     * taking the lock, and refuses a borrowed man (ON_LOAN) and an academy
     * boy (NOT_A_SENIOR). The button on the screen is manners; this is the
     * rule, and a hand-rolled fetch gets the same answer.
     *
     * TAKING AN ADVERT DOWN CANCELS NOTHING. Requests already made stand
     * until they are answered, withdrawn or expire -- and loan_accept
     * re-checks every rule at the moment of the answer, so no acceptance
     * has ever depended on a listing.
     */
    if (body?.action === 'loanlist') {
      const { data, error } = await supabaseAdmin.rpc('set_loan_listed', {
        p_manager: who.managerId,
        p_player: String(body?.playerId ?? ''),
        p_on: Boolean(body?.listed),
      })
      if (error) {
        const m = error.message
        const text = m.includes('ON_LOAN')
          ? 'He is here on loan from another club, so he is not yours to offer.'
          : m.includes('NOT_A_SENIOR')
            ? 'He is an academy boy, not a senior player.'
            : m.includes('NOT_YOURS')
              ? 'He is not in your squad any more.'
              : m.includes('NO_PLAYER')
                ? 'That player does not exist.'
                : m.includes('NO_CLUB')
                  ? 'You have not claimed a club yet.'
                  : 'Could not change that just now.'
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
     * THE ARRANGEMENT IS JUDGED BEFORE ANYTHING IS WRITTEN (Ola, 9
     * November: "Validate that the arrangement covers exactly the current
     * Starting XI, with unique players and valid, unique slots").
     *
     * Here, rather than beside the write, so a malformed arrangement costs
     * the manager nothing at all: his side is not stored and then refused
     * over the drawing. It is judged against the eleven this request is
     * SAVING, because the two change together -- the stored eleven only
     * when the request is not changing it.
     *
     * An eleven of the wrong size has its own message a few lines below,
     * and that one is more use, so this stands aside for it.
     */
    if (places) {
      const asked = startingXI ? Array.from(new Set(startingXI)) : null
      if (!asked || asked.length === XI_SIZE) {
        const eleven = asked ?? await storedXi(club.id)
        const wrong = placesProblem(places, eleven)
        if (wrong) return NextResponse.json({ ok: false, error: wrong }, { status: 400 })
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
        .select('id, position, squad_role, plays, instruction')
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

      const change: {
        plays?: string | null
        push?: number
        instruction?: string | null
      } = {}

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
        /**
         * AND HE MAY LOSE WHAT HE WAS TOLD (chat 95).
         *
         * A striker told to run in behind, dragged into midfield, does not
         * go on running in behind from there. It is cleared in the SAME
         * write as the move, so there is never a moment where the two
         * disagree, and it does not come back on its own if he is moved
         * forward again -- his manager tells him again, or he does not.
         */
        const slotNow = (change.plays ?? man.position) as string
        const keptHere = keptAfterMove(man.instruction, slotNow)
        if (keptHere !== (man.instruction ?? null)) change.instruction = keptHere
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

      /**
       * WHAT HE IS TOLD TO DO (chat 95).
       *
       * body: { action: 'player', playerId, instruction: Instruction | null }
       *
       * Judged against the slot he will be playing after this call, not the
       * position on his card: a winger holding a centre-forward's slot may
       * be told to hold it up, and a centre-forward sent wide may not.
       * null is 'none', which is the default and always allowed.
       */
      if ('instruction' in (body ?? {})) {
        const raw = body.instruction
        const want = raw === null || raw === '' || raw === 'none' ? null : raw
        const slotNow = (('plays' in change ? change.plays : man.plays) ?? man.position) as string
        if (want !== null && !allows(slotNow, want)) {
          return NextResponse.json(
            {
              ok: false,
              error: isInstruction(want)
                ? `A ${slotNow} cannot be told to ${LABEL[want].toLowerCase()}.`
                : 'That is not an instruction.',
            },
            { status: 400 },
          )
        }
        change.instruction = want as string | null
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
        .select('id, position, overall_rating, squad_role, injured_for, ban_matches, ban_reason, name')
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
        .update({ plays: null, push: 0, instruction: null })
        .eq('club_id', club.id)
        .neq('squad_role', 'Starting XI')

      const { error: lineupErr } = await supabaseAdmin.rpc('set_lineup', {
        p_club_id: club.id,
        p_xi: unique,
        p_bench: bench,
      })

      if (lineupErr) {
        /**
         * The database asked again, in the transaction that does the writing,
         * and the match went live between our question and its answer (102).
         * Same sentence the manager would have got a moment earlier.
         */
        if (lineupErr.message.includes('MATCH_IN_PLAY')) {
          return NextResponse.json({ ok: false, error: IN_PLAY_MESSAGE }, { status: 409 })
        }
        throw new Error(
          lineupErr.message.startsWith('SUSPENDED: ')
            /* the reason and the matches remaining come straight from the
               database, so the manager is told who and for how long rather
               than that something was wrong (chat 94) */
            ? `Could not save your Starting XI: ${lineupErr.message.replace('SUSPENDED: ', '')}. Nothing was changed.`
            : `Could not save your Starting XI: ${lineupErr.message.replace('BAD_LINEUP: ', '')}. Nothing was changed.`,
        )
      }

      // A man who leaves the XI takes no slot and no instruction with him, so
      // one brought back later starts fresh in his own position (chat 41).
      await supabaseAdmin
        .from('players')
        .update({ plays: null, push: 0, instruction: null })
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

    /**
     * THE ARRANGEMENT GOES LAST, after the eleven, the positions and the
     * shape are all safely stored.
     *
     * Not because it is least important but because it is the only part
     * that can fail on its own now, and a failure here has to be reportable
     * as exactly what it is: everything saved except where the men stand.
     * set_lineup decides who is in the eleven, so a place could not be
     * stored before it anyway.
     */
    const arrangement = places ? await applyPlaces(club.id, places) : null

    /**
     * A PARTIAL SAVE IS REPORTED AS A PARTIAL SAVE (Ola, 9 November:
     * "avoid reporting complete success after a partial save").
     *
     * The arrangement itself is all-or-nothing -- set_pitch_slots is one
     * transaction -- but the side around it is already written by here, so
     * this says both halves. ok:false keeps the manager's pending changes
     * on the page, and re-sending them is harmless: every part of this save
     * writes the same thing twice as happily as once.
     */
    if (arrangement && !arrangement.stored && arrangement.available) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Your side was saved, but where your men stand was not: '
            + ended(arrangement.why)
            + ' Nothing was half-written. Press Save again to try the arrangement.',
          lineupSaved: Boolean(startingXI),
          benchSaved: Boolean(chosenBench),
          positionsSaved: Boolean(positions),
          placesSaved: false,
          arrangements: { available: true, why: arrangement.why },
        },
        { status: 400 },
      )
    }

    return NextResponse.json({
      ok: true,
      formation: savedFormation,
      tactic: savedTactic,
      lineupSaved: Boolean(startingXI),
      benchSaved: Boolean(chosenBench),
      positionsSaved: Boolean(positions),
      /** what was actually STORED, never merely what was asked for */
      placesSaved: arrangement?.stored === true,
      arrangements: arrangement && !arrangement.stored
        ? { available: false, why: arrangement.why }
        : { available: true, why: null },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not save.'
    return NextResponse.json({ ok: false, error: message }, { status: 400 })
  }
}
