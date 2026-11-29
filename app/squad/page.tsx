'use client'

/**
 * Tactix FM — Squad & Tactics  (/squad)
 *
 * The pitch first. Tap a man, tap a place, they trade; tap a substitute and
 * then a man on the pitch and they change over. Pick a shape and the side
 * is put into it, and told who moved. Nothing is written until Save, and
 * Save says exactly what it is about to change.
 *
 * THREE THINGS KEPT APART, which this page used to run together:
 *
 *   `want`      what each man PLAYS. The truth, and what gets saved.
 *   the slots   where he STANDS in the drawing. Geometry, nothing more:
 *               moving the drawing never moves the man.
 *   `baseWant`  the arrangement the manager has actually asked for.
 *               Choosing a formation is worked out from THIS, never from
 *               the last automatic answer, so cycling through shapes and
 *               back lands exactly where it started.
 *
 * OPENING CHANGES NOTHING (chat 49). The side is drawn from the stored
 * positions and not re-derived, so a man's tag reads what the database
 * actually holds -- a holding midfielder stays CDM in a shape whose middle
 * places are marked CM -- and opening the page and pressing Save cannot
 * move anybody. The arithmetic is in lib/squadShape.ts, tested on its own
 * in sim/squad-shape.ts, and the save path is tested through the real route
 * in sim/squad-route.ts.
 *
 * WHAT IT COSTS TO PLAY A MAN OUT OF POSITION comes from the engine's own
 * slotFit, never a copy of it. Wide against central and left against right
 * cost nothing, because the engine charges for a change of LINE and nothing
 * else; the pitch draws them because a manager thinks in them.
 *
 * Instructions, training focus and moving a man between the substitutes and
 * the reserves still save on their own, so they are held back while the side
 * has unsaved changes rather than quietly throwing them away.
 *
 * The one-time player pick lives at /squad/select, not here.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import { profileByName } from '../../lib/engine/attributes'
import { shapeFor } from '../../lib/lineup'
import { BLURB, LABEL, allowedFor, isInstruction, type Instruction } from '../../lib/instructions'
import {
  bandsFor, bestBench, bestEleven, diffLineup, fitOf, lineOf, lineupOf, placeOnPitch,
  playsValue, reshape, reshuffled, slotsFor, spotsOf, swapSpots, wantOf,
} from '../../lib/squadShape'
import type { Change, Lineup, Man, Move, Shape, Spots, Want } from '../../lib/squadShape'
import {
  cardChip, cardLines, cardSpoken, readCards, sanctionWords,
} from '../../lib/discipline'
import type { BanEntry } from '../../lib/discipline'
import { shortName, surnameOf } from '../../lib/playerName'

interface Player {
  id: string
  name: string
  age: number
  position: string
  squad_role: string | null
  overall_rating: number
  potential_rating: number
  profile: string | null
  freshness?: number
  injured_for?: number
  /** league matches he must still miss: he cannot be picked at all */
  ban_matches?: number | null
  /** straight-red, second-yellow or five-yellows */
  ban_reason?: string | null
  /**
   * BOOKINGS TOWARD HIS NEXT FIVE, not a season total: five are subtracted
   * the moment they earn a ban. The five that earned one are inside `bans`.
   * Read only through lib/discipline.ts, which keeps the two apart.
   */
  yellows_season?: number | null
  /** the sanctions he has still to serve, each {since, matches, why, fives} */
  bans?: BanEntry[] | null
  plays?: string | null
  /** where he stands on the pitch, as it was last saved */
  pitch_slot?: number | null
  push?: number
  /** what he has been told to do, when he is a forward (chat 95) */
  instruction?: string | null
  retiring?: boolean
  apps?: number
  training_focus?: boolean
  /** his manager says he cannot be bought at any price (108) */
  not_for_sale?: boolean
  /**
   * SOMEBODY ELSE OWNS HIM (110). Null for everyone in his own squad. He is
   * picked like anyone else -- club_id is what the eleven and the engine
   * read, and it says this club -- but he cannot be sold, swapped, marked
   * not for sale or lent on, and he goes home at the season's end.
   */
  owner_club_id?: string | null
  /** when he goes back: 22:00 WAT on the season's last Sunday */
  loan_until?: string | null
  /**
   * HE IS ON THE LOAN LIST (112): his manager has advertised him as
   * available for loan. A willingness to be asked and nothing more -- it
   * reserves nothing, promises nothing, and does not stop him being sold,
   * picked or bid for. Nor does it make him any MORE askable than the rest
   * of the squad: every player can be asked for already.
   */
  loan_listed?: boolean
}

/**
 * WHY AN ADVERT IS DORMANT (112), one sentence each.
 *
 * The keys are loan_listing_state's own words, and the database is what
 * decides which one applies -- this is only the English for it. 'listed' is
 * not here on purpose: it is the one state that needs no explaining, and a
 * missing key is handled where the map is read.
 *
 * EVERY ONE OF THESE IS TEMPORARY AND UNDOES ITSELF. Take him out of the
 * eleven, make him available again, send a borrowed man home, and the advert
 * is live once more with nothing to re-tap. That is why none of them clears
 * the listing.
 */
const LISTING_WHY: Record<string, string> = {
  not_for_sale: 'you have also marked him not for sale, and the game will not'
    + ' let a marked player move between clubs at all',
  in_xi: 'he is in your starting eleven — take him out and he appears',
  away: 'he is already out on loan',
  lend_full: 'you already have two players out on loan',
  squad_too_small: 'lending him would leave you fewer than 18 players of your own',
  keepers_needed: 'he is your second goalkeeper, and you must keep two',
  prospect: 'he is an academy boy, not a senior player',
  gone: 'he is no longer in your squad',
}

/**
 * EVERY PLACE A MAN CAN BE TOLD TO PLAY, in the order the grid draws them:
 * the back line, the middle, the front. The goalkeeper is not among them --
 * a keeper stays in goal and nobody else goes in it, which the server
 * enforces too.
 */
const PLAYS_AS: string[] = [
  'LWB', 'LB', 'CB', 'RB', 'RWB',
  'LM', 'CDM', 'CM', 'CAM', 'RM',
  'LW', 'ST', 'CF', 'RW',
]

/** The long name of a PLACE on the pitch: "to left wing". */
const FULL: Record<string, string> = {
  GK: 'Goalkeeper', CB: 'Centre-back', LB: 'Left-back', RB: 'Right-back',
  LWB: 'Left wing-back', RWB: 'Right wing-back',
  CDM: 'Holding midfielder', CM: 'Midfielder', CAM: 'Attacking midfielder',
  LM: 'Left midfield', RM: 'Right midfield',
  ST: 'Striker', CF: 'Centre-forward', LW: 'Left wing', RW: 'Right wing',
}

/**
 * The long name of the MAN: "he is a left winger". Four positions are named
 * after the place rather than the player, and "he is a right midfield" is
 * not English.
 */
const MAN: Record<string, string> = {
  LM: 'left midfielder', RM: 'right midfielder',
  LW: 'left winger', RW: 'right winger',
}

const role = (pos: string) => (FULL[pos] ?? pos).toLowerCase()
const who = (pos: string) => MAN[pos] ?? role(pos)
const a = (s: string) => (/^[aeiou]/i.test(s) ? `an ${s}` : `a ${s}`)
const sentence = (s: string) => s[0].toUpperCase() + s.slice(1)

/**
 * Only the surname goes on the pitch: five across 375px is tight.
 *
 * This used to be its own four lines here, taking the last word -- which was
 * right while every name was "C. Okafor" and became wrong the moment the pool
 * gained "Lars van Dijk". It is lib/playerName.ts's now, particles and all.
 */
const surname = surnameOf

function band(r: number): string {
  if (r >= 85) return 'b1'
  if (r >= 75) return 'b2'
  return 'b3'
}

function legsClass(freshness: number): string {
  if (freshness >= 80) return 'fresh'
  if (freshness >= 55) return 'ok'
  if (freshness >= 30) return 'tired'
  return 'spent'
}

const INSTRUCTIONS: [number, string][] = [[-1, 'Hold back'], [0, 'Normal'], [1, 'Push up']]

const DEFAULT_SHAPE: Shape = { def: 4, mid: 4, fwd: 2 }

export default function SquadPage() {
  const { loading: authLoading, signedIn } = useManager({
    requireAuth: true,
    requireSetup: true,
    requireSquad: true,
  })

  const [players, setPlayers] = useState<Player[]>([])
  const [clubName, setClubName] = useState('')
  const [squadPicked, setSquadPicked] = useState(true)
  const [trainingSlots, setTrainingSlots] = useState(1)
  /** live bids against each man, so marking him can name what it costs (108) */
  const [bids, setBids] = useState<Record<string, number>>({})
  /**
   * WHAT EACH ADVERT IS WORTH TODAY (112), keyed by player id and present
   * only for the men who are on the list. 'listed' means other managers can
   * see him; any other word is the reason they cannot, and it comes from
   * loan_listing_state in the database so this screen and the Loans screen
   * cannot tell two stories about the same man.
   */
  const [listings, setListings] = useState<Record<string, string>>({})
  /** the man whose "not for sale" is waiting on a second tap */
  const [marking, setMarking] = useState<string | null>(null)
  const [formations, setFormations] = useState<string[]>([])
  const [shapes, setShapes] = useState<Record<string, Shape>>({})
  const [tactics, setTactics] = useState<string[]>([])

  const [formation, setFormation] = useState('4-4-2')
  const [tactic, setTactic] = useState('balanced')
  const [xiIds, setXiIds] = useState<string[]>([])
  const [benchIds, setBenchIds] = useState<string[]>([])

  /** what each man plays now, and the arrangement the manager has asked for */
  const [want, setWant] = useState<Want>(new Map())
  const [baseWant, setBaseWant] = useState<Want>(new Map())

  /**
   * WHERE EACH MAN STANDS, which is a different thing from what he plays
   * and is why this exists at all.
   *
   * Swapping two centre-backs used to exchange what they play. Both play
   * CB, so it exchanged CB for CB, and the pitch -- drawn from what they
   * play -- came back identical: a button that did nothing (Ola, 9
   * November, with a recording). The places are now held separately and
   * swapped directly.
   *
   * null means "work it out", which is what a change of shape wants: slot
   * numbers belong to a shape and cannot be carried from one to another.
   */
  const [spot, setSpot] = useState<Spots | null>(null)

  /**
   * WHETHER AN ARRANGEMENT CAN BE KEPT AT ALL. The server says so on every
   * load: false when migration 087 has not been applied, and false when
   * the database could not be asked. Either way a manager is told BEFORE
   * he rearranges his side, rather than after he loses it.
   */
  const [canKeepPlaces, setCanKeepPlaces] = useState(true)

  /** the side as it was loaded, which is what "nothing to save" means */
  const [saved, setSaved] = useState<Lineup | null>(null)

  const [picked, setPicked] = useState<string | null>(null)
  /**
   * COMPARING TWO PLAYERS (chat 50). The old page did this with a bare tap,
   * which is now how a manager swaps two men, so it is a named button
   * instead: tap a man, press Compare, tap the man to weigh him against.
   * Nothing is saved by it, so it is the one action that still works while
   * the side has unsaved changes.
   */
  /**
   * The second man of a pair. Tapping two players never moves anybody: it
   * puts them side by side with a Swap button, and only Swap exchanges
   * them (Ola, chat 55 -- "do not automatically swap players just because
   * I tap two of them"). It is also the comparison, which is the same
   * thing looked at a different way.
   */
  const [pairWith, setPairWith] = useState<string | null>(null)
  const [moved, setMoved] = useState<Move[]>([])
  /** what the last automatic selection did, so it can be read before saving */
  const [autoNote, setAutoNote] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  // -------------------------------------------------------------- loading

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/squad', { headers: { Authorization: `Bearer ${token}` } })
      const body = await res.json()
      if (!body.ok) { setError(body.error ?? 'Could not load your squad.'); return }

      const all = (body.players ?? []) as Player[]
      const shape = String(body.club?.formation ?? '4-4-2')
      const how = String(body.club?.tactic ?? 'balanced')
      const xi = all.filter((p) => p.squad_role === 'Starting XI')

      /**
       * STRAIGHT FROM THE DATABASE, not worked out again. Everything below
       * is a copy of what is stored, so the page opens on the side that was
       * saved and the diff against it starts empty. Re-deriving it here is
       * how a saved arrangement used to be tidied away before the manager
       * had even touched anything.
       */
      const stored: Want = new Map(xi.map((p) => [p.id, p.plays ?? p.position]))

      /**
       * AND THE PLACES THEY STOOD IN, the same way.
       *
       * The drawing is worked out only when there is nothing stored, or
       * when what is stored is not a complete answer for these eleven men
       * -- placeOnPitch decides that, not this. Either way `spot` ends up
       * holding the arrangement actually drawn, so the diff below starts
       * empty and opening the page still changes nothing.
       *
       * A club whose rows predate this -- or a database that has not had
       * the column added yet -- simply has nothing stored, and gets the
       * arrangement the page has always worked out.
       */
      const onPitch: Spots = new Map(
        xi.filter((p) => typeof p.pitch_slot === 'number')
          .map((p) => [p.id, p.pitch_slot as number]),
      )
      const board = slotsFor(
        shape,
        ((body.shapes ?? {}) as Record<string, Shape>)[shape] ?? DEFAULT_SHAPE,
      )
      const drawn = spotsOf(placeOnPitch(xi as Man[], stored, board, onPitch))

      setPlayers(all)
      setClubName(String(body.club?.name ?? ''))
      setSquadPicked(Boolean(body.club?.squadPicked))
      setTrainingSlots(Number(body.club?.trainingSlots ?? 1))
      setBids((body.bids ?? {}) as Record<string, number>)
      setListings((body.listings ?? {}) as Record<string, string>)
      setFormations((body.formations ?? []) as string[])
      setShapes((body.shapes ?? {}) as Record<string, Shape>)
      setTactics((body.tactics ?? []) as string[])
      setFormation(shape)
      setTactic(how)
      setXiIds(xi.map((p) => p.id))
      setBenchIds(all.filter((p) => p.squad_role === 'Bench').map((p) => p.id))
      setWant(stored)
      setBaseWant(new Map(stored))
      setSpot(drawn)
      setCanKeepPlaces((body.arrangements?.available ?? true) === true)
      setSaved(lineupOf(xi as Man[], stored, shape, how,
        all.filter((p) => p.squad_role === 'Bench').map((p) => p.id), drawn))
      setMoved([])
      setAutoNote(null)
      setPicked(null)
      setPairWith(null)
      setError(null)
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { if (!authLoading && signedIn) void load() }, [authLoading, signedIn, load])

  // -------------------------------------------------------------- derived

  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])
  const xi = useMemo(
    () => xiIds.map((id) => byId.get(id)).filter(Boolean) as Player[],
    [xiIds, byId],
  )
  const outside = useMemo(() => {
    const inXi = new Set(xiIds)
    return players.filter((p) => !inXi.has(p.id))
  }, [players, xiIds])
  const subs = useMemo(() => {
    const onBench = new Set(benchIds)
    return outside.filter((p) => onBench.has(p.id))
  }, [outside, benchIds])
  const reserves = useMemo(() => {
    const onBench = new Set(benchIds)
    return outside.filter((p) => !onBench.has(p.id))
  }, [outside, benchIds])

  const slots = useMemo(
    () => slotsFor(formation, shapes[formation] ?? DEFAULT_SHAPE),
    [formation, shapes],
  )
  /**
   * A shape with five rows needs a taller pitch than one with four, or the
   * rows come closer together than a man is tall. 4-2-3-1 is the only one
   * with five today; asking the shape rather than naming it means a new one
   * gets the room automatically.
   */
  const rows = useMemo(
    () => bandsFor(formation, shapes[formation] ?? DEFAULT_SHAPE).length,
    [formation, shapes],
  )
  const placed = useMemo(
    () => placeOnPitch(xi as Man[], want, slots, spot),
    [xi, want, slots, spot],
  )
  /** the arrangement actually drawn, which is what a swap starts from */
  const here = useMemo(() => spotsOf(placed), [placed])

  /** the shape the eleven actually makes, from the engine's own function */
  const actual = useMemo(
    () => shapeFor(
      xi.map((p) => ({ position: p.position, plays: playsValue(p.position, wantOf(p as Man, want)) })),
      formation,
    ),
    [xi, want, formation],
  )

  const offLine = placed.filter((p) => fitOf(p.player.position, p.plays) < 1).length
  const inLine = placed.filter((p) => reshuffled(p.player.position, p.plays)).length

  const changes: Change[] = useMemo(() => {
    if (!saved) return []
    return diffLineup(saved, lineupOf(xi as Man[], want, formation, tactic, benchIds, here))
  }, [saved, xi, want, formation, tactic, benchIds, here])

  const dirty = changes.length > 0

  /**
   * THE SERVER WILL REFUSE A BENCH WITH NO FIT KEEPER while the squad has
   * one to spare (chat 42, after Opefc was left with no keeper at all when
   * his starter was hurt two minutes before kickoff). The page used to
   * find this out only when Save came back red, so it says it up front --
   * and the substitutes buttons in a player's details are how to fix it.
   */
  const keeperOnBench = useMemo(() => {
    const onBench = new Set(benchIds)
    const outsideXi = players.filter((p) => !xiIds.includes(p.id))
    const fitKeeper = (p: Player) => p.position === 'GK' && (p.injured_for ?? 0) === 0
    if (outsideXi.some((p) => onBench.has(p.id) && fitKeeper(p))) return true
    return !outsideXi.some(fitKeeper)
  }, [players, xiIds, benchIds])

  const nameOf = (id: string) => byId.get(id)?.name ?? 'a player'
  function describe(c: Change): string {
    if (c.kind === 'formation') return `Formation to ${c.to}`
    if (c.kind === 'tactic') return `Tactic to ${sentence(c.to)}`
    if (c.kind === 'sub') return `${nameOf(c.onId)} on for ${nameOf(c.offId)}`
    if (c.kind === 'bench') return `${nameOf(c.onId)} to the bench, ${nameOf(c.offId)} to the reserves`
    if (c.kind === 'stand') {
      return c.ids.length === 2
        ? `${nameOf(c.ids[0])} and ${nameOf(c.ids[1])} change places`
        : `${c.ids.length} players change places on the pitch`
    }
    const man = byId.get(c.id)
    return `${nameOf(c.id)} to ${role(c.to ?? man?.position ?? '')}`
  }

  // --------------------------------------------------------------- editing

  /** Picking a shape works the side out from the baseline, and says who moved. */
  function chooseShape(next: string) {
    if (next === formation || busy) return
    const out = reshape(xi as Man[], baseWant, slotsFor(next, shapes[next] ?? DEFAULT_SHAPE))
    setWant(out.want)
    // a place number belongs to a shape: 4-4-2's fifth place is a
    // midfielder's and 3-5-2's is not, so the arrangement is dropped and
    // the new one worked out, exactly as it was before places were held
    setSpot(null)
    setFormation(next)
    setMoved(out.moved)
    setAutoNote(null)
    clearPick()
    setFlash(null)
  }

  /**
   * PICK MY STRONGEST ELEVEN. A different job from choosing a shape, and a
   * separate button for that reason: a formation rearranges the men who
   * are already in the side, this one decides who is in it (Ola, chat 51).
   *
   * It proposes, it does not save. Everything it changes shows up in the
   * list of changes and Undo all puts it back, so a manager can look at
   * what it picked before committing to it.
   */
  function autoPick() {
    if (busy) return
    const shape = shapes[formation] ?? DEFAULT_SHAPE
    const ids = bestEleven(players as Man[], shape)
    if (ids.length !== 11) {
      setError('You do not have eleven fit players.')
      return
    }

    const chosenXi = ids.map((id) => byId.get(id)).filter(Boolean) as Player[]
    const rest = players.filter((p) => !ids.includes(p.id))
    const own: Want = new Map(chosenXi.map((p) => [p.id, p.position]))
    const out = reshape(chosenXi as Man[], own, slotsFor(formation, shape))

    const before = new Set(xiIds)
    const changed = ids.filter((id) => !before.has(id)).length

    setXiIds(ids)
    setBenchIds(bestBench(rest as Man[]))
    setWant(out.want)
    setBaseWant(new Map(out.want))
    // a different eleven: the old places belonged to men who may not be in
    // it any more, so the arrangement is worked out for the side it picked
    setSpot(null)
    setMoved([])
    setAutoNote(
      changed === 0
        ? `Your strongest ${formation} is the side you already had.`
        : `Picked your strongest ${formation}: ${changed} ${changed === 1 ? 'player' : 'players'} came in. Look it over, then Save — or Undo all.`,
    )
    clearPick()
    setFlash(null)
  }

  /** Put the selection down, and whatever was being compared with it. */
  function clearPick() {
    setPicked(null)
    setPairWith(null)
  }

  /**
   * Tap a man, tap a place: they trade, and nobody else is disturbed. A man
   * from outside the eleven comes on in the place of the man he is tapped
   * against, which is what makes his fit and his line the departing man's.
   *
   * Both halves of a deliberate change go into the baseline, so the choice
   * survives a later change of shape. An automatic rearrangement never does.
   */
  function tap(id: string) {
    if (busy) return
    setFlash(null)
    setError(null)
    if (picked === null) { setPicked(id); return }
    if (picked === id) { clearPick(); return }
    if (pairWith === id) { setPairWith(null); return }
    setPairWith(id)
  }

  /**
   * What Swap would do with the two men, and why it cannot when it cannot.
   * Worked out in one place so the button, its wording and the reason it is
   * missing can never disagree.
   *
   * All four exchanges a manager can mean (Ola, chat 57):
   *   two in the eleven        they trade positions
   *   one in, one out          the outsider comes on in the other's place
   *   substitute and reserve   they trade squad roles, and nothing else
   *   -- and nothing where there is nothing to exchange.
   *
   * The goalkeeper rule guards the ELEVEN: a side must field exactly one
   * keeper, so a keeper may only be exchanged for a keeper when one of them
   * is entering or leaving the side. Moving a man between the bench and the
   * reserves decides nobody's position, so it does not apply there -- which
   * is how a reserve keeper takes a substitute's place.
   */
  function swapPlan(one: Player, two: Player):
    | { kind: 'places' | 'in' | 'bench'; label: string; detail: string }
    | { why: string } {
    const aIn = xiIds.includes(one.id)
    const bIn = xiIds.includes(two.id)

    if (aIn && bIn) {
      /**
       * NOT THE KEEPER FOR AN OUTFIELDER (found 9 November, checking the
       * swap on a phone).
       *
       * The rule below already guarded a man coming INTO the side, but two
       * men already in it were waved straight through -- so the page
       * offered "R. Diallo to right-back, A. Asante to goalkeeper", let it
       * be swapped, and the manager found out when Save came back red with
       * "Only a goalkeeper can play in goal" from positionWrites. This is
       * the page saying up front what the server was always going to say.
       */
      if ((one.position === 'GK') !== (two.position === 'GK')) {
        return { why: 'A goalkeeper can only be swapped for a goalkeeper in your eleven.' }
      }

      /**
       * Two men who play the SAME position swap their places on the pitch
       * and nothing else, so saying "to centre-back · to centre-back" was
       * the useless half of the bug written out in words: it described a
       * change that was not one, under a button that did not work.
       */
      const at = wantOf(one as Man, want)
      const to = wantOf(two as Man, want)
      return {
        kind: 'places',
        label: 'Swap Players',
        detail: at === to
          ? `They change places. Both still play ${role(at)}.`
          : `${one.name} to ${role(to)} · ${two.name} to ${role(at)}`,
      }
    }

    if (!aIn && !bIn) {
      const aBench = benchIds.includes(one.id)
      const bBench = benchIds.includes(two.id)
      if (aBench === bBench) {
        return {
          why: aBench
            ? 'Both are already substitutes. Pick one of them and a reserve.'
            : 'Both are already reserves. Pick one of them and a substitute, or a man on the pitch.',
        }
      }
      const up = aBench ? two : one      // coming onto the bench
      const down = aBench ? one : two    // going to the reserves
      return {
        kind: 'bench',
        label: 'Swap Players',
        detail: `${up.name} to the bench · ${down.name} to the reserves`,
      }
    }

    const off = aIn ? one : two
    const on = aIn ? two : one
    if ((off.position === 'GK') !== (on.position === 'GK')) {
      return { why: 'A goalkeeper can only be swapped for a goalkeeper in your eleven.' }
    }
    if ((on.injured_for ?? 0) > 0) {
      return { why: `${on.name} is injured and cannot play yet.` }
    }
    return {
      kind: 'in',
      label: 'Swap Players',
      detail: `${on.name} into the side · ${off.name} to the ${benchIds.includes(on.id) ? 'bench' : 'reserves'}`,
    }
  }

  /**
   * Exchange the two. Men already in the eleven trade positions; otherwise
   * the one outside comes in and takes the other's place, and the other
   * takes his -- substitute for substitute, reserve for reserve, keeper
   * for keeper. A starting keeper and a RESERVE keeper change over
   * directly: there is no step through the bench (Ola, chat 55).
   *
   * Both halves of a deliberate change go into the baseline, so the choice
   * survives a later change of shape.
   */
  function doSwap() {
    if (busy || !picked || !pairWith) return
    const one = byId.get(picked)
    const two = byId.get(pairWith)
    if (!one || !two) { clearPick(); return }
    const plan = swapPlan(one, two)
    if ('why' in plan) { setError(plan.why); return }

    const next: Want = new Map(want)
    const base: Want = new Map(baseWant)

    if (plan.kind === 'bench') {
      // squad roles only: the one on the bench goes to the reserves and the
      // one in the reserves takes his place, so the bench stays seven and
      // nobody else is touched
      const aBench = benchIds.includes(one.id)
      const up = aBench ? two : one
      const down = aBench ? one : two
      setBenchIds(benchIds.map((x) => (x === down.id ? up.id : x)))
      setError(null)
      setMoved([])
      clearPick()
      return
    }

    if (plan.kind === 'places') {
      const was = wantOf(one as Man, want)
      const now = wantOf(two as Man, want)
      next.set(one.id, now); next.set(two.id, was)
      base.set(one.id, now); base.set(two.id, was)
      setWant(next); setBaseWant(base)
      /**
       * AND THEIR PLACES, which is the half that was missing. Exchanging
       * what they play is not enough -- two centre-backs both play CB, so
       * for them it is the only half, and without this the pitch came
       * back exactly as it was.
       *
       * It starts from the arrangement actually drawn, so the nine men
       * who were not selected keep the places they already had: only the
       * two chosen men move.
       */
      setSpot(swapSpots(here, one.id, two.id))
    } else {
      const aIn = xiIds.includes(one.id)
      const off = aIn ? one : two
      const on = aIn ? two : one
      const place = wantOf(off as Man, want)
      next.delete(off.id); next.set(on.id, place)
      base.delete(off.id); base.set(on.id, place)
      setWant(next); setBaseWant(base)
      setXiIds(xiIds.map((x) => (x === off.id ? on.id : x)))
      // the man going out takes the place the man coming on has left:
      // the bench if he was a substitute, the reserves if he was one
      setBenchIds(benchIds.map((x) => (x === on.id ? off.id : x)))
      // and the man coming on stands exactly where the man he replaced
      // was standing, so a substitution rearranges nobody
      const roomFor: Spots = new Map(here)
      const vacated = roomFor.get(off.id)
      roomFor.delete(off.id)
      if (vacated !== undefined) roomFor.set(on.id, vacated)
      setSpot(roomFor)
    }

    setError(null)
    setMoved([])
    clearPick()
  }

  /**
   * SEND ONE MAN SOMEWHERE ELSE — the "Plays as" grid (Ola, 9 November:
   * "Managers must be able to choose an individual player's playing
   * position directly, without having to swap him with someone else").
   *
   * It changes what HE plays and nothing else. Every other man keeps both
   * the position he plays and the place he stands in, because the
   * arrangement is held rather than worked out again -- which is how the
   * page used to quietly rearrange a side around one change.
   *
   * He keeps his own place too. Telling a centre-back to play up front
   * makes the side a 3-4-3 and the page already says so; it does not
   * invent a forward's place for him that the shape has not got.
   *
   * Nothing is written here. It joins the list of changes and goes with
   * Save, and Undo all puts it back, like every other change on the pitch.
   */
  function playAs(p: Player, pos: string) {
    if (busy) return
    if (!xiIds.includes(p.id)) return
    if (p.position === 'GK' || pos === 'GK') return
    if (wantOf(p as Man, want) === pos) return
    const next: Want = new Map(want)
    const base: Want = new Map(baseWant)
    next.set(p.id, pos)
    base.set(p.id, pos)
    setSpot(here)
    setWant(next)
    setBaseWant(base)
    setMoved([])
    setError(null)
    setFlash(null)
  }

  // ---------------------------------------------------------------- saving

  /**
   * `done` may be a function, because what a save should SAY is not always
   * knowable before it happens: a side can save while the arrangement on
   * the pitch does not, and "Saved." would then be a lie (Ola, 9 November:
   * "Never report an unsaved swap as saved").
   */
  async function post(
    payload: Record<string, unknown>,
    done: string | ((body: Record<string, unknown>) => string),
  ): Promise<boolean> {
    setBusy(true)
    setError(null)
    setFlash(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) { setError('Your session has expired. Sign in again.'); return false }

      const res = await fetch('/api/squad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      })
      const body = await res.json()
      if (!body.ok) { setError(body.error ?? 'Could not save.'); return false }

      // read it back rather than trusting what we sent
      await load()
      setFlash(typeof done === 'function' ? done(body as Record<string, unknown>) : done)
      return true
    } catch {
      setError('Could not reach the server. Check your connection.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!dirty || busy) return
    await post(
      {
        formation,
        tactic,
        startingXI: placed.map((p) => p.player.id),
        bench: benchIds,
        positions: placed.map((p) => ({
          playerId: p.player.id,
          plays: playsValue(p.player.position, p.plays),
        })),
        /**
         * And where each of them stands. Two centre-backs trading sides
         * changes nothing in `positions` -- both still play CB -- so
         * without this the swap would not survive the page being closed.
         */
        places: placed.map((p) => ({ playerId: p.player.id, slot: p.index })),
      },
      /**
       * WHAT THE SAVE SAYS IS DECIDED BY WHAT CAME BACK, not by what was
       * sent. A database without migration 087 stores the side and not the
       * arrangement, and the manager has to be told that the men he just
       * moved will be back where they were tomorrow -- not "Saved."
       */
      (body) => {
        const moved = changes.some((c) => c.kind === 'stand')
        const kept = body.placesSaved === true
        const plain = changes.length === 1 ? 'Saved.' : `Saved ${changes.length} changes.`
        if (kept || !moved) return plain
        return `Saved your side — but where your men stand could not be kept,`
          + ` so they will be back as they were next time you open this page.`
      },
    )
  }

  /** Tell a man to push up, hold back, or play as normal (chat 41). */
  const instruct = (p: Player, push: number) =>
    post(
      { action: 'player', playerId: p.id, push },
      `${p.name} ${push > 0 ? 'pushes up' : push < 0 ? 'holds back' : 'plays as normal'}.`,
    )

  /**
   * Tell a forward what to do with the ball in front of him (chat 95).
   *
   * It goes with the two above: saved the moment it is tapped, and held
   * back while the pitch has unsaved changes, because it is a change to
   * the man and not to the arrangement.
   */
  const order = (pl: Player, want: Instruction | null) =>
    post(
      { action: 'player', playerId: pl.id, instruction: want },
      want === null
        ? `${pl.name} has no special instruction.`
        : `${pl.name}: ${LABEL[want].toLowerCase()}.`,
    )

  /**
   * NOT FOR SALE (108), and off it again.
   *
   * Marking a man ENDS the live bids for him, so when there are any the
   * first tap asks and the second does it -- the same two-tap shape the
   * market uses for a purchase, for the same reason: the consequence is
   * named before it happens, not reported afterwards. With no bids in the
   * way it saves on the first tap, like training focus.
   */
  async function forSale(pl: Player, on: boolean) {
    const waiting = bids[pl.id] ?? 0
    if (on && waiting > 0 && marking !== pl.id) {
      setMarking(pl.id)
      return
    }
    setMarking(null)
    await post(
      { action: 'forsale', playerId: pl.id, forSale: on },
      (body) => {
        const ended = Number(
          ((body.result ?? {}) as Record<string, unknown>).offersEnded ?? 0,
        )
        return on
          ? `${pl.name} is not for sale.${ended > 0 ? ` ${ended} bid${ended === 1 ? '' : 's'} turned down.` : ''}`
          : `${pl.name} can be bid for again.`
      },
    )
  }

  /**
   * THE LOAN LIST (112), and off it again.
   *
   * One tap, saved at once, like training focus and unlike "not for sale" --
   * because this one costs nothing and turns nothing down. It ends no bid, it
   * cancels no loan request, and it moves no player: it says the manager is
   * willing to be asked, and other managers can then find him.
   *
   * THE REPLY SAYS WHETHER ANYONE CAN ACTUALLY SEE HIM. set_loan_listed
   * returns loan_listing_state, so a listing that is dormant today -- he is
   * in the eleven, or marked not for sale, or the club's two loan places are
   * full -- says so at the moment it is placed. Otherwise the advert would
   * look placed and appear nowhere, with nothing on screen to explain it.
   */
  async function loanList(pl: Player, on: boolean) {
    await post(
      { action: 'loanlist', playerId: pl.id, listed: on },
      (body) => {
        const state = String(
          ((body.result ?? {}) as Record<string, unknown>).state ?? '',
        )
        if (!on) {
          return `${pl.name} is off the loan list. Any request already in still stands.`
        }
        return state === 'listed'
          ? `${pl.name} is on the loan list. Other managers can find him now.`
          : `${pl.name} is on the loan list, but nobody can see him yet: ${LISTING_WHY[state] ?? 'he cannot be lent at the moment'}.`
      },
    )
  }

  /** Put a man on training focus, or take him off it (chat 41). */
  const focus = (p: Player, on: boolean) =>
    post(
      { action: 'focus', playerId: p.id, on },
      on ? `${p.name} is on training focus.` : `${p.name} is off training focus.`,
    )

  /** Move a man between the substitutes and the reserves (chat 41). */
  async function moveBench(p: Player, to: 'bench' | 'reserve') {
    if (to === 'bench' && benchIds.length >= 7) {
      setError('You already have 7 substitutes. Send one to the reserves first.')
      return
    }
    const next = to === 'bench' ? [...benchIds, p.id] : benchIds.filter((id) => id !== p.id)
    await post(
      { startingXI: xiIds, bench: next },
      to === 'bench' ? `${p.name} is a substitute.` : `${p.name} moves to the reserves.`,
    )
  }

  // ---------------------------------------------------------------- render

  if (authLoading || loading) {
    return (
      <main className="sq"><style>{css}</style>
        <div className="sq-wrap"><div className="sq-skel" /><div className="sq-skel tall" /></div>
      </main>
    )
  }

  const chosen = picked ? byId.get(picked) ?? null : null
  const chosenIn = chosen ? xiIds.includes(chosen.id) : false
  const chosenAt = chosen && chosenIn ? wantOf(chosen as Man, want) : null
  const chosenFit = chosen && chosenAt ? fitOf(chosen.position, chosenAt) : 1
  const legs = (p: Player) => (typeof p.freshness === 'number' ? p.freshness : 100)
  const hurt = (p: Player) => (p.injured_for ?? 0) > 0
  /**
   * SUSPENDED, FOR HOW LONG, AND WHY (chat 94).
   *
   * Beside hurt() rather than folded into it. The two read alike on a screen
   * -- he is not available -- but they are not the same thing and a manager
   * acts on them differently: an injury is bad luck and heals, a ban is his
   * own player's doing and is counted down in matches.
   */
  const banned = (p: Player) => (p.ban_matches ?? 0) > 0
  const banWords = (p: Player) => {
    const n = p.ban_matches ?? 0
    const why = p.ban_reason ? ` (${p.ban_reason.replace(/-/g, ' ')})` : ''
    /* LEAGUE MATCHES ONLY, and said so here (chat 95, approved by Ola). He
       may play a friendly, and he may be picked: the game takes him out of
       the side on league day and says who came in. Telling him the length
       of the ban without telling him what it applies to is what would make
       that correction look like a bug. */
    return `Suspended — ${n} more league ${n === 1 ? 'match' : 'matches'}${why}`
  }

  /**
   * AND WHAT HE HAS BEEN SHOWN (109).
   *
   * Beside banned()/banWords() for the same reason those two sit beside
   * hurt(): a suspension and a booking read alike and are not the same
   * thing. A manager acts on a booking BEFORE it costs him anything -- it
   * is why he rests a man on four -- and acts on a suspension because it
   * already has.
   *
   * THE ROW GETS A FRAGMENT AND THE PANEL GETS LINES. Both come from
   * lib/discipline.ts, so the short form and the long form cannot disagree,
   * and neither of them ever adds the pending five to the newer bookings.
   */
  const cardsOf = (p: Player) => readCards(p)
  /**
   * The square is a picture, so it is hidden from a screen reader and the
   * same fact is given in words beside it. Two spans, one of them 1px.
   */
  const cardSpan = (p: Player, className?: string) => {
    const c = cardsOf(p)
    const chip = cardChip(c)
    const said = cardSpoken(c)
    if (!chip || !said) return null
    return (
      <>
        <span className={className} aria-hidden>{chip}</span>
        <span className="sq-sr">{said}</span>
      </>
    )
  }

  /** the man in the detail panel, worked out once rather than per line */
  const chosenCards = readCards(chosen)
  const chosenCardLines = cardLines(chosenCards)

  const onFocus = players.filter((p) => p.training_focus).length
  const against = pairWith ? byId.get(pairWith) ?? null : null
  const plan = chosen && against ? swapPlan(chosen, against) : null
  const roleOf = (p: Player) =>
    xiIds.includes(p.id) ? 'Starting XI' : benchIds.includes(p.id) ? 'Substitute' : 'Reserve'

  /**
   * One man's card, beside another's. The same rows in the same order on
   * both sides so the eye can run across, and what a profile MEANS printed
   * only when the two differ -- two Target Men said "wins every header"
   * twice and took a third of the panel (chat 42).
   */
  function card(p: Player, other: Player | null) {
    const better = other ? p.overall_rating > other.overall_rating : false
    const sameKind = Boolean(other && p.profile && other.profile === p.profile)
    const at = xiIds.includes(p.id) ? wantOf(p as Man, want) : null
    return (
      <div className="sq-card">
        <b>{p.name}</b>
        <span className={better ? 'big better' : 'big'}>{p.overall_rating}</span>
        <small>
          {p.position}{at && at !== p.position ? ` · playing ${at}` : ''}<br />
          {p.age} yrs<br />
          Potential {p.potential_rating}<br />
          {p.apps ?? 0} {(p.apps ?? 0) === 1 ? 'app' : 'apps'}<br />
          {p.retiring ? <>Retiring after this season<br /></> : null}
          {roleOf(p)}<br />
          {banned(p)
            ? banWords(p)
            : hurt(p)
            ? `Injured — out for ${p.injured_for} ${p.injured_for === 1 ? 'match' : 'matches'}`
            : `Legs ${legs(p)} / 100`}
          {/* His cards, on their own line: the two sides of this panel are
              read across, so a fragment hung off the end of a line that is
              sometimes a ban and sometimes legs would not line up. */}
          {cardSpan(p) ? <><br />{cardSpan(p)}</> : null}
        </small>
        <span className={`sq-legs ${legsClass(legs(p))}`}>
          <i style={{ width: `${legs(p)}%` }} />
        </span>
        {p.profile ? (
          <p className="sq-kind">
            <b>{p.profile}</b>
            {!sameKind && profileByName(p.profile) ? <span>{profileByName(p.profile)!.blurb}</span> : null}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <main className="sq">
      <style>{css}</style>
      <div className="sq-wrap">

        <header className="sq-head">
          <div>
            <h1>Squad &amp; Tactics</h1>
            <p>
              {clubName} · {players.length} players · your eleven makes{' '}
              <b className="sq-shape">{actual}</b>
            </p>
          </div>
          {/*
            TRAINING HAS ITS OWN PAGE NOW (Ola, 28 October). The focus
            button below still works and is deliberately left alone, but it
            is three taps in and shares its tap with the swap gesture, so
            the way to it is signposted from the top instead of found.
          */}
          <a href="/training" className="sq-togo">Training</a>
        </header>

        {/* see the dashboard: the only reason a squad has not landed is a
            match in play, and the men below are the ones playing it */}
        {!squadPicked ? (
          <p className="sq-note">
            Your club is in the middle of a match. Your squad will be ready as
            soon as it finishes.
          </p>
        ) : null}

        <section className="sq-chips">
          <span className="sq-lbl">FORMATION</span>
          <div className="sq-chiprow">
            {formations.map((f) => (
              <button
                key={f}
                type="button"
                className={`sq-chip${f === formation ? ' on' : ''}`}
                onClick={() => chooseShape(f)}
              >
                {f}
              </button>
            ))}
          </div>
        </section>

        <section className="sq-chips">
          <span className="sq-lbl">TACTIC</span>
          <div className="sq-chiprow">
            {tactics.map((t) => (
              <button
                key={t}
                type="button"
                className={`sq-chip small${t === tactic ? ' on' : ''}`}
                onClick={() => { setTactic(t); setPicked(null); setFlash(null) }}
              >
                {sentence(t)}
              </button>
            ))}
          </div>
        </section>

        <section className="sq-chips">
          <span className="sq-lbl">SELECTION</span>
          <div className="sq-chiprow">
            <button type="button" className="sq-chip small" disabled={busy} onClick={autoPick}>
              Auto-pick best XI
            </button>
          </div>
        </section>

        {!keeperOnBench ? (
          <p className="sq-warn">
            No fit goalkeeper among your substitutes. If your keeper is hurt before
            kickoff you will have nobody to bring on. Tap a reserve keeper and the
            substitute he should replace, then <b>Swap Players</b>.
            {' '}<b>Auto-pick best XI</b> does it for you.
          </p>
        ) : null}

        {!canKeepPlaces ? (
          <p className="sq-warn">
            You can move your men about, but <b>where they stand cannot be saved
            just now</b> — a swap of two players in the same position will be back
            as it was next time you open this page. Everything else saves normally.
          </p>
        ) : null}

        {autoNote ? <p className="sq-moved">{autoNote}</p> : null}

        {actual !== formation ? (
          <p className="sq-warn">
            You picked <b className="sq-shape">{formation}</b>, your eleven makes{' '}
            <b className="sq-shape">{actual}</b>. <b className="sq-shape">{actual}</b> is what gets played.
          </p>
        ) : null}

        {moved.length ? (
          <p className="sq-moved">
            Changing to <b className="sq-shape">{formation}</b> moved {moved.length}{' '}
            {moved.length === 1 ? 'player' : 'players'}:{' '}
            {moved.map((m) => `${m.name} to ${role(m.to)}`).join(', ')}.
          </p>
        ) : null}

        {error ? <p className="sq-err" role="alert">{error}</p> : null}
        {flash && !error ? <p className="sq-flash">{flash}</p> : null}

        {/*
          WHY A SUSPENDED MAN IS STILL IN THE SIDE (Ola, 18 November).

          A league ban does not take him out of the saved eleven: 095 moved
          every refusal to the fixture, because only the fixture knows
          whether it is a league match -- he may still play a friendly. So
          between the dismissal and the next league kick-off his name stays
          where the manager put it, and cover_suspensions takes him out at
          kick-off and sends a substitute on.

          That interval was silent, which is what made it look like a side
          nobody was going to fix. It says so now, before it happens, and
          the existing notice still says what happened afterwards.
        */}
        {placed.some((p) => banned(p.player as Player)) ? (
          <p className="sq-warn">
            {placed.filter((p) => banned(p.player as Player))
              .map((p) => (p.player as Player).name).join(', ')}
            {placed.filter((p) => banned(p.player as Player)).length === 1
              ? ' is suspended and cannot play in a league match.'
              : ' are suspended and cannot play in a league match.'}
            {' '}Your side is left exactly as you picked it — he may still play a
            friendly — and at league kick-off the game takes him out and sends on
            the best fit substitute. You can pick the replacement yourself first if
            you would rather choose.
          </p>
        ) : null}

        <div className="sq-body">
          <div
            className="sq-pitch"
            style={{
              ['--pitch' as string]: rows >= 5 ? '480px' : '392px',
              ['--pitchwide' as string]: rows >= 5 ? '700px' : '620px',
            }}
          >
            <div className="stripes" aria-hidden />
            <div className="circle" aria-hidden />
            <div className="halfway" aria-hidden />
            <div className="boxb" aria-hidden />
            <div className="boxt" aria-hidden />
            <div className="lamp" aria-hidden />

            {placed.map((p) => {
              const man = p.player as Player
              const fit = fitOf(man.position, p.plays)
              const off = fit < 1
              /**
               * The badge is what he is WORTH where he is standing, which is
               * the number the match actually uses -- an 80 centre-back at
               * striker is a 60. His own rating is struck through beside it
               * so the cost is plain without tapping him (Ola, chat 63). The
               * colour follows the effective figure too, so a man played out
               * of position visibly dims.
               */
              const worth = Math.round(man.overall_rating * fit)
              const on = picked === man.id
              const lean = man.push ?? 0
              return (
                <button
                  key={man.id}
                  type="button"
                  className={`sq-man${on ? ' on' : ''}`}
                  style={{ left: `${p.slot.x}%`, top: `${p.slot.y}%` }}
                  onClick={() => tap(man.id)}
                  aria-pressed={on}
                  aria-label={`${man.name}, ${a(who(man.position))}, playing ${role(p.plays)}, ${off ? `worth ${worth} here of his own ${man.overall_rating}` : `rated ${man.overall_rating}`}, ${banned(man) ? banWords(man) + ', ' : ''}${cardSpoken(cardsOf(man)) ? cardSpoken(cardsOf(man)) + ', ' : ''}${hurt(man) ? `injured for ${man.injured_for} matches` : `legs ${legs(man)} of 100`}`}
                >
                  <span className="sq-wrapdisc">
                    <span className={`sq-disc ${band(worth)}${on ? ' sel' : ''}`}>
                      {worth}
                    </span>
                    {off ? <span className="sq-was" aria-hidden>{man.overall_rating}</span> : null}
                    {hurt(man) ? <span className="sq-hurt" aria-hidden>+</span> : null}
                    {/*
                      SUSPENDED, AND THE PITCH SAYS SO (Ola, 18 November).
                      G. Afolabi was sent off on the 18th and his saved side
                      still showed him standing at left back with nothing
                      beside his name -- an eleven that cannot take the field
                      as drawn. The badge is the same shape as the injury
                      mark, in the card's own colour.
                    */}
                    {banned(man) ? <span className="sq-ban" aria-hidden>|</span> : null}
                  </span>
                  {/* Name, position and legs hang BELOW the badge and take no
                      taps of their own. The shirt used to be as tall as all
                      four, which at 375px made its box overlap the row beneath
                      by up to 16px -- a tap meant for a midfielder could land
                      on the forward in front of him. The badge alone is the
                      target now, 44px of it, and no two overlap. */}
                  <span className="sq-under" aria-hidden>
                    <span className="sq-nm">{surname(man.name)}</span>
                    <span className={`sq-sl${p.plays !== man.position ? ' away' : ''}`}>
                      {p.plays}{lean > 0 ? ' ↑' : lean < 0 ? ' ↓' : ''}
                    </span>
                    {/* his legs, on the shirt: a side is picked on this as much
                        as on the rating, so it cannot live behind a tap */}
                    <span className={`sq-legs tiny ${legsClass(legs(man))}`}>
                      <i style={{ width: `${legs(man)}%` }} />
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          <div className="sq-side">
            <p className="sq-key">
              The number on a badge is <b>what he is worth where he is standing</b>.
              Out of his own line it drops, and his own rating is struck through
              beside it. The tag under him is the position he will be played in,
              not the position he is.
            </p>

            {chosen && against ? (
              <div className="sq-detail">
                <div className="sq-comparehead">
                  <span className="sq-lbl">TWO PLAYERS SELECTED</span>
                  <button type="button" className="sq-x" onClick={clearPick}>Cancel</button>
                </div>
                <div className="sq-compare">
                  {card(chosen, against)}
                  {card(against, chosen)}
                </div>
                {plan && 'why' in plan ? <p className="hint">{plan.why}</p> : null}
                <p className="hint">Nothing is saved until you press Save.</p>
              </div>
            ) : chosen ? (
              <div className="sq-detail">
                <div className="row">
                  <span className={`sq-disc ${band(chosenIn ? Math.round(chosen.overall_rating * chosenFit) : chosen.overall_rating)}`}>
                    {chosenIn ? Math.round(chosen.overall_rating * chosenFit) : chosen.overall_rating}
                  </span>
                  <span className="who">
                    <b>{chosen.name}</b>
                    <i>
                      He is {a(who(chosen.position))}
                      {chosenAt ? ` · playing ${role(chosenAt)}` : ' · not in the eleven'}
                    </i>
                  </span>
                  {chosenIn ? (
                    <span className={`sq-fit${chosenFit < 1 ? ' off' : ''}`}>{chosenFit.toFixed(2)}x</span>
                  ) : null}
                </div>

                {chosenIn && chosenAt ? (
                  <p className={chosenFit < 1 ? '' : 'level'}>
                    {chosenAt === chosen.position
                      ? `His own position. He gives you all of his ${chosen.overall_rating}.`
                      : chosenFit === 1
                        ? `${sentence(a(who(chosen.position)))} in ${a(who(chosenAt))}'s place — the same line, and the engine only charges for changing line. He still gives you all of his ${chosen.overall_rating}.`
                        : `${chosenFit === 0.9 ? 'One line' : chosenFit === 0.75 ? 'Two lines' : 'Keeper to outfield'} from home. He is worth ${Math.round(chosen.overall_rating * chosenFit)} of his ${chosen.overall_rating} here.`}
                  </p>
                ) : null}

                <div className="sq-facts">
                  <span>{chosen.age} yrs</span>
                  <span>Potential {chosen.potential_rating}</span>
                  <span>{chosen.apps ?? 0} {(chosen.apps ?? 0) === 1 ? 'app' : 'apps'}</span>
                  {chosen.retiring ? <span className="warnish">Retiring</span> : null}
                  {chosen.training_focus ? <span className="goodish">On focus</span> : null}
                  {chosen.not_for_sale ? <span className="warnish">Not for sale</span> : null}
                  {chosen.owner_club_id ? <span className="goodish">On loan</span> : null}
                  {/*
                    112: and the one fact the facts row could not state --
                    that his manager has offered him. "Offered" rather than
                    "available": he is available to be asked for whether he
                    is listed or not, and the row must not suggest the
                    others are closed.

                    AND IT SAYS WHEN NOBODY CAN SEE HIM. A green "Offered for
                    loan" beside an amber "Not for sale" would be two chips
                    disagreeing, with the truth only in the paragraph below.
                    The dormant form is amber and says "not showing", and the
                    paragraph then says why.
                  */}
                  {chosen.loan_listed && !chosen.owner_club_id ? (
                    listings[chosen.id] && listings[chosen.id] !== 'listed'
                      ? <span className="warnish">Offered &mdash; not showing</span>
                      : <span className="goodish">Offered for loan</span>
                  ) : null}
                </div>
                <span className={`sq-legs ${legsClass(legs(chosen))}`}>
                  <i style={{ width: `${legs(chosen)}%` }} />
                </span>
                <p className={`sq-legstext${hurt(chosen) ? ' hurt' : ''}`}>
                  Legs {legs(chosen)} / 100
                  {banned(chosen)
                    ? ` · ${banWords(chosen).replace('Suspended — ', 'suspended, ')}`
                    : hurt(chosen)
                    ? ` · injured, out for ${chosen.injured_for} ${chosen.injured_for === 1 ? 'match' : 'matches'}`
                    : ''}
                </p>

                {/*
                  HIS CARDS, IN FULL (109). The line above says he is
                  suspended, for how long and why, which is where a RED CARD
                  appears: by the suspension it is costing him, with the
                  matches remaining, and not as a season tally -- a tally goes
                  on counting after the ban has been served and a manager
                  reading it cannot tell whether it still costs him anything.

                  Below it, the bookings, in at most three short lines:

                    the FIVE that have earned a suspension he has not
                      finished serving, which are not in yellows_season at all
                      because five were subtracted when the ban was imposed;
                    the NEWER ones counting toward his next five;
                    and, where an old sanction cannot say whether a group is
                      inside it, that it cannot say.

                  The first two are never added together. A man on five
                  pending and two since is not on seven, and ×7 is a number
                  no part of the database would agree with.
                */}
                {chosenCardLines.length > 0 || chosenCards.sanctions.length > 1 ? (
                  <div className="sq-cards">
                    {/* TWO OR MORE AT ONCE, each with its own reason and what
                        is left of it. The line above sums them and names the
                        one he is serving, which is right for the one case
                        and not enough for this one. */}
                    {chosenCards.sanctions.length > 1 ? (
                      <ul className="sq-sanctions">
                        {chosenCards.sanctions.map((s, i) => (
                          <li key={`${s.why ?? 'unknown'}:${i}`}>{sanctionWords(s)}</li>
                        ))}
                      </ul>
                    ) : null}
                    {chosenCardLines.map((l) => (
                      <p key={l.text} className={l.quiet ? 'sq-cardnote' : undefined}>
                        {l.text === l.spoken ? l.text : (
                          <>
                            <span aria-hidden>{l.text}</span>
                            <span className="sq-sr">{l.spoken}</span>
                          </>
                        )}
                      </p>
                    ))}
                  </div>
                ) : null}

                {chosen.profile ? (
                  <p className="sq-kind">
                    <b>{chosen.profile}</b>
                    {profileByName(chosen.profile) ? <span>{profileByName(chosen.profile)!.blurb}</span> : null}
                  </p>
                ) : null}

                {/*
                  PLAYS AS (restored 9 November, Ola: the grid "is missing").
                  A manager can send one man to any outfield place without
                  having to find somebody to swap him with. It is above the
                  gate below on purpose: it changes nothing by itself and
                  goes with Save, so it has to work while a side has unsaved
                  changes -- which is exactly when a manager is arranging one.
                */}
                {chosenIn && chosen.position !== 'GK' ? (
                  <div className="sq-plays">
                    <span className="sq-lbl">PLAYS AS</span>
                    <div className="sq-grid" role="group" aria-label="Plays as">
                      {PLAYS_AS.map((pos) => {
                        const on = chosenAt === pos
                        const mine = chosen.position === pos
                        const f = fitOf(chosen.position, pos)
                        const worth = Math.round(chosen.overall_rating * f)
                        return (
                          <button
                            key={pos}
                            type="button"
                            className={`sq-pos${on ? ' on' : ''}${mine ? ' own' : ''}${f < 1 ? ' cost' : ''}`}
                            disabled={busy || on}
                            onClick={() => playAs(chosen, pos)}
                            aria-pressed={on}
                            aria-label={`Play him at ${role(pos)}${mine ? ', his own position' : ''}, worth ${worth} of his ${chosen.overall_rating}`}
                          >
                            <b>{pos}</b>
                            <small>{mine ? 'his own' : worth}</small>
                          </button>
                        )
                      })}
                    </div>
                    {/*
                      The number under each place is his rating times the
                      engine's own slotFit and nothing else. A move inside
                      his own line reads the same as his rating because the
                      engine charges nothing for it -- saying otherwise
                      would be inventing a penalty the match does not apply.
                    */}
                    <p className="hint">
                      What he would be worth in each place. Moving him inside his own
                      line costs nothing; the engine only charges for changing line.
                      {chosenAt && chosenAt !== chosen.position
                        ? ` He is a ${who(chosen.position)}, playing ${role(chosenAt)}.`
                        : ''}
                    </p>
                  </div>
                ) : chosenIn && chosen.position === 'GK' ? (
                  <p className="hint">
                    A goalkeeper stays in goal, and nobody else goes in it — so there
                    is nowhere else to put him.
                  </p>
                ) : null}

                {dirty ? (
                  /*
                    INSTRUCTIONS AND FOCUS SAVE ON THEIR OWN, which is why
                    they are held back here rather than quietly thrown away
                    with the rest. Saying which controls, and that they come
                    straight back, beats "save your side first" -- a manager
                    could not tell what had gone or whether it was broken.
                  */
                  <p className="hint">
                    <b>Hold back / Normal / Push up</b> and <b>training focus</b> are
                    saved the moment you tap them, so they wait while you have{' '}
                    {changes.length} unsaved {changes.length === 1 ? 'change' : 'changes'}{' '}
                    on the pitch. Save or Undo all and they come straight back.
                  </p>
                ) : (
                  <>
                    {chosenIn && chosen.position !== 'GK' ? (
                      <div className="sq-seg" role="group" aria-label="Instruction">
                        {INSTRUCTIONS.map(([v, label]) => (
                          <button
                            key={v}
                            type="button"
                            className={(chosen.push ?? 0) === v ? 'on' : ''}
                            disabled={busy}
                            onClick={() => void instruct(chosen, v)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {/*
                      AND WHAT HE DOES WITH IT (chat 95). A second row under
                      the first, offered only to the men whose SLOT allows it
                      -- a winger is shown one of the forward two and not
                      both, a midfielder is shown pressing, a defender
                      bringing it out, and a wing-back nothing, because the
                      game gives him nothing to choose between. `None` is first and is
                      the default, so the row always reads from a known
                      starting point and turning an instruction off is the
                      same gesture as turning it on.
                    */}
                    {chosenIn && allowedFor(wantOf(chosen as Man, want)).length > 0 ? (
                      <>
                        <div className="sq-seg sq-told" role="group" aria-label="What he does">
                          <button
                            type="button"
                            className={!chosen.instruction ? 'on' : ''}
                            disabled={busy}
                            onClick={() => void order(chosen, null)}
                          >
                            None
                          </button>
                          {allowedFor(wantOf(chosen as Man, want)).map((i) => (
                            <button
                              key={i}
                              type="button"
                              className={chosen.instruction === i ? 'on' : ''}
                              disabled={busy}
                              onClick={() => void order(chosen, i)}
                            >
                              {LABEL[i]}
                            </button>
                          ))}
                        </div>
                        {chosen.instruction && isInstruction(chosen.instruction) ? (
                          <p className="hint">{BLURB[chosen.instruction]}</p>
                        ) : null}
                      </>
                    ) : null}
                    <div className="sq-acts">
                      {!chosenIn ? (
                        benchIds.includes(chosen.id) ? (
                          <button type="button" className="sq-btn ghost sm" disabled={busy}
                            onClick={() => void moveBench(chosen, 'reserve')}>
                            To the reserves
                          </button>
                        ) : (
                          <button type="button" className="sq-btn ghost sm" disabled={busy}
                            onClick={() => void moveBench(chosen, 'bench')}>
                            Make him a substitute
                          </button>
                        )
                      ) : null}
                      <button
                        type="button"
                        className="sq-btn ghost sm"
                        disabled={busy || (!chosen.training_focus && onFocus >= trainingSlots)}
                        onClick={() => void focus(chosen, !chosen.training_focus)}
                      >
                        {chosen.training_focus ? 'Off training focus' : `On training focus (${onFocus}/${trainingSlots})`}
                      </button>
                      {/*
                        NOT FOR SALE (108). Any man in the squad, not only the
                        eleven, so it sits here with focus rather than with
                        the instructions above -- those are about the side,
                        this is about the club.
                      */}
                      {/*
                        AND NOT ON A BORROWED MAN (110). set_not_for_sale
                        raises ON_LOAN for him, and it has to: the mark makes
                        players_not_for_sale_guard refuse any club-to-club
                        move, so marking somebody else's player would block
                        his own journey home. The button is hidden rather
                        than left to fail.
                      */}
                      {!chosen.owner_club_id && (
                        <button
                          type="button"
                          className={marking === chosen.id ? 'sq-btn ghost sm warn' : 'sq-btn ghost sm'}
                          disabled={busy}
                          onClick={() => void forSale(chosen, !chosen.not_for_sale)}
                        >
                          {chosen.not_for_sale
                            ? 'Make him available'
                            : marking === chosen.id
                              ? `Turn down ${bids[chosen.id]} bid${(bids[chosen.id] ?? 0) === 1 ? '' : 's'}?`
                              : 'Not for sale'}
                        </button>
                      )}
                      {/*
                        THE LOAN LIST (112). Beside "Not for sale" because
                        both are about the club rather than about the side,
                        and INDEPENDENT of it: the two say different things
                        and neither is refused because of the other.

                        AND NOT ON A BORROWED MAN, for the same reason the
                        button above is hidden for him: set_loan_listed
                        raises ON_LOAN, because the advert is the owning
                        club's to place and he is somebody else's. A borrower
                        cannot advertise him.

                        ONE TAP, no confirmation. Nothing is turned down and
                        nothing is cancelled -- including, when it is turned
                        off, any request already in. The sentence under the
                        row says so.
                      */}
                      {!chosen.owner_club_id && (
                        <button
                          type="button"
                          className="sq-btn ghost sm"
                          disabled={busy}
                          onClick={() => void loanList(chosen, !chosen.loan_listed)}
                        >
                          {chosen.loan_listed
                            ? 'Off the loan list'
                            : 'Available for loan'}
                        </button>
                      )}
                    </div>
                    {chosen.owner_club_id ? (
                      <p className="hint">
                        He is here <b>on loan</b> and goes back at the end of the
                        season. He can be picked like anyone else, but he cannot be
                        sold, swapped, marked not for sale or lent on.{' '}
                        <a href="/loans">Loans</a>
                      </p>
                    ) : chosen.not_for_sale ? (
                      <p className="hint">
                        Other managers see <b>Not for sale</b> where the offer button is, and
                        the game refuses a bid for him however it is made.
                      </p>
                    ) : marking === chosen.id ? (
                      <p className="hint">
                        Marking him turns down{' '}
                        {bids[chosen.id] === 1 ? 'the bid that is in for him' : `the ${bids[chosen.id]} bids that are in for him`}.
                        Tap again to do it.
                      </p>
                    ) : null}
                    {/*
                      WHAT THE ADVERT IS DOING (112), and it is its OWN
                      paragraph rather than another branch of the chain
                      above. A listed man can also be marked not for sale,
                      and that is precisely the case a manager needs both
                      sentences for: one says he is advertised, the other
                      says why nobody can see him.

                      The reason comes from the server. `listings` is keyed
                      by loan_listing_state, so this screen cannot claim he
                      is on show while the Loans screen leaves him out.
                    */}
                    {chosen.loan_listed && !chosen.owner_club_id ? (
                      listings[chosen.id] === 'listed' || !listings[chosen.id] ? (
                        <p className="hint">
                          He is <b>available for loan</b>. Other managers can find
                          him on their <a href="/loans">Loans</a> screen and ask to
                          borrow him until the end of the season — you answer each
                          request yourself, and you can still sell him, pick him or
                          take him off the list.
                        </p>
                      ) : (
                        <p className="hint">
                          He is on the <b>loan list</b>, but nobody can see him at
                          the moment: {LISTING_WHY[listings[chosen.id]]
                            ?? 'he cannot be lent just now'}. He appears again by
                          himself once that changes.
                        </p>
                      )
                    ) : null}
                  </>
                )}


                <p className="hint">
                  Now tap the man to swap him with — on the pitch, the bench or
                  the reserves. You will see them side by side before anything moves.
                </p>
              </div>
            ) : (
              <p className="sq-summary">
                {offLine ? <i className="sq-dot still" aria-hidden /> : null}
                {offLine > 0
                  ? `${offLine} ${offLine === 1 ? 'man' : 'men'} out of position. Tap one to see what it costs.`
                  : inLine > 0
                    ? `No penalties — every man is in his own line. ${inLine} of them ${inLine === 1 ? 'stands' : 'stand'} in a different place inside it, which the engine does not charge for.`
                    : 'Every man is in his own position.'}
              </p>
            )}

            <div className="sq-benchhead">
              <span className="sq-lbl">SUBSTITUTES</span>
              <span>{subs.length}</span>
            </div>
            <div className="sq-bench">
              {subs.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`sq-sub${picked === p.id ? ' on' : ''}${hurt(p) ? ' hurt' : ''}`}
                  onClick={() => tap(p.id)}
                  aria-pressed={picked === p.id}
                  aria-label={`${p.name}, ${a(who(p.position))}, rated ${p.overall_rating}, ${banned(p) ? banWords(p) + ', ' : ''}${cardSpoken(cardsOf(p)) ? cardSpoken(cardsOf(p)) + ', ' : ''}${hurt(p) ? `injured for ${p.injured_for} matches` : `legs ${legs(p)} of 100`}`}
                >
                  <span className="sq-wrapdisc">
                    <span className={`sq-disc ${band(p.overall_rating)}`}>{p.overall_rating}</span>
                    {hurt(p) ? <span className="sq-hurt" aria-hidden>+</span> : null}
                    {/* The same badge the pitch carries. A suspended
                        substitute cannot come on either, and the bench strip
                        was the one place that did not say so. */}
                    {banned(p) ? <span className="sq-ban" aria-hidden>|</span> : null}
                  </span>
                  {/* A 78px card. MEASURED on the bench at 375px before this
                      was changed: full names wrapped to two lines as a matter
                      of course, and the longest the pool can make --
                      "Chukwuemeka Letsholonyane" -- took four, pushing this
                      card from 126px to 154px while its neighbours stayed
                      short. Nothing was ever clipped; the strip simply went
                      uneven with the names in it. The aria-label above keeps
                      the whole of him. */}
                  <span className="sq-nm" title={p.name}>{shortName(p.name)}</span>
                  <span className="sq-sl">{p.position}</span>
                  <span className={`sq-legs tiny ${legsClass(legs(p))}`} aria-hidden>
                    <i style={{ width: `${legs(p)}%` }} />
                  </span>
                </button>
              ))}
              {subs.length === 0 ? <p className="sq-none">Nobody on the bench.</p> : null}
            </div>

            <div className="sq-benchhead">
              <span className="sq-lbl">RESERVES</span>
              <span>{reserves.length}</span>
            </div>
            <ul className="sq-list">
              {reserves.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`sq-row${picked === p.id ? ' on' : ''}`}
                    onClick={() => tap(p.id)}
                    aria-pressed={picked === p.id}
                  >
                    <span className={`pos${hurt(p) ? ' hurt' : ''}`}>{p.position}</span>
                    <span className="nm">
                      <span>{p.name}</span>
                      <small>
                        {banned(p)
                          ? banWords(p).replace('Suspended — ', 'Suspended · ')
                          : hurt(p)
                          ? `Injured · ${p.injured_for} ${p.injured_for === 1 ? 'match' : 'matches'}`
                          : `${p.age} yrs · legs ${legs(p)}`}
                        {/* BEFORE the profile, not after it. A profile is two
                            words and the line wraps on a narrow phone; the
                            cards are the thing a manager is scanning for, so
                            they go where they will not be the part pushed
                            onto the second line. */}
                        {cardSpan(p) ? <>{' · '}{cardSpan(p)}</> : null}
                        {p.profile ? ` · ${p.profile}` : ''}
                      </small>
                      <span className={`sq-legs tiny ${legsClass(legs(p))}`} aria-hidden>
                        <i style={{ width: `${legs(p)}%` }} />
                      </span>
                    </span>
                    <span className="rt">{p.overall_rating}<small>{p.potential_rating}</small></span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {dirty ? (
          <ul className="sq-diff">
            {changes.map((c) => <li key={`${c.kind}:${describe(c)}`}>{describe(c)}</li>)}
          </ul>
        ) : null}

        {/* the list scrolls with the page; only the buttons stick, or a long
            list of changes covers the squad it is describing */}
        {/* ONE action area, never two. A pair of men selected turns it into
            the swap; otherwise it is Save and Undo, or a word that there is
            nothing to save. The button used to sit inside the comparison
            panel, which on a phone is often below the fold -- a manager
            could pick two men and never see it (Ola, chat 65). */}
        <div className={`sq-bar${chosen && against ? ' swapping' : ''}`}>
          {chosen && against ? (
            <>
              <p className="sq-pair">
                <b>{chosen.name}</b> <span aria-hidden>&#8646;</span> <b>{against.name}</b>
                {plan && 'detail' in plan ? <i>{plan.detail}</i> : null}
              </p>
              <div className="act">
                <button type="button" className="sq-btn ghost" onClick={clearPick}>
                  Cancel
                </button>
                {plan && 'label' in plan ? (
                  <button type="button" className="sq-btn go" disabled={busy} onClick={doSwap}>
                    &#8646; {plan.label}
                  </button>
                ) : (
                  <span className="sq-cannot">{plan && 'why' in plan ? plan.why : ''}</span>
                )}
              </div>
            </>
          ) : dirty ? (
            <div className="act">
              <button type="button" className="sq-btn ghost" disabled={busy}
                onClick={() => { setPicked(null); void load() }}>
                Undo all
              </button>
              <button type="button" className="sq-btn go" disabled={busy} onClick={() => void save()}>
                {busy ? 'Saving' : `Save ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`}
              </button>
            </div>
          ) : (
            <p className="saved">
              Your side is as it stands on <b className="sq-shape">{formation}</b>. Nothing to save.
            </p>
          )}
        </div>

      </div>
    </main>
  )
}

const css = `
.sq{--bg:#050A08;--card:#0B1411;--line:rgba(255,255,255,.075);--line2:rgba(255,255,255,.14);
  --bright:#4BD07A;--lime:#7BE39F;--gold:#E9B44C;--amber:#F2CB85;--text:#EAF2EC;--dim:#87A296;
  background:var(--bg);color:var(--text);min-height:100dvh;
  font-family:'Barlow Semi Condensed',system-ui,sans-serif}
.sq-wrap{max-width:1340px;margin:0 auto;padding:13px 14px 20px;display:flex;flex-direction:column;gap:10px}

/* nowrap on the button and min-width:0 on the text: at 375px a long club
   name used to push it onto its own line and half off the right edge.
   .sq-shape keeps "3-5-2" in one piece -- overflow-wrap:anywhere split it
   after the first hyphen (chat 49, screenshot 1). */
.sq-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:nowrap}
.sq-head>div{flex:1 1 auto;min-width:0}
.sq-head h1{margin:0;font-size:19px;font-weight:700;line-height:1.1}
.sq-head p{margin:2px 0 0;font-size:12px;color:var(--dim);overflow-wrap:anywhere}
.sq-head p b{color:var(--lime)}
/* THE WAY TO /training, AND WHY IT IS ONE WORD.
   The header is flex-wrap:nowrap, so whatever sits here is taken straight
   out of the club line's width. That line is 251px at its natural size and
   the row is 338px at 360px wide: "Training →" measures 81px and pushed it
   onto two lines, "Training" measures 63px and leaves 265px, so it stays on
   one. The arrow cost a word's worth of nothing and a line of the manager's
   club name. 44px tall, like every other target on these pages. */
.sq-togo{flex:none;align-self:center;min-height:44px;display:flex;align-items:center;
  padding:7px 10px;border:1px solid var(--line2);border-radius:9px;color:var(--bright);
  text-decoration:none;font-size:13px;font-weight:600;white-space:nowrap}
.sq-togo:hover{border-color:var(--bright)}
.sq-shape{white-space:nowrap;overflow-wrap:normal;word-break:keep-all}

.sq-note{margin:0;font-size:12px;color:var(--dim);background:rgba(255,255,255,.03);
  border:1px solid var(--line);border-radius:10px;padding:8px 11px}
.sq-note a{color:var(--lime)}
.sq-lbl{font-size:10.5px;letter-spacing:1.1px;color:var(--dim);font-weight:600}
/* wrapped, not scrolled: seven shapes do not fit a 375px row, and two of
   them were hidden off the right edge where nobody would look for them */
.sq-chiprow{display:flex;flex-wrap:wrap;gap:7px;padding:6px 0 2px}
.sq-chip{flex:none;min-height:44px;padding:8px 15px;border-radius:11px;font-size:14.5px;font-weight:700;
  color:var(--text);background:rgba(255,255,255,.04);border:1px solid var(--line2);cursor:pointer;
  font-family:inherit}
.sq-chip.on{color:#04140B;background:linear-gradient(180deg,#45C77F,#1C8552);border-color:#55D98E}
.sq-chip.small{min-height:44px;padding:9px 14px;font-size:13.5px}

.sq-warn,.sq-moved,.sq-err,.sq-flash{margin:0;padding:10px 12px;border-radius:12px;font-size:12.5px;line-height:1.35}
.sq-warn{background:rgba(233,180,76,.11);border:1px solid rgba(233,180,76,.32);color:var(--amber)}
.sq-warn b{color:#fff}
.sq-moved,.sq-flash{background:rgba(75,208,122,.1);border:1px solid rgba(75,208,122,.28);color:var(--lime)}
.sq-err{background:rgba(214,88,70,.12);border:1px solid rgba(214,88,70,.34);color:#E79585}

.sq-body{display:flex;flex-direction:column;gap:10px}
.sq-pitch{position:relative;height:var(--pitch,384px);border-radius:16px;overflow:hidden;border:1px solid var(--line2);
  background:linear-gradient(180deg,#0C2019,#09170F 55%,#061009)}
.sq-pitch .stripes{position:absolute;inset:0;background:repeating-linear-gradient(180deg,rgba(255,255,255,.035) 0 32px,transparent 32px 64px)}
.sq-pitch .circle{position:absolute;left:50%;top:50%;width:112px;height:112px;margin:-56px 0 0 -56px;border:1px solid rgba(255,255,255,.09);border-radius:50%}
.sq-pitch .halfway{position:absolute;left:10px;right:10px;top:50%;height:1px;background:rgba(255,255,255,.09)}
.sq-pitch .boxb{position:absolute;left:50%;bottom:-1px;width:150px;height:26px;margin-left:-75px;border:1px solid rgba(255,255,255,.09);border-bottom:0}
.sq-pitch .boxt{position:absolute;left:50%;top:-1px;width:140px;height:40px;margin-left:-70px;border:1px solid rgba(255,255,255,.09);border-top:0}
.sq-pitch .lamp{position:absolute;left:50%;top:-14px;width:88px;height:50px;margin-left:-44px;border-radius:50%;
  background:radial-gradient(closest-side,rgba(255,250,232,.46),transparent);filter:blur(5px)}

/* 66px, not 62: the names went up from 11px to 12.5px and need the room.
   Five across a 375px pitch stand 75px apart, so this still leaves a gap,
   and the measurements in the report count the overlaps to prove it. */
.sq-man{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;
  width:66px;height:44px;padding:0;background:none;border:0;cursor:pointer;color:var(--text);
  font-family:inherit}
.sq-under{position:absolute;top:100%;left:50%;transform:translateX(-50%);margin-top:2px;
  width:66px;display:flex;flex-direction:column;align-items:center;gap:2px;pointer-events:none}
.sq-man.on{filter:drop-shadow(0 0 10px rgba(75,208,122,.9))}
.sq-wrapdisc{position:relative;display:block}
.sq-disc{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;font-size:15px;font-weight:700;
  box-shadow:0 2px 7px rgba(0,0,0,.55)}
.b1{color:#fff;background:#1C8552;box-shadow:0 2px 7px rgba(0,0,0,.55),inset 0 0 0 2px #55D98E}
.b2{color:var(--text);background:#1A4A36;box-shadow:0 2px 7px rgba(0,0,0,.55),inset 0 0 0 2px #3C9163}
.b3{color:#D8E2D6;background:#2A2E24;box-shadow:0 2px 7px rgba(0,0,0,.55),inset 0 0 0 2px #6E7A64}
.sq-disc.sel{box-shadow:0 2px 7px rgba(0,0,0,.55),inset 0 0 0 3px var(--lime)}
.sq-dot{position:absolute;top:-1px;right:-1px;width:11px;height:11px;border-radius:50%;background:var(--gold);
  box-shadow:0 0 0 2px #0A1A13}
/* What he would be worth at home, struck through, pinned to the badge so it
   costs the block no height and cannot reach the man alongside. */
.sq-was{position:absolute;top:-6px;right:-9px;min-width:19px;height:16px;padding:0 3px;border-radius:8px;
  background:var(--gold);color:#2A1C04;font-size:10px;font-weight:700;line-height:16px;text-align:center;
  text-decoration:line-through;box-shadow:0 0 0 2px #0A1A13}
.sq-dot.still{position:static;box-shadow:none;width:9px;height:9px;flex:none}
.sq-nm{font-size:12.5px;font-weight:600;line-height:1.15;text-align:center;max-width:66px;
  overflow-wrap:anywhere;text-shadow:0 1px 3px #000}
.sq-sl{font-size:11px;letter-spacing:.5px;font-weight:700;color:#9FBCAD}
.sq-sl.away{color:var(--gold)}

.sq-side{display:flex;flex-direction:column;gap:10px;min-width:0}
.sq-key{margin:0;font-size:12.5px;line-height:1.55;color:var(--dim)}
.sq-key .sq-dot.still{display:inline-block;vertical-align:middle;margin:0 3px}
.sq-key b{color:#C9D9CE;font-weight:600}

.sq-summary{margin:0;display:flex;align-items:center;gap:8px;font-size:13px;color:var(--dim);min-height:22px}
.sq-detail{padding:11px 13px;border-radius:13px;background:var(--card);border:1px solid var(--line2)}
.sq-detail .row{display:flex;align-items:center;gap:11px}
.sq-detail .row .sq-disc{width:40px;height:40px;font-size:16px;flex:none}
.sq-detail .who{flex:1;min-width:0;display:flex;flex-direction:column}
.sq-detail .who b{font-size:15px;font-weight:600;line-height:1.15}
.sq-detail .who i{font-style:normal;font-size:12.5px;color:var(--dim);margin-top:1px}
.sq-fit{flex:none;font-size:14px;font-weight:700;padding:4px 10px;border-radius:999px;
  color:var(--lime);background:rgba(75,208,122,.13)}
.sq-fit.off{color:var(--amber);background:rgba(233,180,76,.14)}
.sq-detail p{margin:8px 0 0;font-size:13px;line-height:1.4;color:var(--amber)}
.sq-detail p.level{color:var(--lime)}
.sq-detail p.hint{color:var(--dim);margin-top:8px}
.sq-facts{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:9px;font-size:12.5px;color:var(--dim)}
.sq-facts .warnish{color:var(--amber)}
.sq-facts .goodish{color:var(--lime)}
.sq-legs{display:block;height:4px;border-radius:999px;background:rgba(255,255,255,.08);margin-top:7px;overflow:hidden}
.sq-legs i{display:block;height:100%;border-radius:999px}
.sq-legs.fresh i{background:var(--bright)}
.sq-legs.ok i{background:#9FD17A}
.sq-legs.tired i{background:var(--gold)}
.sq-legs.spent i{background:#D65846}
/* Injury is its OWN mark, never a full bar: a bar filled to 100% in red
   read as a man at full fitness (Ola, chat 59). The bar now always shows
   what his legs actually are; this says he cannot play. */
.sq-ban{position:absolute;right:-6px;bottom:-4px;width:14px;height:18px;border-radius:3px;
  background:#E2564A;color:#E2564A;font-size:0;line-height:0;border:1px solid #2A0F0C}
.sq-hurt{position:absolute;top:-2px;left:-2px;width:14px;height:14px;border-radius:50%;
  background:#D65846;color:#fff;font-size:11px;font-weight:700;line-height:14px;text-align:center;
  box-shadow:0 0 0 2px #0A1A13}
.sq-sub .sq-hurt{top:-3px;left:-3px}
.sq-row .pos.hurt{color:#E79585}
.sq-legstext.hurt{color:#E79585 !important}
.sq-legstext{margin:5px 0 0 !important;font-size:12.5px;color:var(--dim) !important}
/*
  HIS CARDS (109). Lines, not chips: a chip row puts "×5 pending" and "×2
  new" side by side, which is exactly the reading this is here to prevent.
  One fact per line, at the same size as the legs line above it, so the
  panel grows by about 34px and nothing moves sideways on a 320px phone.
*/
.sq-cards{margin-top:4px}
.sq-cards p{margin:2px 0 0 !important;font-size:12.5px;color:var(--gold) !important}
.sq-cards p.sq-cardnote{color:var(--dim) !important;font-size:11.5px;line-height:1.35}
.sq-sanctions{list-style:none;margin:2px 0 0;padding:0}
.sq-sanctions li{font-size:12.5px;color:#E79585}
/* The square is a picture and the words beside it are the fact, so one of
   the two is always hidden. Same rule as .tr-sr on the training screen. */
.sq-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
/* The same four colours the details panel uses, shrunk to fit a shirt.
   Stamina decides a team selection, so it belongs where the eye already
   is -- on the pitch, on the bench and down the reserves (chat 58). */
.sq-legs.tiny{width:34px;height:5px;margin-top:3px;background:rgba(255,255,255,.18)}
.sq-sub .sq-legs.tiny{width:48px;height:5px;margin-top:2px}
.sq-row .sq-legs.tiny{width:100%;max-width:140px;height:5px;margin-top:5px}
.sq-kind{margin:9px 0 0 !important;font-size:12.5px;line-height:1.4;color:var(--dim) !important}
.sq-kind b{color:var(--lime);margin-right:5px}

/* two cards, side by side even at 375px: the whole point is reading across
   them, so they stay in one row and the type shrinks instead of stacking */
.sq-comparehead{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:8px}
.sq-x{background:none;border:0;color:var(--lime);font-size:13.5px;font-weight:600;cursor:pointer;
  font-family:inherit;padding:10px 6px;min-height:44px;min-width:44px}
.sq-compare{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.sq-card{min-width:0;padding:9px 10px;border-radius:11px;background:rgba(255,255,255,.03);
  border:1px solid var(--line)}
.sq-card>b{display:block;font-size:14px;font-weight:600;line-height:1.2;overflow-wrap:anywhere}
.sq-card .big{display:block;margin:4px 0 2px;font-size:26px;font-weight:700;line-height:1;color:var(--text)}
.sq-card .big.better{color:var(--bright)}
.sq-card small{display:block;font-size:12px;line-height:1.55;color:var(--dim)}
.sq-card .sq-legs{margin-top:7px}
.sq-card .sq-kind{margin:7px 0 0 !important}
/* the one button on this panel, and it has to be unmissable on a phone:
   what it does on the first line, what it will do to these two on the
   second (Ola, chat 57) */
/* the two men about to change places, above the button that does it */
.sq-pair{margin:0 0 8px;display:flex;flex-wrap:wrap;align-items:baseline;justify-content:center;
  gap:4px 8px;font-size:13.5px;color:var(--dim);text-align:center}
.sq-pair b{color:var(--text);font-weight:600}
.sq-pair i{flex-basis:100%;font-style:normal;font-size:12px;color:var(--dim)}
.sq-cannot{flex:1;display:flex;align-items:center;justify-content:center;min-height:46px;
  padding:0 10px;font-size:12.5px;line-height:1.3;color:var(--amber);text-align:center}
/* Carrying the swap it is a bar, not text floating over the pitch: solid
   behind, edged and lifted, so the two names stay legible wherever the
   page happens to be scrolled. */
.sq-bar.swapping{padding:11px 12px 2px;margin:0 -12px;background:#070F0C;
  border-top:1px solid var(--line2);border-radius:14px 14px 0 0;
  box-shadow:0 -10px 24px rgba(0,0,0,.55)}

/* PLAYS AS: fourteen places in three rows that match the pitch -- the back
   line, the middle, the front. Five to a row at 375px leaves each button
   about 62px wide and 44px tall, which is a thumb; auto-fit rather than a
   fixed five so a wider phone fills the row instead of leaving a gap.
   The last row has four places and is deliberately left ragged: centring
   it would put CF under CM and read as a column of related things. */
.sq-plays{margin-top:11px}
.sq-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;margin-top:5px}
.sq-pos{min-height:44px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;
  padding:4px 2px;border-radius:9px;border:1px solid var(--line2);background:rgba(255,255,255,.03);
  color:var(--text);cursor:pointer;font-family:inherit}
.sq-pos b{font-size:12.5px;font-weight:700;letter-spacing:.3px;line-height:1}
.sq-pos small{font-size:9.5px;line-height:1;color:var(--dim)}
/* his own position is marked, not coloured: a wall of green said nothing */
.sq-pos.own b{color:var(--lime)}
.sq-pos.own small{color:var(--lime)}
/* a place that costs him something says so in amber, and only then */
.sq-pos.cost small{color:var(--gold)}
.sq-pos.on{border-color:#55D98E;background:linear-gradient(180deg,#45C77F,#1C8552);opacity:1}
.sq-pos.on b,.sq-pos.on small{color:#04140B}
.sq-pos:disabled{cursor:default}

.sq-seg{display:flex;gap:6px;margin-top:10px}
/* the second row sits closer to the first: they are one control in two
   halves, where he stands and what he does */
.sq-told{margin-top:6px}
.sq-told button{font-size:12.5px;padding:0 6px}
.sq-seg button{flex:1;min-height:44px;border-radius:10px;font-size:13.5px;font-weight:600;cursor:pointer;
  border:1px solid var(--line2);background:rgba(255,255,255,.03);color:var(--text);font-family:inherit}
.sq-seg button.on{border-color:#55D98E;color:#04140B;background:linear-gradient(180deg,#45C77F,#1C8552)}
.sq-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}

.sq-benchhead{display:flex;align-items:baseline;justify-content:space-between;padding-top:2px}
.sq-benchhead span:last-child{font-size:12.5px;color:var(--bright);font-weight:600}
.sq-bench{display:flex;gap:8px;overflow-x:auto;padding:6px 0 4px}
.sq-sub{flex:none;width:78px;min-height:44px;display:flex;flex-direction:column;align-items:center;gap:4px;
  padding:9px 6px;border-radius:13px;background:var(--card);border:1px solid var(--line);color:var(--text);
  cursor:pointer;font-family:inherit}
.sq-sub.on{border-color:var(--lime)}
.sq-sub.hurt{opacity:.55}
.sq-sub .sq-disc{width:32px;height:32px;font-size:13.5px;box-shadow:none}
.sq-sub .b1{box-shadow:inset 0 0 0 2px #55D98E}
.sq-sub .b2{box-shadow:inset 0 0 0 2px #3C9163}
.sq-sub .b3{box-shadow:inset 0 0 0 2px #6E7A64}
.sq-none{margin:0;font-size:12px;color:var(--dim)}

.sq-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px}
.sq-row{width:100%;min-height:52px;display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:11px;
  background:var(--card);border:1px solid var(--line);color:var(--text);cursor:pointer;font-family:inherit;
  text-align:left}
.sq-row.on{border-color:var(--lime)}
.sq-row .pos{flex:none;width:40px;font-size:12px;font-weight:700;letter-spacing:.5px;color:#9FBCAD}
.sq-row .nm{flex:1;min-width:0;display:flex;flex-direction:column}
.sq-row .nm span{font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sq-row .nm small{font-size:12px;color:var(--dim)}
.sq-row .rt{flex:none;font-size:15px;font-weight:700}
.sq-row .rt small{font-size:11px;color:var(--dim);margin-left:4px;font-weight:600}

.sq-diff{margin:0;padding:0;list-style:none;display:flex;flex-wrap:wrap;gap:6px}
.sq-diff li{font-size:12.5px;font-weight:600;padding:5px 10px;border-radius:999px;
  color:var(--lime);background:rgba(75,208,122,.12);border:1px solid rgba(75,208,122,.26)}

/* clear of the fixed bottom navigation: at bottom:0 the buttons sat behind
   it and the last of the changes was unreadable */
.sq-bar{position:sticky;bottom:calc(73px + env(safe-area-inset-bottom, 0px));padding:10px 0 0;
  background:linear-gradient(180deg,transparent,var(--bg) 22%)}
.sq-bar .act{display:flex;gap:10px}
.sq-btn{min-height:46px;padding:13px 16px;border-radius:12px;font-size:14.5px;font-weight:600;cursor:pointer;
  border:1px solid var(--line2);background:rgba(255,255,255,.03);color:var(--text);text-decoration:none;
  display:inline-flex;align-items:center;justify-content:center;font-family:inherit}
.sq-btn.sm{min-height:44px;padding:11px 14px;font-size:13.5px}
.sq-btn.go{flex:1;border-color:#55D98E;background:linear-gradient(180deg,#45C77F,#1C8552);color:#04140B;font-weight:700;font-size:15px}
/* a tap that is about to turn bids down says so before it does (108) */
.sq-btn.warn{border-color:var(--amber);color:var(--amber)}
.sq-btn:disabled{opacity:.5;cursor:default}
.sq-bar .saved{margin:0;text-align:center;font-size:13px;color:var(--dim);min-height:46px;display:flex;
  align-items:center;justify-content:center}

.sq-skel{height:120px;border-radius:14px;background:linear-gradient(90deg,#0B1411,#13211B,#0B1411);
  background-size:200% 100%;animation:sqs 1.3s linear infinite}
.sq-skel.tall{height:360px}
@keyframes sqs{0%{background-position:200% 0}100%{background-position:-200% 0}}

@media (min-width:1024px){
  .sq-wrap{padding:20px 24px 28px;gap:12px}
  .sq-head h1{font-size:26px}
  .sq-head p{font-size:13px}
  .sq-body{flex-direction:row;align-items:flex-start;gap:16px}
  .sq-pitch{flex:1 1 0;min-width:0;height:var(--pitchwide,620px);border-radius:18px;position:sticky;top:16px}
  .sq-pitch .circle{width:168px;height:168px;margin:-84px 0 0 -84px}
  .sq-man{width:100px;height:52px}
  .sq-under{width:100px}
  .sq-man .sq-disc{width:46px;height:46px;font-size:18px}
  .sq-nm{font-size:14px;max-width:100px}
  .sq-sl{font-size:12px}
  .sq-side{flex:none;width:380px}
  .sq-bench{flex-wrap:wrap;overflow:visible}
  /* static here: a sticky bar is pinned to the foot of a tall page, which on
     a wide screen means pinned on top of the substitutes beside the pitch */
  .sq-bar{position:static;background:none;padding-top:4px}
  .sq-bar .act{justify-content:flex-end}
  .sq-btn.go{flex:none;padding:13px 26px}
}
`
