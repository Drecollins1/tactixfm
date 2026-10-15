'use client'

/**
 * Tactix FM — Squad  (/squad)
 *
 * Three sections: Starting XI, Bench, Reserves.
 *
 * Changing the side (chat 39, from Ola's walkthrough):
 *   1. Tap a player -- he is highlighted, nothing moves.
 *   2. Tap another -- a side-by-side comparison appears.
 *   3. If one is in the Starting XI and the other is not, "Swap" saves it.
 * The comparison shows what the match engine actually uses today: overall
 * rating (the decider) and position, plus age and potential. Detailed
 * attributes are not shown because the engine does not use them yet.
 *
 * The bench is the 7 substitutes for a match -- only they can come on during
 * a match (chat 39). It starts as the best 7 of the rest, and a manager can
 * move any player between the bench and the reserves. Reserves stay at home.
 * Moving one is a named button, never a tap (chat 41, from Dare's test).
 *
 * FORMATION (chat 39): the engine uses it now, so the picker is back. The
 * Starting XI must match the shape chosen -- pick 3-5-2 and you field 3
 * defenders, 5 midfielders and 2 forwards. Changing formation checks the side
 * you already have; if it does not fit, one tap rearranges it, keeping as many
 * of the manager's own picks as possible.
 *
 * The side is drawn on a pitch in its shape (chat 39, from Ola's phone test):
 * tap a shirt, tap another, and they swap. Beside the Starting XI list on a
 * wide screen, above it on a phone. Then substitutes, then reserves.
 * The one-time player pick lives at /squad/select, not here.
 */

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useManager } from '../../lib/useManager'
import { profileByName } from '../../lib/engine/attributes'
import { lineupProblem } from '../../lib/lineup'

interface Player {
  id: string
  name: string
  age: number
  position: string
  squad_role: string | null
  overall_rating: number
  potential_rating: number
  /** what kind of player he is, e.g. "Poacher" (chat 40) */
  profile: string | null
  /** how much is left in his legs, 100 down to 0 (chat 40) */
  freshness?: number
  /** matches still to sit out, 0 if fit (chat 40) */
  injured_for?: number
  /** where the manager has put him within his line, if not his own position (chat 41) */
  plays?: string | null
  /** his instruction: -1 hold back, 0 normal, 1 push up (chat 41) */
  push?: number
  /** retires at the end of this season -- decided a season ahead (chat 41) */
  retiring?: boolean
  /** appearances this season; a young player needs about 19 to grow fully (chat 41) */
  apps?: number
  /** on training focus at the club's hub (chat 41) */
  training_focus?: boolean
}

/** Green while he has legs, amber when he is going, red when he is spent. */
function legsClass(freshness: number): string {
  if (freshness >= 75) return 'fresh'
  if (freshness >= 45) return 'tiring'
  return 'spent'
}

interface XiRule {
  label: string
  positions: string[]
  min: number
  max: number
}

const POSITION_ORDER = [
  'GK', 'CB', 'LB', 'RB', 'LWB', 'RWB',
  'CDM', 'CM', 'CAM', 'LM', 'RM',
  'ST', 'CF', 'LW', 'RW',
]

function byPosition(a: Player, b: Player) {
  const ai = POSITION_ORDER.indexOf(a.position)
  const bi = POSITION_ORDER.indexOf(b.position)
  if (ai !== bi) return ai - bi
  return b.overall_rating - a.overall_rating
}

const roleOf = (p: Player) => p.squad_role ?? 'Reserve'

/**
 * WHERE ON THE PITCH A MAN STANDS, left to right and up and down (chat 41).
 *
 * Each line used to be drawn in POSITION_ORDER -- CDM, CM, CAM, LM, RM -- which
 * is a sensible order for a list and a wrong one for a pitch: a CM always came
 * before an LM, so he was drawn on the far left. Ola bought A. Diallo, a CM,
 * and found him "forced to left wing". He was always playing CM; he was only
 * drawn out wide.
 *
 * Now each line runs left-sided players, then central, then right-sided. And a
 * man's own position sets his depth a little: an attacking midfielder stands
 * ahead of the midfield line, a holding one behind it, a wing-back ahead of the
 * full-backs. It is the picture of what his position already means -- the
 * engine still reads the line he is in, not where his shirt is drawn.
 */
/** Slots of each line, left to right: the order a line is drawn in. */
const LINE_SLOTS_ORDER: Record<'def' | 'mid' | 'fwd', string[]> = {
  def: ['LWB', 'LB', 'CB', 'RB', 'RWB'],
  mid: ['LM', 'CDM', 'CM', 'CAM', 'RM'],
  fwd: ['LW', 'ST', 'CF', 'RW'],
}
/** Where a man stands: the slot he has been put in, else his own position (chat 41). */
const spotOf = (p: Player) => p.plays ?? p.position
/**
 * A line is drawn in SLOT order, left to right, and men sharing a slot keep a
 * fixed order between them (chat 41). It used to sort by side and then by
 * rating, so moving one man rippled across the line: Ola sent B. Keita to the
 * right and watched Diallo and Nwachukwu slide over to fill the gap. Now
 * nobody moves unless the manager moves him.
 */
const slotIndex = (p: Player) => {
  const all = [...LINE_SLOTS_ORDER.def, ...LINE_SLOTS_ORDER.mid, ...LINE_SLOTS_ORDER.fwd]
  const i = all.indexOf(spotOf(p))
  return i < 0 ? 99 : i
}
const leftToRight = (a: Player, b: Player) =>
  slotIndex(a) - slotIndex(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)


/**
 * A man's depth on the pitch comes from HIS MANAGER and nobody else (chat 41).
 * The first version drew attacking midfielders forward by default, and Ola:
 * "why did you push Adeyemi by yourself? I want to be able to do that as a
 * MANAGER." Every shirt in a line now starts level; only Push up or Hold back
 * moves one.
 */
function depthOf(p: Player): 'up' | 'down' | undefined {
  if ((p.push ?? 0) > 0) return 'up'
  if ((p.push ?? 0) < 0) return 'down'
  return undefined
}

/**
 * THE SLOTS IN EACH LINE, left to right (chat 41). A man may be put in any of
 * the slots of his own line; out of his own position he gives a little less,
 * which is what makes moving someone matter.
 */
const LINE_SLOTS: Record<string, string[]> = {
  def: ['LWB', 'LB', 'CB', 'RB', 'RWB'],
  mid: ['LM', 'CDM', 'CM', 'CAM', 'RM'],
  fwd: ['LW', 'ST', 'CF', 'RW'],
}
const lineKeyOf = (position: string) =>
  LINE_SLOTS.def.includes(position) ? 'def'
    : LINE_SLOTS.mid.includes(position) ? 'mid'
      : LINE_SLOTS.fwd.includes(position) ? 'fwd'
        : 'gk'

/** How far a man is from his own line: 0 in it, 1 next to it, 2 beyond. */
function linesApart(p: { position: string; plays?: string | null }): number {
  const order = ['def', 'mid', 'fwd']
  const own = lineKeyOf(p.position)
  const at = lineKeyOf(p.plays ?? p.position)
  if (own === 'gk' || at === 'gk') return own === at ? 0 : 2
  return Math.abs(order.indexOf(own) - order.indexOf(at))
}

const outOfLine = (p: { position: string; plays?: string | null }) => linesApart(p) > 0

/** What he is worth in the slot he has been given (chat 42). */
function playingAt(p: {
  position: string
  plays?: string | null
  overall_rating: number
}): number {
  const gap = linesApart(p)
  const factor = gap === 0 ? 1 : gap === 1 ? 0.9 : 0.75
  return Math.round((p.overall_rating ?? 0) * factor)
}


const INSTRUCTIONS: [number, string][] = [[-1, 'Hold back'], [0, 'Normal'], [1, 'Push up']]

export default function SquadPage() {
  const { loading: authLoading, signedIn } = useManager({
    requireAuth: true,
    // a manager names his club and picks his eleven before he plays (chat 40)
    requireSetup: true,
    requireSquad: true,
  })

  const [loading, setLoading] = useState(true)
  const [players, setPlayers] = useState<Player[]>([])
  const [clubName, setClubName] = useState('')
  const [squadPicked, setSquadPicked] = useState(true)
  /** how many players the training hub allows on focus (chat 41) */
  const [trainingSlots, setTrainingSlots] = useState(1)
  const [tactics, setTactics] = useState<string[]>([])
  const [formations, setFormations] = useState<string[]>([])
  const [shapes, setShapes] = useState<Record<string, { def: number; mid: number; fwd: number }>>({})
  const [formation, setFormation] = useState('4-4-2')
  const [savedFormation, setSavedFormation] = useState('4-4-2')
  const [tactic, setTactic] = useState('balanced')
  const [savedTactic, setSavedTactic] = useState('balanced')
  const [rules, setRules] = useState<XiRule[]>([])
  const [first, setFirst] = useState<string | null>(null)
  const [second, setSecond] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return

    try {
      const res = await fetch('/api/squad', {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load your squad.')
        return
      }

      setClubName(body.club.name)
      setSquadPicked(body.club.squadPicked)
      setTrainingSlots(Number(body.club.trainingSlots ?? 1))
      setTactic(body.club.tactic)
      setSavedTactic(body.club.tactic)
      setTactics(body.tactics ?? [])
      setFormations(body.formations ?? [])
      setShapes(body.shapes ?? {})
      setFormation(body.club.formation)
      setSavedFormation(body.club.formation)
      setRules((body.xiRules ?? []) as XiRule[])
      setPlayers((body.players ?? []) as Player[])
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  async function post(payload: Record<string, unknown>, done: string) {
    setBusy(true)
    setError(null)
    setFlash(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setError('Your session has expired. Sign in again.')
        return false
      }

      const res = await fetch('/api/squad', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      })

      const body = await res.json()
      if (!body.ok) {
        setError(body.error ?? 'Could not save.')
        return false
      }

      // re-read from the server rather than trusting what we sent
      await load()
      setFlash(done)
      return true
    } catch {
      setError('Could not reach the server. Check your connection.')
      return false
    } finally {
      setBusy(false)
    }
  }

  function tap(id: string) {
    setError(null)
    setFlash(null)
    if (first === id) {
      // tapping the highlighted player again clears everything
      setFirst(null)
      setSecond(null)
    } else if (!first) {
      setFirst(id)
    } else if (second === id) {
      setSecond(null)
    } else {
      setSecond(id)
    }
  }

  function clear() {
    setFirst(null)
    setSecond(null)
  }

  const a = players.find((p) => p.id === first) ?? null
  const b = players.find((p) => p.id === second) ?? null

  const aIn = a ? roleOf(a) === 'Starting XI' : false
  const bIn = b ? roleOf(b) === 'Starting XI' : false
  const canSwap = Boolean(a && b && aIn !== bIn)

  /**
   * A substitute and a reserve trade places (chat 42, from Dare: "I can't rest
   * a player on substitute to reserve"). He tapped a tired substitute and a
   * fresh reserve and was told there was nothing to swap. Now there is. Only
   * the keeper rule applies: a keeper stays among the substitutes if the
   * squad has one to spare.
   */
  const benchSwap = Boolean(a && b && !aIn && !bIn && roleOf(a) !== roleOf(b))
  const benchOut = benchSwap ? (roleOf(a!) === 'Bench' ? a : b) : null
  const benchIn = benchSwap ? (roleOf(a!) === 'Bench' ? b : a) : null
  function benchSwapProblem(): string | null {
    if (!benchOut || !benchIn) return null
    const next = players.filter((p) => roleOf(p) === 'Bench' && p.id !== benchOut.id)
    next.push(benchIn)
    /**
     * A FIT keeper, and say what to do about it (chat 42, from Opefc: the
     * Swap button worked and nothing happened). The rule counted an injured
     * keeper as cover, and the refusal said only that a keeper must stay on
     * the bench -- not which man to move instead.
     */
    const fitSpare = players.some(
      (p) => roleOf(p) !== 'Starting XI' && p.position === 'GK' && (p.injured_for ?? 0) === 0,
    )
    const fitOnBench = next.some((p) => p.position === 'GK' && (p.injured_for ?? 0) === 0)
    if (fitSpare && !fitOnBench) {
      return 'Keep a fit goalkeeper among your substitutes. Swap him for one of your reserve keepers instead.'
    }
    return null
  }
  const benchProblem = benchSwapProblem()

  async function swapBench() {
    if (!benchOut || !benchIn || benchProblem) return
    const next = players
      .filter((p) => roleOf(p) === 'Bench' && p.id !== benchOut.id)
      .map((p) => p.id)
    next.push(benchIn.id)
    const ok = await post(
      { startingXI: players.filter((x) => roleOf(x) === 'Starting XI').map((x) => x.id), bench: next },
      `${benchIn.name} is a substitute. ${benchOut.name} moves to the reserves.`,
    )
    if (ok) clear()
  }

  /**
   * What the Starting XI would look like after the swap, checked before saving
   * -- by the same rule the server uses, so the page can never offer something
   * the server would refuse (chat 41).
   *
   * A keeper for a keeper changes no line and always passes. This used to judge
   * the whole eleven, so a side that was short anywhere refused every swap in
   * the squad: Ola was told a goalkeeper swap would leave him a defender short.
   */
  function swapProblem(): string | null {
    if (!a || !b || aIn === bIn) return null
    const leaving = aIn ? a : b
    const joining = aIn ? b : a
    const next = players.filter((p) => roleOf(p) === 'Starting XI' && p.id !== leaving.id)
    next.push(joining)
    const chosen = new Set(next.map((p) => p.id))
    const outside = players.filter((p) => !chosen.has(p.id))
    return lineupProblem(next, outside, rules)
  }

  const problem = swapProblem()

  /**
   * A SIDE CAN BE SHORT, AND THEN SWAP IS NO USE (chat 45).
   *
   * Ola sold a man out of his Starting XI and the side dropped to ten.
   * Swap is one out and one in, so it can never make eleven again; the
   * one-time picker refuses with "You have already picked your squad";
   * and the server rejects every save with "Pick exactly 11 different
   * players". There was no way back from inside the game -- it took a
   * hand-written update to the database to give him his eleventh man.
   *
   * 066 stops a sale emptying a place in the first place. This is the way
   * out if a side is short anyway, for whatever reason: one tap on a man
   * outside the eleven ADDS him, rather than demanding somebody to trade
   * him against. It only appears when the side really is short, so it
   * cannot be used to field twelve.
   */
  const XI_SIZE = 11
  const xiCount = players.filter((x) => roleOf(x) === 'Starting XI').length
  const canAdd = Boolean(a && !aIn && !b && xiCount < XI_SIZE)

  function addProblem(): string | null {
    if (!a || !canAdd) return null
    const next = players.filter((x) => roleOf(x) === 'Starting XI')
    next.push(a)
    const chosen = new Set(next.map((x) => x.id))
    return lineupProblem(next, players.filter((x) => !chosen.has(x.id)), rules)
  }
  const addIssue = addProblem()

  async function addToXI() {
    if (!a || !canAdd || addIssue) return
    const ids = players.filter((x) => roleOf(x) === 'Starting XI').map((x) => x.id)
    ids.push(a.id)
    const ok = await post({ startingXI: ids }, `${a.name} is in your Starting XI.`)
    if (ok) clear()
  }

  async function swap() {
    if (!a || !b || !canSwap || problem) return
    const leaving = aIn ? a : b
    const joining = aIn ? b : a
    const xi = players
      .filter((p) => roleOf(p) === 'Starting XI' && p.id !== leaving.id)
      .map((p) => p.id)
    xi.push(joining.id)
    const ok = await post({ startingXI: xi }, `${joining.name} is in. ${leaving.name} is out.`)
    if (ok) clear()
  }

  const xi = players.filter((p) => roleOf(p) === 'Starting XI').sort(byPosition)
  const bench = players.filter((p) => roleOf(p) === 'Bench').sort(byPosition)
  const reserves = players.filter((p) => roleOf(p) === 'Reserve').sort(byPosition)

  const tacticChanged = tactic !== savedTactic
  const formationChanged = formation !== savedFormation

  // does the side already picked fit the shape being considered?
  const shape = shapes[formation]
  const fits = shape
    ? rules.map((r) => {
        const want =
          r.label === 'goalkeeper' ? 1
          : r.label === 'defenders' ? shape.def
          : r.label === 'midfielders' ? shape.mid
          : shape.fwd
        const have = xi.filter((p) => r.positions.includes(p.position)).length
        return { label: r.label, want, have, ok: have === want }
      })
    : []
  const misfit = fits.find((f) => !f.ok) ?? null


  /**
   * Rearrange the side to fit a shape, keeping as many of the manager's own
   * picks as possible: only the lines that are over-filled give players up,
   * and the best available player fills each empty place.
   */
  async function fitTo(target: string) {
    const want = shapes[target]
    if (!want) return

    const groupOf = (p: Player) =>
      p.position === 'GK' ? 'gk'
      : ['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(p.position) ? 'def'
      : ['CDM', 'CM', 'CAM', 'LM', 'RM'].includes(p.position) ? 'mid'
      : 'fwd'

    const need: Record<string, number> = { gk: 1, def: want.def, mid: want.mid, fwd: want.fwd }
    const keep: Player[] = []
    const byGroup: Record<string, Player[]> = { gk: [], def: [], mid: [], fwd: [] }

    /**
     * AN INJURED MAN IS NOT AVAILABLE (chat 42, Ola: "O. Ndlovu is injured and
     * I have moved him to reserve, so what is your formation code's business
     * saying I cannot use 3-5-2?"). He was right: this picked a side without
     * looking at who was fit, so an injured man was put in the eleven and the
     * server refused the whole shape. Nobody hurt is picked now.
     */
    const available = (p: Player) => (p.injured_for ?? 0) === 0

    // keep the best of the current XI in each line, up to what the shape wants
    for (const p of xi.filter(available)) byGroup[groupOf(p)].push(p)
    for (const g of Object.keys(need)) {
      byGroup[g]
        .sort((x, y) => y.overall_rating - x.overall_rating)
        .slice(0, need[g])
        .forEach((p) => keep.push(p))
    }

    // fill any empty places from the rest of the squad, best first
    const kept = new Set(keep.map((p) => p.id))
    const rest = players
      .filter((p) => !kept.has(p.id) && available(p))
      .sort((x, y) => y.overall_rating - x.overall_rating)

    for (const g of Object.keys(need)) {
      let have = keep.filter((p) => groupOf(p) === g).length
      for (const p of rest) {
        if (have >= need[g]) break
        if (kept.has(p.id) || groupOf(p) !== g) continue
        keep.push(p)
        kept.add(p.id)
        have++
      }
    }

    /**
     * NOBODY IS TOLD TO GO AND SIGN A PLAYER (chat 42, Ola: "STOP forcing
     * formation down their throat... when they change to 5-3-2, give them
     * 5-3-2").
     *
     * This used to give up when the squad had too few men of a line -- three
     * midfielders and a 4-5-1 wanted five -- and refuse the whole shape. A
     * manager may play anyone anywhere now, so the places left over are filled
     * with the best men still available, whatever their position, and the
     * server slots them into the shape. What it costs each of them is on his
     * shirt.
     */
    for (const p of rest) {
      if (keep.length >= 11) break
      if (kept.has(p.id)) continue
      keep.push(p)
      kept.add(p.id)
    }

    if (keep.length !== 11) {
      setError('You do not have eleven fit players.')
      return
    }

    await post(
      { formation: target, tactic, startingXI: keep.map((p) => p.id) },
      `Lined up in a ${target}.`,
    )
  }

  /** Move a player between the substitutes and the reserves. */
  /**
   * Put a man in a slot of his own line (chat 41). If a team-mate already
   * stands in that slot, the two SWAP -- Ola: "if I move B. Keita to C. Keita's
   * position, I expect them to swap." Otherwise the man simply moves there.
   */
  async function place(p: Player, slot: string) {
    const holder = players.find(
      (x) =>
        x.id !== p.id &&
        roleOf(x) === 'Starting XI' &&
        lineKeyOf(x.position) === lineKeyOf(p.position) &&
        spotOf(x) === slot,
    )
    if (holder) {
      await swapPlaces(p, holder)
      return
    }
    await post(
      { action: 'player', playerId: p.id, plays: slot },
      slot === p.position ? `${p.name} is back in his own position.` : `${p.name} plays ${slot}.`,
    )
  }

  /** Put a man on training focus, or take him off it (chat 41). */
  async function focus(p: Player, on: boolean) {
    await post(
      { action: 'focus', playerId: p.id, on },
      on ? `${p.name} is on training focus.` : `${p.name} is off training focus.`,
    )
  }

  /** Tell a man to push up, hold back, or play as normal (chat 41). */
  async function instruct(p: Player, push: number) {
    const said = push > 0 ? 'pushes up' : push < 0 ? 'holds back' : 'plays as normal'
    await post({ action: 'player', playerId: p.id, push }, `${p.name} ${said}.`)
  }

  /** Two men of the same line trade places (chat 41). */
  async function swapPlaces(x: Player, y: Player) {
    const sx = spotOf(x)
    const sy = spotOf(y)
    const first = await post({ action: 'player', playerId: x.id, plays: sy }, '')
    if (!first) return
    await post({ action: 'player', playerId: y.id, plays: sx }, `${x.name} and ${y.name} swap places.`)
    clear()
  }

  async function moveBench(p: Player, to: 'bench' | 'reserve') {
    const current = players.filter((x) => roleOf(x) === 'Bench').map((x) => x.id)
    const next =
      to === 'bench'
        ? [...current, p.id]
        : current.filter((id) => id !== p.id)

    if (to === 'bench' && current.length >= 7) {
      setError('You already have 7 substitutes. Send one to the reserves first.')
      return
    }

    await post(
      { startingXI: players.filter((x) => roleOf(x) === 'Starting XI').map((x) => x.id), bench: next },
      to === 'bench' ? `${p.name} is a substitute.` : `${p.name} moves to the reserves.`,
    )
  }

  /**
   * How wide a line stands: two strikers play close together, three
   * centre-backs stay central, and only full-backs and wide midfielders hug
   * the touchline. Even spacing made a 4-4-2 look like two wingers up front.
   */
  function lineWidth(group: string, n: number): 'narrow' | 'mid' | 'wide' {
    if (group === 'gk' || n <= 1) return 'narrow'
    if (group === 'fwd') return n === 2 ? 'narrow' : 'wide'
    if (group === 'def') return n === 3 ? 'mid' : 'wide'
    return n <= 3 ? 'mid' : 'wide'
  }

  /** The side drawn in its shape: goalkeeper at the bottom, forwards at the top. */
  function pitch() {
    const shapeNow = shapes[savedFormation] ?? { def: 4, mid: 4, fwd: 2 }
    /**
     * DRAWN WHERE HE PLAYS, NOT WHERE HE WAS BORN (chat 42, Ola: "see where it
     * went and dropped it, i expected it to pull it backwards").
     *
     * A man may now be put in any outfield slot, and the shape counts him
     * there -- but the pitch was still drawing him by his natural position, so
     * a winger told to play CM stood among the strikers in a side the game
     * called 3-5-2. His slot decides his row, as it decides everything else.
     * His slot label stays gold, so it is plain he is out of his own line.
     */
    const rowOf = (p: Player) => {
      const at = spotOf(p)
      if (at === 'GK') return 'gk'
      if (['CB', 'LB', 'RB', 'LWB', 'RWB'].includes(at)) return 'def'
      if (['CDM', 'CM', 'CAM', 'LM', 'RM'].includes(at)) return 'mid'
      return 'fwd'
    }
    const lines: { key: string; players: Player[] }[] = [
      { key: 'fwd', players: xi.filter((p) => rowOf(p) === 'fwd').sort(leftToRight) },
      { key: 'mid', players: xi.filter((p) => rowOf(p) === 'mid').sort(leftToRight) },
      { key: 'def', players: xi.filter((p) => rowOf(p) === 'def').sort(leftToRight) },
      { key: 'gk', players: xi.filter((p) => rowOf(p) === 'gk') },
    ]

    return (
      <div className="ce-pitch" aria-label={`Your side in a ${savedFormation}`}>
        <span className="ce-shapetag">{savedFormation}</span>
        {lines.map((line) => (
          <div key={line.key} className={`ce-line w-${lineWidth(line.key, line.players.length)}`}>
            {line.players.map((p) => {
              const picked = p.id === first || p.id === second
              const depth = depthOf(p)
              const moved = Boolean(p.plays && p.plays !== p.position)
              return (
                <button
                  key={p.id}
                  className={['ce-shirt', picked ? 'picked' : '', depth ?? ''].filter(Boolean).join(' ')}
                  onClick={() => tap(p.id)}
                  aria-pressed={picked}
                >
                  {/* WHAT HE ACTUALLY PLAYS AT (chat 42, Ola: "if someone is
                      playing off position, that yellow colour cannot make
                      sense" -- once a whole side is slotted into a chosen
                      shape, half of it can be out of line and a wall of gold
                      says nothing). The big number is what he is worth in the
                      slot he has been given, his own rating struck through
                      beside it. Same figures the engine uses: 0.90 one line
                      away, 0.75 two. */}
                  <span className={outOfLine(p) ? 'ce-num lowered' : 'ce-num'}>
                    {playingAt(p)}
                  </span>
                  {outOfLine(p) && <span className="ce-was">{p.overall_rating}</span>}
                  <span className="ce-shirtname">{p.name}</span>
                  <span className={moved ? 'ce-shirtpos moved' : 'ce-shirtpos'}>
                    {spotOf(p)}
                    {(p.push ?? 0) > 0 ? ' \u2191' : (p.push ?? 0) < 0 ? ' \u2193' : ''}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
        {xi.length !== 11 && (
          <p className="ce-note">Your side has {xi.length} players.</p>
        )}
        <span className="ce-pitchhint">
          {first ? 'Now tap who should replace him.' : 'Tap a shirt to change it.'}
        </span>
      </div>
    )
  }

  const legs = (p: Player) => (typeof p.freshness === 'number' ? p.freshness : 100)
  const hurt = (p: Player) => (p.injured_for ?? 0) > 0

  function row(p: Player, where: 'xi' | 'bench' | 'reserve') {
    const picked = p.id === first || p.id === second
    const inXi = roleOf(p) === 'Starting XI'
    return (
      <li key={p.id} className="pick">
        <button
          className={picked ? 'ce-row picked' : inXi ? 'ce-row on' : 'ce-row'}
          /*
            A TAP ONLY EVER HIGHLIGHTS (chat 41, from Dare's test). It used to
            move a bench player straight to the reserves when nothing was
            selected -- he tapped five players to look at them and sent all five
            home without knowing he had done anything. Moving someone is now a
            named button in the panel below, chosen on purpose.
          */
          onClick={() => tap(p.id)}
          aria-pressed={picked}
        >
          <span className="ce-pos">{p.position}</span>
          <span className="ce-name">
            <span>{p.name}</span>
            <small>
              {p.profile ? <b className="ce-profile">{p.profile}</b> : null}
              {hurt(p) ? (
                <b className="ce-hurt">
                  Injured &middot; {p.injured_for}{' '}
                  {p.injured_for === 1 ? 'match' : 'matches'}
                </b>
              ) : (
                `${p.age} yrs`
              )}
              {p.retiring && <b className="ce-retiring">Retiring after this season</b>}
              {p.training_focus && <b className="ce-focus">Focus</b>}
            </small>
            {/* his legs, at a glance -- the whole point of resting anyone */}
            <span className={`ce-legs ${hurt(p) ? 'hurtbar' : legsClass(legs(p))}`}>
              <i style={{ width: `${hurt(p) ? 100 : legs(p)}%` }} />
            </span>
          </span>
          <span className="ce-rating">
            {p.overall_rating}
            <small>{p.potential_rating}</small>
          </span>
        </button>
      </li>
    )
  }

  /**
   * One man's card, beside another's (chat 42, Ola's screenshot).
   *
   *  - the same rows in the same order on both sides, so the eye can run
   *    across: appearances showed on one card and not the other
   *  - what a profile MEANS is printed only when the two differ: two Target
   *    Men said "wins every header" twice and took a third of the panel
   */
  function card(p: Player, other: Player | null) {
    const better = other ? p.overall_rating > other.overall_rating : false
    const sameKind = Boolean(other && p.profile && other.profile === p.profile)
    return (
      <div className="ce-card">
        <b>{p.name}</b>
        <div className={better ? 'big better' : 'big'}>{p.overall_rating}</div>
        <small>
          {p.position} &middot; {p.age} yrs
          <br />
          Potential {p.potential_rating}
          <br />
          {/* shown either side so the rows line up, even past 29 */}
          {p.apps ?? 0} {(p.apps ?? 0) === 1 ? 'app' : 'apps'} this season
          <br />
          {p.retiring && (
            <>
              Retiring after this season
              <br />
            </>
          )}
          {roleOf(p)}
          <br />
          {hurt(p)
            ? `Injured — out for ${p.injured_for} ${p.injured_for === 1 ? 'match' : 'matches'}`
            : `Legs ${legs(p)} / 100`}
        </small>
        {p.profile && (
          <p className="ce-kind">
            <b>{p.profile}</b>
            {!sameKind && profileByName(p.profile) ? (
              <span>{profileByName(p.profile)!.blurb}</span>
            ) : null}
          </p>
        )}
      </div>
    )
  }

  return (
    <main className="ce-page">
      <style>{css}</style>

      <div className="ce-frame">
        <p className="ce-mark">Tactix FM</p>

        {authLoading || loading ? (
          <p className="ce-lede">Loading your squad.</p>
        ) : error && players.length === 0 ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : (
          <>
            <h1 className="ce-title">{clubName}</h1>
            <p className="ce-lede">{players.length} players.</p>

            {!squadPicked && (
              <p className="ce-callout">
                You have not picked your squad yet.{' '}
                <a href="/squad/select">Pick it now</a>.
              </p>
            )}

            <section className="ce-tactics ce-tactic">
              <label className="ce-select">
                <span>Formation</span>
                <select value={formation} onChange={(e) => setFormation(e.target.value)}>
                  {formations.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>

              <label className="ce-select">
                <span>Tactic</span>
                <select value={tactic} onChange={(e) => setTactic(e.target.value)}>
                  {tactics.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            {formationChanged && (
              <div className="ce-counts">
                {fits.map((f) => (
                  <span key={f.label} className={f.ok ? 'ce-count' : 'ce-count bad'}>
                    {f.label} {f.have}/{f.want}
                  </span>
                ))}
              </div>
            )}

            {formationChanged && misfit ? (
              <>
                <button className="ce-go" onClick={() => fitTo(formation)} disabled={busy}>
                  {busy ? 'Saving' : `Use my best ${formation}`}
                </button>
                <p className="ce-note">
                  Your side does not fit a {formation} yet. This keeps as many of
                  your picks as it can and fills the rest.
                </p>
              </>
            ) : (
              <button
                className="ce-go"
                onClick={() =>
                  post(
                    { tactic, ...(formationChanged ? { formation } : {}) },
                    formationChanged ? 'Formation and tactic saved.' : 'Tactic saved.',
                  )
                }
                disabled={(!tacticChanged && !formationChanged) || busy}
              >
                {busy ? 'Saving' : tacticChanged || formationChanged ? 'Save' : 'Saved'}
              </button>
            )}

            {a ? (
              <div className="ce-compare">
                {b ? (
                  <>
                    <div className="ce-compare-grid">
                      {card(a, b)}
                      {card(b, a)}
                    </div>
                    <p className="ce-note">
                      {benchSwap
                        ? benchProblem ??
                          `${benchOut!.name} goes to the reserves and ${benchIn!.name} becomes a substitute.`
                        : problem ??
                        (canSwap
                          ? `Swap ${a.name} and ${b.name}?`
                          : aIn && bIn && a.position !== 'GK' && b.position !== 'GK'
                            ? `Swap places: ${a.name} would play ${spotOf(b)} and ${b.name} ${spotOf(a)}.`
                            : 'Both are ' + (aIn ? 'in' : 'out of') + ' your Starting XI, so there is nothing to swap.')}
                    </p>
                    <div className="ce-compare-actions">
                      <button onClick={clear}>Cancel</button>
                      {aIn && bIn && a.position !== 'GK' && b.position !== 'GK' ? (
                        /* ANY TWO MEN IN THE SIDE CAN TRADE PLACES (chat 42,
                           Ola: "allow me to swap as I deem fit... formation is
                           not your business, just do everything freely, if
                           they lose, their luck"). This used to allow it only
                           within a line, so a striker and a midfielder --
                           exactly the swap he wanted -- was refused with
                           "there is nothing to swap". Only the keeper is
                           fixed. */
                        <button
                          className="primary"
                          onClick={() => void swapPlaces(a, b)}
                          disabled={busy}
                        >
                          {busy ? 'Saving' : 'Swap places'}
                        </button>
                      ) : benchSwap ? (
                        // a substitute and a reserve trade places (chat 42)
                        <button
                          className="primary"
                          onClick={() => void swapBench()}
                          disabled={benchProblem !== null || busy}
                        >
                          {busy ? 'Saving' : 'Swap'}
                        </button>
                      ) : (
                        <button
                          className="primary"
                          onClick={swap}
                          disabled={!canSwap || problem !== null || busy}
                        >
                          {busy ? 'Saving' : 'Swap'}
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <p className="ce-note">
                      {a.name} selected. Tap another player to compare them
                      {roleOf(a) === 'Bench'
                        ? ', or send him home.'
                        : roleOf(a) === 'Reserve'
                          ? ', or name him a substitute.'
                          : '.'}
                    </p>
                    {canAdd && (
                      /* the way back from a short side; see addToXI above */
                      <>
                        <p className="ce-note">
                          {addIssue ??
                            `Your Starting XI is ${xiCount}, not ${XI_SIZE}. Add ${a.name} to make ${xiCount + 1}.`}
                        </p>
                        <div className="ce-compare-actions">
                          <button
                            className="primary"
                            onClick={() => void addToXI()}
                            disabled={addIssue !== null || busy}
                          >
                            {busy ? 'Saving' : 'Add to Starting XI'}
                          </button>
                        </div>
                      </>
                    )}
                    {roleOf(a) === 'Starting XI' && a.position !== 'GK' && (
                      /*
                        WHERE HE PLAYS, AND HOW (chat 41). Any slot of his own
                        line at full strength, and an instruction that trades
                        attack for defence against the right opponent.
                      */
                      <div className="ce-role">
                        <p className="ce-rolehead">Plays as</p>
                        <div className="ce-rolerow">
                          {(a.position === 'GK'
                            ? ['GK']
                            : [...LINE_SLOTS.def, ...LINE_SLOTS.mid, ...LINE_SLOTS.fwd]
                          ).map((slot) => {
                            const on = spotOf(a) === slot
                            return (
                              <button
                                key={slot}
                                className={on ? 'on' : ''}
                                disabled={busy || on}
                                onClick={() => void place(a, slot)}
                              >
                                {/* Slot only (chat 42, Ola: the panel "has
                                    pushed the squad downwards"). Thirteen
                                    slots with a line of text under each filled
                                    the screen. A slot out of his own line is
                                    simply gold. */}
                                {/* Green is his own line, where he is at his
                                    best; gold is outside it (chat 42, Ola:
                                    "put 'his own' or 'strong' or something in
                                    players area of strength"). */}
                                <b
                                  className={
                                    lineKeyOf(slot) !== lineKeyOf(a.position) ? 'far' : 'near'
                                  }
                                >
                                  {slot}
                                </b>
                                {slot === a.position && <small>his own</small>}
                              </button>
                            )
                          })}
                        </div>
                        <p className="ce-rolehead">Instruction</p>
                        <div className="ce-rolerow">
                          {INSTRUCTIONS.map(([n, label]) => {
                            const on = (a.push ?? 0) === n
                            return (
                              <button
                                key={n}
                                className={on ? 'on' : ''}
                                disabled={busy || on}
                                onClick={() => void instruct(a, n)}
                              >
                                <b>{label}</b>
                              </button>
                            )
                          })}
                        </div>
                        {/* Said once, small (chat 42): the paragraph took a
                            third of the panel and pushed the squad off the
                            screen. It is in the guide in full. */}
                        <p className="ce-note tiny">
                          Push up trades defence for attack. Hold back is the reverse.
                        </p>
                      </div>
                    )}
                    {/* TRAINING FOCUS (chat 41), for anyone in the squad */}
                    <div className="ce-role">
                      <p className="ce-rolehead">
                        Training focus &middot;{' '}
                        {players.filter((x) => x.training_focus).length} of {trainingSlots} used
                      </p>
                      <div className="ce-rolerow">
                        <button
                          className={a.training_focus ? 'on' : ''}
                          disabled={busy}
                          onClick={() => void focus(a, !a.training_focus)}
                        >
                          <b>{a.training_focus ? 'On focus' : 'Put on focus'}</b>
                        </button>
                      </div>
                    </div>
                    <div className="ce-compare-actions">
                      <button onClick={clear}>Cancel</button>
                      {roleOf(a) === 'Bench' && (
                        <button
                          disabled={busy}
                          onClick={() => {
                            const p = a
                            clear()
                            void moveBench(p, 'reserve')
                          }}
                        >
                          {busy ? 'Saving' : 'To reserves'}
                        </button>
                      )}
                      {roleOf(a) === 'Reserve' && (
                        <button
                          disabled={busy}
                          onClick={() => {
                            const p = a
                            clear()
                            void moveBench(p, 'bench')
                          }}
                        >
                          {busy ? 'Saving' : 'To substitutes'}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <p className="ce-note">
                Tap a player, then another, to compare them and swap.
              </p>
            )}

            {error && (
              <p className="ce-error" role="alert">
                {error}
              </p>
            )}
            {flash && <p className="ce-flash">{flash}</p>}

            <div className="ce-side">
              {pitch()}

              <div className="ce-xilist">
                <h2 className="ce-h2">
                  Starting XI <span>{xi.length}</span>
                </h2>
                <ul className="ce-list">{xi.map((p) => row(p, 'xi'))}</ul>
              </div>
            </div>

            <h2 className="ce-h2">
              Substitutes <span>{bench.length}/7</span>
            </h2>
            <p className="ce-note">
              Only these 7 can come on during a match. Tap one to select him,
              then use the button to move him between the substitutes and the
              reserves.
            </p>
            <ul className="ce-list">{bench.map((p) => row(p, 'bench'))}</ul>

            <h2 className="ce-h2">
              Reserves <span>{reserves.length}</span>
            </h2>
            <p className="ce-note">Reserves stay at home on matchday.</p>
            <ul className="ce-list">{reserves.map((p) => row(p, 'reserve'))}</ul>
          </>
        )}
      </div>
    </main>
  )
}

const css = `
@import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500&family=Barlow+Semi+Condensed:wght@500;600;700&display=swap');

.ce-page {
  --pitch:  #0B1712;
  --raised: #132019;
  --rule:   #26372D;
  --cream:  #EDE7D9;
  --muted:  #869A8D;
  --lamp:   #E9A13B;

  min-height: 100dvh;
  background: var(--pitch);
  color: var(--cream);
  font-family: 'Barlow', system-ui, sans-serif;
  display: flex;
  justify-content: center;
  padding: 2rem 1.25rem 3rem;
}

.ce-frame { width: 100%; max-width: 30rem; }

.ce-mark {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 0 0 2.5rem;
}

.ce-title {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: clamp(2.2rem, 10vw, 3rem);
  line-height: 1;
  margin: 0 0 0.4rem;
}

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 2rem; }

.ce-callout {
  margin: 0 0 1.75rem;
  padding: 0.8rem 0.9rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-size: 0.95rem;
  line-height: 1.5;
}

.ce-callout a { color: var(--lamp); }

.ce-tactics { display: flex; gap: 1rem; margin-bottom: 1.25rem; }

.ce-select { flex: 1; display: block; }

.ce-select span {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  margin-bottom: 0.35rem;
}

.ce-select select {
  width: 100%;
  box-sizing: border-box;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.7rem 0.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-select select:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.ce-go {
  width: 100%;
  margin-bottom: 2.5rem;
  background: var(--lamp);
  color: #14100A;
  border: 0;
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  padding: 0.85rem 1rem;
  cursor: pointer;
}

.ce-go:disabled { opacity: 0.35; cursor: default; }

.ce-go:focus-visible { outline: 2px solid var(--cream); outline-offset: 3px; }

.ce-error, .ce-flash {
  margin: 0 0 1rem;
  padding: 0.65rem 0.85rem;
  background: var(--raised);
  font-size: 0.95rem;
  line-height: 1.45;
}

.ce-error { border-left: 2px solid #D4674A; }
.ce-flash { border-left: 2px solid #2E7D52; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--muted);
  margin: 0 0 0.5rem;
  padding-bottom: 0.4rem;
  border-bottom: 1px solid var(--rule);
  display: flex;
  justify-content: space-between;
}

.ce-h2 span { color: var(--lamp); }

.ce-list { list-style: none; margin: 0 0 2.25rem; padding: 0; }

.ce-list li {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--rule);
}

.ce-pos {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--muted);
  width: 2.6rem;
  flex: none;
}

/* his legs (chat 40) */
.ce-legs {
  display: block;
  height: 0.22rem;
  margin-top: 0.3rem;
  background: var(--rule);
  border-radius: 2px;
  overflow: hidden;
  max-width: 9rem;
}
.ce-legs i { display: block; height: 100%; border-radius: 2px; }
.ce-legs.fresh i  { background: #2E7D52; }
.ce-legs.tiring i { background: var(--lamp); }
.ce-legs.spent i  { background: #C0563E; }
.ce-legs.hurtbar i { background: #7A3B2E; }

.ce-hurt { color: #E08A6E; font-weight: 600; }

/* what kind of player he is (chat 40) */
.ce-profile {
  color: var(--lamp);
  font-weight: 600;
}
.ce-profile::after { content: ' · '; color: var(--muted); font-weight: 400; }

.ce-kind {
  margin: 0.5rem 0 0;
  font-size: 0.78rem;
  line-height: 1.35;
  color: var(--muted);
}
.ce-kind b { color: var(--lamp); display: block; }
.ce-kind span { display: block; }

.ce-name {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
  display: flex;
  flex-direction: column;
}

.ce-name small {
  font-family: 'Barlow', system-ui, sans-serif;
  font-weight: 400;
  font-size: 0.8rem;
  color: var(--muted);
}

.ce-rating {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.4rem;
  text-align: right;
  display: flex;
  flex-direction: column;
  line-height: 1;
}

.ce-rating small {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--muted);
  margin-top: 0.15rem;
}
.ce-tactic { margin-bottom: 1rem; }

.ce-counts { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0 0 1rem; }

.ce-count {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.85rem;
  padding: 0.2rem 0.5rem;
  border: 1px solid var(--rule);
  border-radius: 2px;
  color: var(--muted);
}

.ce-count.bad { color: var(--lamp); border-color: var(--lamp); }

.ce-note { font-size: 0.9rem; color: var(--muted); margin: 0 0 1rem; line-height: 1.5; }

.ce-list li.pick { padding: 0; }

.ce-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.85rem;
  padding: 0.6rem 0.5rem;
  background: transparent;
  border: 0;
  border-left: 2px solid transparent;
  color: var(--cream);
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}

.ce-row.on { background: var(--raised); border-left-color: var(--lamp); }

.ce-row.on .ce-pos { color: var(--lamp); }

.ce-row:focus-visible { outline: 2px solid var(--lamp); outline-offset: -2px; }

.ce-tag {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.75rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.05rem 0.35rem;
  margin-left: 0.4rem;
}
.ce-compare {
  position: sticky;
  top: 0;
  z-index: 3;
  background: var(--raised);
  border: 1px solid var(--lamp);
  border-radius: 12px;
  padding: 0.7rem;
  margin: 0 0 1rem;
  /*
    IT MUST NOT SWALLOW THE SQUAD (chat 42, Ola's screenshot: after tapping a
    player, everything below was one keeper and half a name). The panel keeps
    to half the screen and scrolls inside itself, so the list is always there
    to tap the second player from.
  */
  max-height: 52dvh;
  overflow-y: auto;
}

.ce-compare .ce-role { margin-top: 0.6rem; }
.ce-compare .ce-rolehead { margin: 0 0 0.3rem; }
.ce-compare .ce-rolerow button { padding: 0.4rem 0.3rem; }

/* every outfield slot is offered now (chat 42), so they wrap -- and they are
   small, because the squad below them is what a manager came for */
.ce-rolerow { flex-wrap: wrap; gap: 0.3rem; }

.ce-rolerow button {
  flex: 0 0 auto;
  min-width: 2.6rem;
  padding: 0.3rem 0.35rem;
  font-size: 0.8rem;
  line-height: 1.1;
}

.ce-rolerow button b { font-size: 0.82rem; }
.ce-rolerow button b.far { color: var(--lamp); }
.ce-rolerow button b.near { color: #6FC79A; }
.ce-rolerow button small { display: block; font-size: 0.6rem; color: var(--muted); }
.ce-rolerow button.on b.near, .ce-rolerow button.on small { color: inherit; }
.ce-rolerow button.on b.far { color: inherit; }

.ce-role { margin-top: 0.5rem; }
.ce-rolehead { margin: 0 0 0.25rem; font-size: 0.72rem; }
.ce-compare .ce-note.tiny { font-size: 0.74rem; margin: 0.3rem 0 0; }
.ce-compare .ce-note.tiny { font-size: 0.78rem; line-height: 1.35; margin: 0.4rem 0 0; }
/*
  THE BUTTONS COME TO THE THUMB (chat 42, Ola: "you have to scroll back up to
  click Swap, no matter how far down you have scrolled, that's not cool").
  Choosing the second player means scrolling down the squad; the buttons now
  sit above the menu at the foot of the screen for as long as anyone is
  selected, so Swap is always a thumb away.
*/
.ce-compare-actions {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  bottom: calc(4.6rem + env(safe-area-inset-bottom, 0px));
  z-index: 8;
  width: min(100% - 2.5rem, 27.5rem);
  margin: 0;
  padding: 0.45rem;
  background: var(--raised);
  border: 1px solid var(--lamp);
  border-radius: 999px;
  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.55);
}

/*
  Room for the pinned bar (chat 42): the bar floats over the page, so the last
  rows of the squad could never be scrolled clear of it. The list ends above
  the bar instead of behind it.
*/
.ce-list:last-of-type { padding-bottom: 7.5rem; }

/* and a little air under the cards, so the panel's edge does not cut through
   a player's legs bar */
.ce-compare { padding-bottom: 1rem; }

/* a dark strip behind the pinned bar, so a squad row does not show around it */
.ce-compare-actions::before {
  content: '';
  position: absolute;
  left: -0.75rem;
  right: -0.75rem;
  top: -0.75rem;
  bottom: -0.75rem;
  background: var(--pitch);
  border-radius: 999px;
  z-index: -1;
}

.ce-compare-actions button {
  flex: 1;
  padding: 0.6rem 0.5rem;
  border-radius: 999px;
}

.ce-compare-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; }

.ce-card { border: 1px solid var(--rule); border-radius: 2px; padding: 0.6rem; }

.ce-card b {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1.05rem;
}

.ce-card .big {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2rem;
  line-height: 1.1;
}

.ce-card .big.better { color: var(--lamp); }

.ce-card small { display: block; color: var(--muted); font-size: 0.8rem; line-height: 1.5; }

/* where he plays, and how (chat 41) */
.ce-role { margin-top: 0.5rem; }
.ce-rolehead {
  margin: 0.9rem 0 0.4rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.8rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}
.ce-rolerow { display: flex; flex-wrap: wrap; gap: 0.4rem; }
.ce-rolerow button {
  flex: 1 1 3.6rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.1rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  color: var(--cream);
  padding: 0.5rem 0.3rem;
  font: inherit;
  cursor: pointer;
}
.ce-rolerow button b { font-family: 'Barlow Semi Condensed', system-ui, sans-serif; font-weight: 700; font-size: 0.95rem; }
.ce-rolerow button small { font-size: 0.72rem; color: var(--muted); }
.ce-rolerow button.on { background: var(--lamp); color: #14100A; border-color: var(--lamp); }
.ce-rolerow button.on small { color: #14100A; }
.ce-rolerow button:disabled:not(.on) { opacity: 0.5; cursor: default; }
.ce-shirtpos.moved { color: #FFD27A; }
.ce-num.lowered { color: #FFD27A; }
.ce-was {
  position: absolute;
  top: 0.05rem;
  right: 0.3rem;
  font-size: 0.58rem;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.55);
  text-decoration: line-through;
}
.ce-retiring { color: #D98B6A; margin-left: 0.35rem; font-weight: 600; }
.ce-focus { color: #7FC8A0; margin-left: 0.35rem; font-weight: 600; }

.ce-compare-actions { display: flex; gap: 0.5rem; margin-top: 0.75rem; }

.ce-compare-actions button {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  padding: 0.6rem;
  border-radius: 2px;
  cursor: pointer;
  border: 1px solid var(--rule);
  background: transparent;
  color: var(--cream);
}

.ce-compare-actions button.primary { background: var(--lamp); color: #14100A; border-color: var(--lamp); }

.ce-compare-actions button:disabled { opacity: 0.4; cursor: default; }

.ce-row.picked { background: var(--raised); border-left-color: var(--lamp); outline: 1px dashed var(--lamp); outline-offset: -1px; }
.ce-side { display: block; }

.ce-pitch {
  position: relative;
  background: #2E7D3A;
  background-image: repeating-linear-gradient(
    to bottom, #2E7D3A 0 8%, #2A7335 8% 16%
  );
  border-radius: 4px;
  padding: 1.1rem 0.5rem;
  margin: 0 0 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.ce-shapetag {
  position: absolute;
  top: 0.4rem;
  right: 0.5rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.8rem;
  color: rgba(255,255,255,0.85);
}

.ce-pitchhint {
  display: block;
  text-align: center;
  font-size: 0.8rem;
  color: rgba(255,255,255,0.8);
  margin-top: 0.2rem;
}

.ce-line { display: flex; justify-content: space-evenly; gap: 0.3rem; }

.ce-shirt {
  position: relative;
  flex: 1;
  max-width: 5.2rem;
  background: transparent;
  border: 0;
  padding: 0;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.15rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-num {
  width: 2.4rem;
  height: 2.4rem;
  border-radius: 50%;
  background: var(--pitch);
  color: var(--cream);
  border: 2px solid rgba(255,255,255,0.75);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 1rem;
}

.ce-shirt.picked .ce-num { background: var(--lamp); color: #14100A; border-color: #fff; }

.ce-shirtname {
  font-size: 0.72rem;
  font-weight: 600;
  color: #fff;
  text-align: center;
  line-height: 1.1;
  max-width: 5rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ce-shirtpos { font-size: 0.65rem; color: rgba(255,255,255,0.8); font-weight: 600; }

.ce-shirt:focus-visible .ce-num { outline: 2px solid var(--lamp); outline-offset: 2px; }

/* wide screens: the pitch and the Starting XI side by side */
@media (min-width: 46rem) {
  .ce-frame { max-width: 52rem; }
  .ce-side { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; align-items: start; }
  .ce-side .ce-list { margin-bottom: 0; }
}
/* a man's position sets his depth a little within his line (chat 41) */
.ce-shirt.up   { transform: translateY(-0.9rem); }
.ce-shirt.down { transform: translateY(0.7rem); }

.ce-line.w-narrow { width: 62%; margin: 0 auto; }
.ce-line.w-mid { width: 82%; margin: 0 auto; }
.ce-line.w-wide { width: 100%; }
`
