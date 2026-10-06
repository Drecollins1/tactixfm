'use client'

/**
 * Tactix FM — Match  (/match/[id])
 *
 * The scoreline, the commentary, and the stats.
 *
 * LIVE (chat 39): the whole match is played at kickoff, but the SERVER keeps
 * it: this page asks /api/match every 2 seconds and is given only the moments
 * whose time has come -- one match minute every 4 seconds (a 6-minute match),
 * counted from the scheduled kickoff. The score is built only from goals
 * already shown, and the stats stay hidden until full time. Everyone
 * watching sees the same moment, whenever they open the page.
 *
 * A finished match shows its commentary in full straight away. "Watch it
 * back" replays it one moment at a time, at 1x, 2x or 4x speed.
 *
 * From Ola's walkthrough (chat 39):
 *   - every moment is labelled with the club it belongs to, cards are shown
 *     in their colour, and your own club's moments stand out
 *   - a big GOAL banner flashes up (and the phone buzzes) when a goal lands
 *   - the screen is kept awake while a match is live (where the phone allows)
 *   - while live (and in a replay) the page shows a green pitch with 22 dots
 *     and the latest moment, instead of a growing list. The engine does not
 *     track player positions, so the dots are an animation DRIVEN BY THE REAL
 *     EVENTS: shots head for goal, corners go to the flag, goals hit the net,
 *     and both teams shift with the ball in between. After a goal, everyone
 *     resets to the centre for the restart.
 *   - "Sound on" plays a crowd roar for every goal and the referee's whistle
 *     at half time and full time. Phones refuse any sound until the page has
 *     been tapped, which is why it is a button rather than automatic.
 *   - shots, corners, offsides, fouls and cards are counted from the events
 *     themselves, so the stats always match the commentary (the engine's own
 *     counts put offsides into the other team's corners)
 *   - at full time: both clubs' league positions, and the coins you earned
 *   - Adjust tactics: ask for a pause and, at the next stoppage, the match
 *     freezes for 30 seconds while both managers make changes (chat 39)
 *   - substitutions and tactic changes slide across the pitch like a
 *     television ticker, on the side of the club making them, for 5 seconds
 *   - the TACTIC and the FORMATION can be changed at any moment, with no pause
 *     and no limit; only substitutions need the ball to be out of play. The
 *     pitch draws each side in its own shape.
 *   - the minute shown is the SERVER's, so the clock can never run ahead of
 *     the moments, or past a pause
 *   - while paused the pitch itself says so: the dots stand still, a PAUSED
 *     band crosses the pitch with the countdown, and the page scrolls to the
 *     controls by itself
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { supabase } from '../../../lib/supabase'
import { useManager } from '../../../lib/useManager'

const TICK_MS = 5000

const SPEEDS = [1, 2, 4]

const TACTICS = ['attacking', 'balanced', 'defensive', 'counter'] as const
/** * The three talks, as the half-time break offers them (chat 42). The pre-match * card labels each one with the situation it suits; here the situation is said * once above them, because at half time there is only one thing to read -- the * score -- and it is the same for all three. */const HALF_TALKS = [  { choice: 'calm', label: 'Settle them' },  { choice: 'rally', label: 'Rally them' },  { choice: 'demand', label: 'Demand more' },] as const

/** How long the shape warning stays before it gets out of the way (chat 40). */
const WARN_SECONDS = 9

/**
 * The clock as football writes it (chat 40).
 *
 * The engine numbers every minute in a row, so a first half with four added
 * minutes runs 46, 47, 48, 49 and the second half starts at 50. Football calls
 * those 45+1 to 45+4, and starts the second half at 46. `added` is the first
 * half's stoppage, which is known once the half-time whistle has gone.
 */
function clockOf(minute: number, added: number, halfTimeGone: boolean): string {
  const m = Number(minute) || 0
  if (m <= 45) return String(m)
  // Before the whistle goes nobody knows how long the first half's stoppage
  // will be -- but anything past 45 is certainly in it.
  if (!halfTimeGone) return `45+${m - 45}`
  if (m <= 45 + added) return `45+${m - 45}`
  const real = m - added
  return real <= 90 ? String(real) : `90+${real - 90}`
}

/** Real milliseconds per match minute while live (6-minute matches). The server
 *  sends its own value too; this is only the starting guess. */
const DEFAULT_MS_PER_MINUTE = 4000

/** How often to ask the server for new moments while a match is live. */
const POLL_LIVE_MS = 2000

/** While waiting for a due match to be kicked off, re-check this often. */
const RECHECK_MS = 3000

const GOAL_TYPES = ['goal', 'own_goal', 'penalty_goal']

interface MatchEvent {
  minute: number
  type: string
  team: 'home' | 'away' | null
  player: string | null
  commentary: string
}

interface Control {
  mine: 'home' | 'away' | null
  minute: number
  paused: boolean
  pausedUntil: number | null
  pauseMinute: number | null
  pausedSides: Record<string, boolean>
  waiting: Record<string, boolean>
  ready: Record<string, boolean>
  stopAt: number | null
  tactic: string
  formation: string
  formations: string[]
  shapes: Record<string, { def: number; mid: number; fwd: number }>
  pausesLeft: number
  /** a free team talk already booked for the half-time whistle (chat 41) */
  halfTimeBooked: boolean
  subsLeft: number
}

interface Squad {
  id: string
  name: string
  position: string
  overall_rating: number
  squad_role: string
  /** his legs, 100 down to 0 (chat 41) */
  freshness?: number | null
  injured_for?: number | null
  /** where he is playing in this match, if not his own position (chat 41) */
  plays?: string | null
  /** what he is told this match: -1 hold back, 0 normal, 1 push up (chat 41) */
  push?: number
}

/** The slots of each line, left to right, for moving a man during a match (chat 41). */
const LINE_SLOTS: Record<string, string[]> = {
  Defence: ['LWB', 'LB', 'CB', 'RB', 'RWB'],
  Midfield: ['LM', 'CDM', 'CM', 'CAM', 'RM'],
  Attack: ['LW', 'ST', 'CF', 'RW'],
}

/** The same three bands the squad page uses, so a bar means the same thing. */
function legsClass(freshness: number): string {
  if (freshness >= 75) return 'fresh'
  if (freshness >= 45) return 'tiring'
  return 'spent'
}

/**
 * The lines of a side, in the order they stand. Dare could read "CB" and "LW"
 * but not picture the shape from a flat list (chat 41), so the pitch list is
 * grouped: keeper, then defence, midfield, attack.
 */
const LINES: { label: string; positions: string[] }[] = [
  { label: 'Goalkeeper', positions: ['GK'] },
  { label: 'Defence', positions: ['CB', 'LB', 'RB', 'LWB', 'RWB'] },
  { label: 'Midfield', positions: ['CDM', 'CM', 'CAM', 'LM', 'RM'] },
  { label: 'Attack', positions: ['ST', 'CF', 'LW', 'RW'] },
]

interface SideStats {
  offsides: number
  shots: number
  shotsOnTarget: number
  possession: number
  fouls: number
  yellowCards: number
  redCards: number
  corners: number
}

const KICKOFF_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

const STAT_ROWS: { key: keyof SideStats; label: string }[] = [
  { key: 'possession', label: 'Possession %' },
  { key: 'shots', label: 'Shots' },
  { key: 'shotsOnTarget', label: 'On target' },
  { key: 'corners', label: 'Corners' },
  { key: 'offsides', label: 'Offsides' },
  { key: 'fouls', label: 'Fouls' },
  { key: 'yellowCards', label: 'Yellow cards' },
  { key: 'redCards', label: 'Red cards' },
]

export default function MatchPage() {
  const params = useParams<{ id: string }>()
  const matchId = params?.id
  const { loading: authLoading, signedIn, club } = useManager({ requireAuth: true })

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [homeName, setHomeName] = useState('')
  const [awayName, setAwayName] = useState('')
  const [homeId, setHomeId] = useState<string | null>(null)
  const [awayId, setAwayId] = useState<string | null>(null)
  const [homeKit, setHomeKit] = useState('#1F7A4D')
  const [awayKit, setAwayKit] = useState('#EDE7D9')
  const [homeShape, setHomeShape] = useState({ def: 4, mid: 4, fwd: 2 })
  const [awayShape, setAwayShape] = useState({ def: 4, mid: 4, fwd: 2 })
  const [showAll, setShowAll] = useState(false)
  const [places, setPlaces] = useState<{ id: string; name: string; pos: number; pts: number }[]>([])
  const [hint, setHint] = useState<{ team: 'home' | 'away' | null; at: number } | null>(null)
  const [msPerMinute, setMsPerMinute] = useState(DEFAULT_MS_PER_MINUTE)
  // when the clock actually started (the engine plays a match up to a minute
  // after its scheduled kickoff). The ball's timing must use this, not the
  // scheduled time, or it runs minutes ahead of the commentary.
  const [startedAt, setStartedAt] = useState<number | null>(null)
  // the phone's clock is corrected to the server's, so everyone is in step
  const offset = useRef(0)
  const [sound, setSound] = useState(false)
  const [control, setControl] = useState<Control | null>(null)

  // The shape warning has said its piece after a few seconds, and on a phone
  // it was pushing the tactic buttons off the bottom of the screen for the
  // rest of the match (chat 40). It shows when the shape changes, then goes;
  // the * beside the shape's name is the lasting reminder.
  const [warnShape, setWarnShape] = useState<string | null>(null)
  useEffect(() => {
    const shape = control?.formation
    if (!shape) return
    setWarnShape(shape)
    const t = setTimeout(() => setWarnShape(null), WARN_SECONDS * 1000)
    return () => clearTimeout(t)
  }, [control?.formation])
  const [squad, setSquad] = useState<Squad[]>([])
  /** the Positions & instructions panel, open or shut (chat 41) */
  const [showOrders, setShowOrders] = useState(false)
  const [pickedOff, setPickedOff] = useState<string | null>(null)
  const [pickedOn, setPickedOn] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  /**
   * A MESSAGE BELONGS TO ITS MOMENT (chat 42, Ola, watching his club play his
   * brother's): "Play has already restarted" sat on screen beside "Play
   * resumes in 21s", and he was sure he had tapped nothing. He had -- minutes
   * earlier. The message was only ever cleared by the NEXT tap, so a refusal
   * from the 20th minute was still there at the 52nd, next to somebody else's
   * pause. It now clears itself after eight seconds.
   */
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(timer)
  }, [notice])
  // changes that slide across the pitch, newest first
  const [ticker, setTicker] = useState<{ ev: MatchEvent; at: number }[]>([])
  // the server's match minute (never counted locally: see the note above)
  const [liveMinute, setLiveMinute] = useState(0)
  /** so the half-time talk is only ever booked once (chat 41) */
  const bookedTalk = useRef(false)
  const router = useRouter()
  const dugout = useRef<HTMLElement | null>(null)
  const scrolledFor = useRef<number | null>(null)
  const seenChanges = useRef<Set<string> | null>(null)
  const audio = useRef<AudioContext | null>(null)
  const [homeScore, setHomeScore] = useState<number | null>(null)
  const [awayScore, setAwayScore] = useState<number | null>(null)
  const [status, setStatus] = useState('')
  const [round, setRound] = useState<number | null>(null)
  const [kickoff, setKickoff] = useState<string | null>(null)
  const [fullTimeAt, setFullTimeAt] = useState<string | null>(null)
  const [events, setEvents] = useState<MatchEvent[]>([])
  const [stats, setStats] = useState<{ home: SideStats; away: SideStats } | null>(null)

  const [now, setNow] = useState<number>(Date.now())

  // replay of a finished match: how many events are on screen, null = all
  const [revealed, setRevealed] = useState<number | null>(null)
  const [speed, setSpeed] = useState(1)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  // when the replay last revealed a moment (drives the pitch in a replay)
  const [revealAt, setRevealAt] = useState(0)
  useEffect(() => {
    setRevealAt(Date.now())
  }, [revealed])

  // the referee's whistle at half time and full time
  const whistled = useRef<Set<string>>(new Set())
  // Whether this match has been live while the page has been open. Full time
  // is the moment a match stops being live, so the whistle cannot depend on
  // it still being live -- but an old result opened cold must stay silent
  // (chat 40).
  const wasLive = useRef(false)

  // the GOAL banner: keyed to the goal itself, so every goal gets its own
  const [banner, setBanner] = useState<{ ev: MatchEvent; at: number } | null>(null)
  const goalsSeen = useRef<number | null>(null)

  const load = useCallback(async () => {
    if (!matchId) return

    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return

      const res = await fetch(`/api/match?id=${encodeURIComponent(matchId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load the match.')
        return
      }

      offset.current = Number(body.serverNow) - Date.now()
      const m = body.match

      setHomeId(m.homeId)
      setAwayId(m.awayId)
      setHomeName(m.homeName)
      setAwayName(m.awayName)
      setHomeKit(m.homeKit)
      setAwayKit(m.awayKit)
      if (m.homeShape) setHomeShape(m.homeShape)
      if (m.awayShape) setAwayShape(m.awayShape)
      setStatus(m.status)
      setRound(m.round)
      setKickoff(m.kickoff)
      setFullTimeAt(m.fullTimeAt)
      setMsPerMinute(Number(body.msPerMinute) || DEFAULT_MS_PER_MINUTE)
      setStartedAt(m.startedAt ? new Date(m.startedAt).getTime() : null)
      setHomeScore(body.score?.home ?? null)
      setAwayScore(body.score?.away ?? null)
      setEvents((body.events ?? []) as MatchEvent[])
      setStats((body.stats ?? null) as { home: SideStats; away: SideStats } | null)
      setHint(body.next ?? null)
      if (typeof body.liveMinute === 'number') setLiveMinute(body.liveMinute)
      setControl((body.control ?? null) as Control | null)
      setSquad((body.squad ?? []) as Squad[])
      setPlaces(body.places ?? [])
      setNow(Date.now() + offset.current)
    } catch {
      setError('Could not reach the server. Check your connection.')
    } finally {
      setLoading(false)
    }
  }, [matchId])

  useEffect(() => {
    if (!authLoading && signedIn) load()
  }, [authLoading, signedIn, load])

  // ---- where are we in the match? ---------------------------------------
  const kickoffMs = kickoff ? new Date(kickoff).getTime() : NaN
  const fullTimeMs = fullTimeAt ? new Date(fullTimeAt).getTime() : NaN

  const isLive = status === 'live' && Number.isFinite(fullTimeMs) && now < fullTimeMs
  const isOver =
    status === 'completed' ||
    (status === 'live' && (!Number.isFinite(fullTimeMs) || now >= fullTimeMs))
  const awaitingKickoff =
    (status === 'scheduled' || status === 'in_progress') &&
    Number.isFinite(kickoffMs) &&
    kickoffMs <= now

  // live: ask the server for new moments every 2 seconds. After full time,
  // keep asking (more slowly) until the table has been updated.
  useEffect(() => {
    if (status !== 'live') return
    const t = setInterval(() => load(), isLive ? POLL_LIVE_MS : 5000)
    return () => clearInterval(t)
  }, [status, isLive, load])

  // tick the clock once a second while something is happening
  useEffect(() => {
    if (!isLive && !awaitingKickoff && revealed === null) return
    const t = setInterval(() => setNow(Date.now() + offset.current), 500)
    return () => clearInterval(t)
  }, [isLive, awaitingKickoff, revealed])

  // a due match that has not been kicked off yet: check again shortly
  useEffect(() => {
    if (!awaitingKickoff) return
    const t = setInterval(() => load(), RECHECK_MS)
    return () => clearInterval(t)
  }, [awaitingKickoff, load])

  // clean up the replay timer if the page goes away mid-replay
  useEffect(() => {
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [])

  function runReplay(from: number, pace: number) {
    if (timer.current) clearInterval(timer.current)
    setRevealed(from)
    timer.current = setInterval(() => {
      setRevealed((n) => {
        const next = (n ?? 0) + 1
        if (next >= events.length) {
          if (timer.current) clearInterval(timer.current)
          return null // finished: show everything
        }
        return next
      })
    }, TICK_MS / pace)
  }

  async function act(payload: Record<string, unknown>) {
    setWorking(true)
    setNotice(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setNotice('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: matchId, ...payload }),
      })
      const body = await res.json()
      if (!body.ok) setNotice(body.error ?? 'That did not work.')
      await load()
    } catch {
      setNotice('Could not reach the server. Check your connection.')
    } finally {
      setWorking(false)
    }
  }

  /**
   * THE HALF-TIME TALK (chat 42). Given once, and the side's answer kept so
   * the manager is told whether it landed -- the same feedback the pre-match
   * talk gives, which is what stops the next one being a guess.
   */
  const [halfTalkGiven, setHalfTalkGiven] = useState(false)
  const [halfTalkSaid, setHalfTalkSaid] = useState<string | null>(null)

  async function talkAtHalfTime(choice: string) {
    if (working || halfTalkGiven) return
    setWorking(true)
    setNotice(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setNotice('Your session has expired. Sign in again.')
        return
      }
      const res = await fetch('/api/talk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ matchId, choice, phase: 'half' }),
      })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'Could not speak to them just now.')
        return
      }
      setHalfTalkGiven(true)
      setHalfTalkSaid(body.said as string)
    } catch {
      setNotice('Could not reach the server. Check your connection.')
    } finally {
      setWorking(false)
    }
  }

  /**
   * The same call as act(), but silent: nothing spins, and a failure never puts
   * a red message on a manager's screen for something he did not ask for.
   * Used by the half-time booking below.
   */
  async function quietly(payload: Record<string, unknown>) {
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return
      await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: matchId, ...payload }),
      })
      await load()
    } catch {
      // nothing: the talk is a courtesy, not something to complain about
    }
  }

  function toggleSound() {
    if (!sound) {
      // created inside the tap, which is what phones require before playing sound
      const Ctx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctx) {
        if (!audio.current) audio.current = new Ctx()
        audio.current.resume().catch(() => {})
      }
    }
    setSound((v) => !v)
  }

  function startReplay() {
    goalsSeen.current = 0
    runReplay(0, speed)
  }

  function changeSpeed(next: number) {
    setSpeed(next)
    // keep going from where the replay has got to, at the new pace
    if (revealed !== null) runReplay(revealed, next)
  }

  function stopReplay() {
    if (timer.current) clearInterval(timer.current)
    setRevealed(null)
  }


  const replaying = isOver && revealed !== null

  const shown = isLive
    ? events.filter((e) => Number(e.minute) <= liveMinute)
    : replaying
      ? events.slice(0, revealed ?? 0)
      : events

  // a running score while live or replaying; the stored score once it is over
  const countGoals = (side: 'home' | 'away') =>
    shown.filter((e) => GOAL_TYPES.includes(e.type) && e.team === side).length

  const showHome = isLive || replaying ? countGoals('home') : homeScore ?? 0
  const showAway = isLive || replaying ? countGoals('away') : awayScore ?? 0

  const latest = (isLive || replaying) && shown.length > 0 ? shown[shown.length - 1] : null

  // the last few moments, newest first. The engine records everything in the
  // same match minute together (a goal, then a foul), so showing only the
  // last one could hide a goal.
  const recent = isLive || replaying ? shown.slice(-1) : []

  // the pitch timeline: the moment on screen, and the one coming next
  // In a replay the page has every moment. Live, the server only says which
  // side attacks next and when, so the ball builds towards that side's attack.
  const nextEvent: MatchEvent | null = replaying
    ? events[shown.length] ?? null
    : isLive && hint
      ? { minute: 0, type: 'attack', team: hint.team, player: null, commentary: '' }
      : null
  const clockFrom = startedAt ?? kickoffMs
  const prevAt = replaying
    ? revealAt
    : latest && Number.isFinite(clockFrom)
      ? clockFrom + Number(latest.minute) * msPerMinute
      : now
  const nextAt = replaying ? revealAt + TICK_MS / speed : isLive && hint ? hint.at : prevAt

  // ---- GOAL banner: when a new goal is revealed, live or in a replay -------
  const goalEvents = shown.filter((e) => GOAL_TYPES.includes(e.type))
  const goalCount = goalEvents.length
  const lastGoal = goalCount > 0 ? goalEvents[goalCount - 1] : null
  const animating = isLive || replaying

  useEffect(() => {
    if (!animating) {
      goalsSeen.current = null
      return
    }
    // the first reading after opening the page is a baseline, not a new goal
    if (goalsSeen.current === null) {
      goalsSeen.current = goalCount
      return
    }
    if (goalCount > goalsSeen.current && lastGoal) {
      goalsSeen.current = goalCount
      setBanner({ ev: lastGoal, at: Date.now() })
      if (sound && audio.current) roar(audio.current)
      // Android only (iPhones never vibrate from a web page), and only while
      // the page is actually on screen: browsers refuse it otherwise, and a
      // refused call is what stopped later goals buzzing at all.
      try {
        if (
          typeof navigator !== 'undefined' &&
          typeof navigator.vibrate === 'function' &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible'
        ) {
          navigator.vibrate(0)
          navigator.vibrate([180, 90, 180, 90, 320])
        }
      } catch {
        // a browser that refuses to vibrate is not a reason to stop the match
      }
    }
  }, [animating, goalCount, lastGoal, sound])

  // a substitution or tactic change: slide it across the pitch for 5 seconds
  const changeKeys = shown
    .filter((e) => e.type === 'substitution' || e.type === 'tactic')
    .map((e) => `${e.minute}|${e.type}|${e.commentary}`)
    .join('~')

  useEffect(() => {
    if (!animating) {
      seenChanges.current = null
      setTicker([])
      return
    }
    const list = shown.filter((e) => e.type === 'substitution' || e.type === 'tactic')
    const key = (e: MatchEvent) => `${e.minute}|${e.type}|${e.commentary}`

    if (seenChanges.current === null) {
      // whatever is already on screen when the page opens is not new
      seenChanges.current = new Set(list.map(key))
      return
    }
    const fresh = list.filter((e) => !seenChanges.current!.has(key(e)))
    if (fresh.length === 0) return
    for (const e of list) seenChanges.current.add(key(e))
    const at = Date.now()
    setTicker((current) => [...fresh.map((ev) => ({ ev, at })), ...current].slice(0, 3))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animating, changeKeys])

  // clear each ticker line 5 seconds after it appeared
  useEffect(() => {
    if (ticker.length === 0) return
    const t = setInterval(() => {
      const cutoff = Date.now() - 5000
      setTicker((current) => {
        const kept = current.filter((x) => x.at > cutoff)
        return kept.length === current.length ? current : kept
      })
    }, 500)
    return () => clearInterval(t)
  }, [ticker.length])

  // when a pause starts, bring the controls into view once
  useEffect(() => {
    const until = control?.pausedUntil ?? null
    if (until === null) {
      scrolledFor.current = null
      return
    }
    if (scrolledFor.current === until) return
    scrolledFor.current = until
    dugout.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [control?.pausedUntil])

  useEffect(() => {
    if (isLive) wasLive.current = true
  }, [isLive])

  // the whistle: one blast at half time, three at full time
  useEffect(() => {
    // full time arrives in the same breath as the match ending, so watching it
    // happen counts, not just the match still being live
    if (!(animating || wasLive.current) || !sound || !audio.current) return
    for (const e of shown) {
      if (e.type !== 'half_time' && e.type !== 'full_time') continue
      const key = `${e.minute}|${e.type}`
      if (whistled.current.has(key)) continue
      whistled.current.add(key)
      whistle(audio.current, e.type === 'full_time' ? 3 : 1)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animating, isOver, sound, shown.length])

  // take the banner away 3.5s after it appeared (a later goal replaces it)
  useEffect(() => {
    if (!banner) return
    const left = banner.at + 3500 - Date.now()
    if (left <= 0) {
      setBanner(null)
      return
    }
    const t = setTimeout(() => setBanner(null), left)
    return () => clearTimeout(t)
  }, [banner])

  // ---- keep the screen awake while the match is live ----------------------
  useEffect(() => {
    if (!isLive) return
    type Lock = { release: () => Promise<void> }
    const nav = navigator as Navigator & {
      wakeLock?: { request: (kind: 'screen') => Promise<Lock> }
    }
    if (!nav.wakeLock) return

    let lock: Lock | null = null
    let cancelled = false

    const grab = () => {
      nav.wakeLock
        ?.request('screen')
        .then((l) => {
          if (cancelled) l.release().catch(() => {})
          else lock = l
        })
        .catch(() => {})
    }

    // phones drop the lock when the page is hidden; take it again on return
    const onVisible = () => {
      if (document.visibilityState === 'visible') grab()
    }

    grab()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      lock?.release().catch(() => {})
    }
  }, [isLive])

  /** Some engine lines start with their own minute ("12' — ..."); the page already shows it. */
  const say = (e: MatchEvent) => e.commentary.replace(/^\s*\d+'\s*[—–-]\s*/, '')

  const clubOf = (e: MatchEvent) =>
    e.team === 'home' ? homeName : e.team === 'away' ? awayName : null

  // Split on the half-time whistle, not on minute 45. First-half stoppage
  // time is played as minutes 46 onward, so splitting by minute number puts
  // those events -- and the whistle itself -- in the wrong half.
  // the first half's stoppage, once the whistle has told us what it was
  const halfTimeAt = shown.find((e) => e.type === 'half_time')
  const added = halfTimeAt ? Math.max(0, Number(halfTimeAt.minute) - 45) : 0
  const halfTimeGone = Boolean(halfTimeAt)

  /**
   * TEN MEN ON THE PITCH (chat 41). A side shown a red card is drawn with one
   * dot fewer from that moment on. Ola: "when Newbreed FC got a red card, I
   * still had 11 players on the pitch" -- the dots came from the formation
   * alone, so nobody ever left.
   *
   * The engine never records who covers for the man sent off, so the line that
   * loses him is a manager's usual choice: a forward if there are two or more,
   * otherwise a midfielder, otherwise a defender. Worked out from the events
   * shown so far, so it is right for a live match and for a replay alike, and
   * the dot goes at the moment the card is shown -- not before.
   */
  const sentOff = (side: 'home' | 'away') =>
    shown.filter((e) => e.type === 'red_card' && e.team === side).length
  const shortOf = (shape: { def: number; mid: number; fwd: number }, reds: number) => {
    let { def, mid, fwd } = shape
    for (let i = 0; i < reds; i++) {
      if (fwd > 1) fwd--
      else if (mid > 2) mid--
      else if (def > 2) def--
    }
    return { def, mid, fwd }
  }
  const homeOnPitch = shortOf(homeShape, sentOff('home'))
  const awayOnPitch = shortOf(awayShape, sentOff('away'))

  /**
   * HALF TIME BOOKS ITSELF (chat 41, Ola: "can half time team talk not happen
   * automatically? not needing to click any button?").
   *
   * Only while a manager is actually watching. A match nobody has open is never
   * held up -- which matters on a Sunday, when the rollover waits for the last
   * match of the week to finish.
   *
   * Booked at the 44th minute rather than at kickoff, because booking it puts
   * the panel into "waiting" and would otherwise take the substitutions button
   * away for the whole first half.
   */
  useEffect(() => {
    if (!control || !control.mine) return
    if (halfTimeGone || control.halfTimeBooked || control.paused) return
    if (control.waiting[control.mine]) return
    if (liveMinute < 44) return
    if (bookedTalk.current) return
    bookedTalk.current = true
    void quietly({ action: 'halftime' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [control, halfTimeGone, liveMinute])

  const breakAt = shown.findIndex((e) => e.type === 'half_time')
  const firstHalf = breakAt >= 0 ? shown.slice(0, breakAt + 1) : shown
  const secondHalf = breakAt >= 0 ? shown.slice(breakAt + 1) : []

  const mine = club?.id && homeId ? (club.id === homeId ? 'home' : 'away') : null
  // the score as it stands, counted from the moments revealed so far, so the
  // half-time talk reads what the manager can actually see (chat 42)
  const myGoals = mine === 'away' ? showAway : showHome
  const theirGoals = mine === 'away' ? showHome : showAway

  // stats counted from the events, so they always match the commentary
  function tally(side: 'home' | 'away'): SideStats {
    const mineEv = events.filter((e) => e.team === side)
    const count = (types: string[]) => mineEv.filter((e) => types.includes(e.type)).length
    return {
      possession: stats?.[side]?.possession ?? 50,
      shots: count(['goal', 'penalty_goal', 'shot_saved', 'shot_missed', 'shot_blocked', 'penalty_missed']),
      shotsOnTarget: count(['goal', 'penalty_goal', 'shot_saved']),
      corners: count(['corner']),
      offsides: count(['offside']),
      fouls: count(['foul']),
      yellowCards: count(['yellow_card']),
      redCards: count(['red_card']),
    }
  }
  const homeTally = tally('home')
  const awayTally = tally('away')

  /**
   * What the manager's own club earned from this result.
   *
   * The same figures finish_matches() pays -- and since chat 42 that scales
   * with the division: a Silver win is 7,500, not 3,000. This page said 3,000
   * whatever league it was, so Ola won in Silver, was paid 7,500, and was told
   * he had earned 3,000 (chat 42). Two places holding the same numbers: when
   * one changes, change the other.
   */
  const PAY_SCALE: Record<string, number> = {
    Bronze: 1, Silver: 2.5, Gold: 5.5, Platinum: 11.25, Elite: 22.5,
  }
  const payScale = PAY_SCALE[String(club?.league_tier ?? '')] ?? 1
  const myScore = mine === 'home' ? homeScore : mine === 'away' ? awayScore : null
  const theirScore = mine === 'home' ? awayScore : mine === 'away' ? homeScore : null
  const earned =
    myScore === null || theirScore === null
      ? null
      : myScore > theirScore
        ? Math.round(3000 * payScale)
        : myScore === theirScore
          ? Math.round(1000 * payScale)
          : 0

  function item(e: MatchEvent, key: string) {
    const club = clubOf(e)
    const ours = mine !== null && e.team === mine
    return (
      <li key={key} className={`t-${e.type}${ours ? ' ours' : ''}`}>
        <span className="ce-min">{clockOf(Number(e.minute), added, halfTimeGone)}&rsquo;</span>
        <span className="ce-text">
          {(e.type === 'yellow_card' || e.type === 'red_card') && (
            <span className={e.type === 'red_card' ? 'ce-card red' : 'ce-card yellow'} />
          )}
          {club && <span className={ours ? 'ce-club ours' : 'ce-club'}>{club}</span>}
          {say(e)}
        </span>
      </li>
    )
  }

  function feed() {
    return (
      <>
        <h2 className="ce-h2">First half</h2>
        <ul className="ce-feed">
          {firstHalf.map((e, i) => item(e, `1-${i}`))}
        </ul>

        {(secondHalf.length > 0 || (!replaying && !isLive)) && (
          <>
            <h2 className="ce-h2">Second half</h2>
            <ul className="ce-feed">
              {secondHalf.map((e, i) => item(e, `2-${i}`))}
            </ul>
          </>
        )}
      </>
    )
  }

  const secondsLeft = control?.pausedUntil
    ? Math.max(0, Math.ceil((control.pausedUntil - now) / 1000))
    : 0
  /**
   * Which shapes the side ON THE PITCH could switch to. A manager cannot
   * conjure a fourth defender mid-match, so a shape that does not fit is
   * offered with the reason rather than refused after tapping.
   */
  const shapeOf = (formation: string) => control?.shapes?.[formation] ?? null

  const lineCount = (list: Squad[], group: 'def' | 'mid' | 'fwd') => {
    const sets = {
      def: ['CB', 'LB', 'RB', 'LWB', 'RWB'],
      mid: ['CDM', 'CM', 'CAM', 'LM', 'RM'],
      fwd: ['ST', 'CF', 'LW', 'RW'],
    }
    return list.filter((p) => sets[group].includes(p.position)).length
  }

  /** A man's legs, drawn the same way the squad page draws them (chat 41). */
  const legsOf = (p: Squad) => {
    const hurt = (p.injured_for ?? 0) > 0
    const left = typeof p.freshness === 'number' ? Math.max(0, Math.min(100, p.freshness)) : 100
    return (
      <span className={`ce-legs ${hurt ? 'hurtbar' : legsClass(left)}`}>
        <i style={{ width: `${hurt ? 100 : left}%` }} />
      </span>
    )
  }

  const onPitch = squad.filter((p) => p.squad_role === 'Starting XI')
  const onBench = squad.filter((p) => p.squad_role === 'Bench')
  const canPlay = (formation: string) => {
    const want = shapeOf(formation)
    if (!want) return true
    return (
      lineCount(onPitch, 'def') === want.def &&
      lineCount(onPitch, 'mid') === want.mid &&
      lineCount(onPitch, 'fwd') === want.fwd
    )
  }

  const shapeText = (formation: string) => {
    const want = shapeOf(formation)
    if (!want) return ''
    const bits: string[] = []
    if (lineCount(onPitch, 'def') !== want.def) bits.push(`${want.def} defenders`)
    if (lineCount(onPitch, 'mid') !== want.mid) bits.push(`${want.mid} midfielders`)
    if (lineCount(onPitch, 'fwd') !== want.fwd) bits.push(`${want.fwd} forwards`)
    return bits.join(', ')
  }

  const offPlayer = squad.find((p) => p.id === pickedOff) ?? null
  const onPlayer = squad.find((p) => p.id === pickedOn) ?? null
  const otherName = control?.mine === 'home' ? awayName : homeName

  return (
    <main className="ce-page">
      <style>{css}</style>

      {banner && (
        <div className="ce-goal" key={`${banner.at}`} role="status" aria-live="assertive">
          <strong>GOAL!</strong>
          <span>
            {banner.ev.player ? `${banner.ev.player} · ` : ''}
            {clubOf(banner.ev) ?? ''}
          </span>
        </div>
      )}

      <div className={isLive ? 'ce-frame live' : 'ce-frame'}>
        {/* A phone screen is small and a live match needs all of it. The
            wordmark goes while the match is on (chat 40).

            The way back comes with it (chat 41, from Dare's test): tapping a
            score to read the stats left him stranded, having to go out to
            Fixtures and back in again. This returns him wherever he came
            from -- fixtures, the club page, the table -- rather than guessing
            at one of them. */}
        {!isLive && (
          <div className="ce-top">
            <button className="ce-back" onClick={() => router.back()}>
              &larr; Back
            </button>
            <p className="ce-mark">Tactix FM</p>
          </div>
        )}

        {authLoading || loading ? (
          <p className="ce-lede">Loading the match.</p>
        ) : error ? (
          <>
            <h1 className="ce-title">Something is wrong.</h1>
            <p className="ce-lede">{error}</p>
          </>
        ) : (
          <>
            <p className="ce-meta">
              Round {round} &middot;{' '}
              {kickoff ? `${KICKOFF_FORMAT.format(new Date(kickoff))} WAT` : 'Date to be confirmed'}
            </p>

            <div className="ce-score">
              <span className={mine === 'home' ? 'ce-side mine' : 'ce-side'}>
                {homeName}
              </span>
              <span className="ce-nums">
                {isLive || isOver ? (
                  <>
                    {showHome}
                    <em>&ndash;</em>
                    {showAway}
                  </>
                ) : (
                  <em className="ce-vs">v</em>
                )}
              </span>
              <span className={mine === 'away' ? 'ce-side mine' : 'ce-side'}>
                {awayName}
              </span>
            </div>

            {isLive ? (
              <>
                <div className="ce-livebar">
                  <span className="ce-livetag">LIVE</span>
                  <span>{clockOf(liveMinute, added, halfTimeGone)}&rsquo;</span>
                  <button className={sound ? 'ce-sound on' : 'ce-sound'} onClick={toggleSound}>
                    {sound ? 'Sound on' : 'Sound off'}
                  </button>
                </div>

                <Pitch
                  prev={latest}
                  next={nextEvent}
                  prevAt={prevAt}
                  nextAt={nextAt}
                  now={now}
                  restartUntil={banner ? banner.at + 3000 : 0}
                  scored={banner ? { team: banner.ev.team, at: banner.at } : null}
                  ticker={ticker}
                  pausedFor={control?.paused ? secondsLeft : null}
                  homeShape={homeOnPitch}
                  awayShape={awayOnPitch}
                  homeColor={homeKit}
                  awayColor={awayKit}
                  swapped={halfTimeGone}
                />

                {recent.length > 0 && <ul className="ce-feed ce-recent">{recent.map((e, i) => item(e, `r-${i}`))}</ul>}

                {control?.mine && (
                  <section className="ce-bench" ref={dugout}>
                    {!control.paused && (
                      <div className="ce-dugout">
                        <label className="ce-shapepick">
                          <span>Shape</span>
                          <select
                            value={control.formation}
                            disabled={working}
                            onChange={(e) => act({ action: 'formation', formation: e.target.value })}
                          >
                            {control.formations.map((f) => (
                              <option key={f} value={f}>
                                {f}
                                {canPlay(f) ? '' : ' *'}
                              </option>
                            ))}
                          </select>
                        </label>

                        {!canPlay(control.formation) && warnShape === control.formation && (
                          <p className="ce-warn">
                            Your side does not match a {control.formation}: it needs{' '}
                            {shapeText(control.formation)}. You can still play it, but
                            the line you are short in will be weaker. Substitutions can
                            fix it.
                          </p>
                        )}
                        <div className="ce-tactics4">
                          {TACTICS.map((t) => (
                            <button
                              key={t}
                              className={t === control.tactic ? 'ce-pill on' : 'ce-pill'}
                              disabled={working || t === control.tactic}
                              onClick={() => act({ action: 'tactic', tactic: t })}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/*
                      POSITIONS AND INSTRUCTIONS, DURING THE MATCH (chat 41).
                      Ola: "I expect that this function would work during the
                      match too." The same controls as the squad page, for this
                      match only, in play or at a stoppage; they take effect
                      from the next minute (chat 42, Ola: "A").
                    */}
                    <div className="ce-orders">
                      <button
                        className="ce-pill wide"
                        disabled={working}
                        onClick={() => setShowOrders(!showOrders)}
                      >
                        {showOrders ? 'Hide positions & instructions' : 'Positions & instructions'}
                      </button>
                      {showOrders &&
                        LINES.filter((l) => l.label !== 'Goalkeeper').map((line) => {
                          const men = squad.filter(
                            (p) => p.squad_role === 'Starting XI' && line.positions.includes(p.position),
                          )
                          if (men.length === 0) return null
                          return (
                            <div key={line.label}>
                              <p className="ce-line">{line.label}</p>
                              <ul className="ce-orderlist">
                                {men.map((p) => {
                                  const at = p.plays ?? p.position
                                  return (
                                    <li key={p.id}>
                                      <span className="ce-oname">{p.name}</span>
                                      <select
                                        value={at}
                                        disabled={working}
                                        aria-label={`Where ${p.name} plays`}
                                        onChange={(e) => {
                                          const slot = e.target.value
                                          // a slot a team-mate holds: the two swap
                                          const holder = men.find(
                                            (x) => x.id !== p.id && (x.plays ?? x.position) === slot,
                                          )
                                          void act(
                                            holder
                                              ? { action: 'orders', playerId: p.id, swapWith: holder.id }
                                              : { action: 'orders', playerId: p.id, plays: slot },
                                          )
                                        }}
                                      >
                                        {(LINE_SLOTS[line.label] ?? []).map((slot) => (
                                          <option key={slot} value={slot}>
                                            {slot}
                                          </option>
                                        ))}
                                      </select>
                                      <span className="ce-pushpick">
                                        {([
                                          [-1, '\u2193', 'Hold back'],
                                          [0, '\u2013', 'Normal'],
                                          [1, '\u2191', 'Push up'],
                                        ] as [number, string, string][]).map(([n, mark, label]) => {
                                          const on = (p.push ?? 0) === n
                                          return (
                                            <button
                                              key={n}
                                              className={on ? 'on' : ''}
                                              disabled={working || on}
                                              aria-label={`${label}: ${p.name}`}
                                              onClick={() => void act({ action: 'orders', playerId: p.id, push: n })}
                                            >
                                              {mark}
                                            </button>
                                          )
                                        })}
                                      </span>
                                    </li>
                                  )
                                })}
                              </ul>
                            </div>
                          )
                        })}
                      {showOrders && (
                        <p className="ce-note">
                          &uarr; push up, &darr; hold back. Changes take effect from the
                          next minute and last for this match only.
                        </p>
                      )}
                    </div>

                    {control.paused ? (
                      <>
                        <div className="ce-pausebar">
                          <strong>
                            Stoppage &middot; {clockOf(Number(control.pauseMinute), added, halfTimeGone)}&rsquo;
                          </strong>
                          <span>{secondsLeft}s</span>
                        </div>

                        {control.pausedSides[control.mine] ? (
                          <>
                            {/*
                              THE HALF-TIME TALK (chat 42). The screen has said
                              one was booked since chat 41 and then handed over
                              a pause for substitutions; Ola watched a match and
                              said so. It now asks the question a manager
                              actually has at the whistle -- how is it going --
                              rather than the pre-match one about the opponent.
                              Offered only in the break, and only once.
                            */}
                            {halfTimeGone && !halfTalkGiven && (
                              <div className="ce-htalk">
                                <p className="ce-htalkread">
                                  <b>
                                    {myGoals > theirGoals
                                      ? 'You are ahead.'
                                      : myGoals < theirGoals
                                        ? 'You are behind.'
                                        : 'It is level.'}
                                  </b>
                                  <span>Say something before they go back out.</span>
                                </p>
                                <div className="ce-tactics4">
                                  {HALF_TALKS.map((t) => (
                                    <button
                                      key={t.choice}
                                      className="ce-pill"
                                      disabled={working}
                                      onClick={() => talkAtHalfTime(t.choice)}
                                    >
                                      {t.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                            {halfTalkSaid && <p className="ce-note">{halfTalkSaid}</p>}

                            <div className="ce-tactics4">
                              {TACTICS.map((t) => (
                                <button
                                  key={t}
                                  className={t === control.tactic ? 'ce-pill on' : 'ce-pill'}
                                  disabled={working || t === control.tactic}
                                  onClick={() => act({ action: 'tactic', tactic: t })}
                                >
                                  {t}
                                </button>
                              ))}
                            </div>

                            <h2 className="ce-h2">
                              Substitutions <span>{control.subsLeft} left</span>
                            </h2>
                            <p className="ce-note">
                              {control.subsLeft <= 0
                                ? 'You have used all five.'
                                : 'Tap a player on the pitch, then a substitute, then Swap.'}
                            </p>

                            {offPlayer && onPlayer && (
                              <div className="ce-swapbox">
                                <div className="ce-swaprow">
                                  <span className="ce-arrow off">&darr;</span>
                                  <span className="ce-p-pos">{offPlayer.position}</span>
                                  <span className="ce-p-name">{offPlayer.name}</span>
                                  <span className="ce-p-rate">{offPlayer.overall_rating}</span>
                                </div>
                                <div className="ce-swaprow">
                                  <span className="ce-arrow on">&uarr;</span>
                                  <span className="ce-p-pos">{onPlayer.position}</span>
                                  <span className="ce-p-name">{onPlayer.name}</span>
                                  <span className="ce-p-rate">{onPlayer.overall_rating}</span>
                                </div>
                                <div className="ce-swapactions">
                                  <button
                                    className="ce-pill"
                                    disabled={working}
                                    onClick={() => {
                                      setPickedOff(null)
                                      setPickedOn(null)
                                    }}
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    className="ce-pill on"
                                    disabled={working}
                                    onClick={() =>
                                      act({ action: 'sub', playerOff: pickedOff, playerOn: pickedOn }).then(
                                        () => {
                                          setPickedOff(null)
                                          setPickedOn(null)
                                        },
                                      )
                                    }
                                  >
                                    {working ? 'Making the change' : 'Swap'}
                                  </button>
                                </div>
                              </div>
                            )}

                            {/*
                              Grouped by line, with every man's legs under his
                              name (chat 41, from Dare's test): at a stoppage the
                              two questions are who is where and who is spent,
                              and neither could be answered from the old list.
                            */}
                            <h3 className="ce-sub">On the pitch</h3>
                            {LINES.map((line) => {
                              const men = onPitch.filter((p) => line.positions.includes(p.position))
                              if (men.length === 0) return null
                              return (
                                <div key={line.label}>
                                  <p className="ce-line">{line.label}</p>
                                  <ul className="ce-players">
                                    {men.map((p) => (
                                      <li key={p.id}>
                                        <button
                                          className={pickedOff === p.id ? 'ce-p on' : 'ce-p'}
                                          disabled={working || control.subsLeft <= 0}
                                          onClick={() => setPickedOff(pickedOff === p.id ? null : p.id)}
                                        >
                                          <span className="ce-p-pos">{p.position}</span>
                                          <span className="ce-p-name">
                                            <span>{p.name}</span>
                                            {legsOf(p)}
                                          </span>
                                          <span className="ce-p-rate">{p.overall_rating}</span>
                                        </button>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )
                            })}

                            <h3 className="ce-sub">Substitutes</h3>
                            <ul className="ce-players">
                              {onBench.map((p) => (
                                <li key={p.id}>
                                  <button
                                    className={pickedOn === p.id ? 'ce-p on' : 'ce-p'}
                                    disabled={working || control.subsLeft <= 0}
                                    onClick={() => setPickedOn(pickedOn === p.id ? null : p.id)}
                                  >
                                    <span className="ce-p-pos">{p.position}</span>
                                    <span className="ce-p-name">
                                      <span>{p.name}</span>
                                      {legsOf(p)}
                                    </span>
                                    <span className="ce-p-rate">{p.overall_rating}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>

                            <div className="ce-donebar">
                              <button
                                className="ce-choice done"
                                disabled={working || Boolean(control.ready[control.mine])}
                                onClick={() => act({ action: 'done' })}
                              >
                                {control.ready[control.mine]
                                  ? 'Waiting for the other manager'
                                  : `Done — restart play (${secondsLeft}s)`}
                              </button>
                            </div>
                          </>
                        ) : (
                          <p className="ce-note">
                            {otherName} {otherName.endsWith('s') ? 'are' : 'is'} making changes.
                            Play resumes in {secondsLeft}s.
                          </p>
                        )}
                      </>
                    ) : control.waiting[control.mine] ? (
                      <p className="ce-note">
                        {control.halfTimeBooked
                          ? 'Your team talk is booked for the half-time whistle.'
                          : 'Waiting for the ball to go out of play\u2026'}
                      </p>
                    ) : (
                      <>
                        <button
                          className="ce-pill wide"
                          disabled={working || control.pausesLeft <= 0 || control.subsLeft <= 0}
                          onClick={() => act({ action: 'pause' })}
                        >
                          {control.pausesLeft > 0
                            ? `Substitutions · ${control.subsLeft} left · ${control.pausesLeft} pause${control.pausesLeft === 1 ? '' : 's'}`
                            : 'No pauses left'}
                        </button>

                        {/*
                          No button for the half-time talk: it books itself at
                          the 44th minute while the manager is watching, and
                          costs none of the three pauses (chat 41).
                        */}
                      </>
                    )}

                    {notice && (
                      <p className="ce-error" role="alert">
                        {notice}
                      </p>
                    )}
                  </section>
                )}

                {shown.length === 0 && <p className="ce-lede">The teams are coming out.</p>}

                {shown.length > 0 && (
                  <button className="ce-ghost ce-all" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? 'Hide commentary' : 'Show all commentary'}
                  </button>
                )}

                {showAll && feed()}

                <p className="ce-lede">
                  Stats appear at full time.
                </p>
              </>
            ) : isOver ? (
              <>
                <div className="ce-controls">
                  {replaying ? (
                    <button className="ce-ghost" onClick={stopReplay}>
                      Skip to the end
                    </button>
                  ) : (
                    <button className="ce-ghost" onClick={startReplay}>
                      Watch it back
                    </button>
                  )}
                  {SPEEDS.map((x) => (
                    <button
                      key={x}
                      className={speed === x ? 'ce-speed on' : 'ce-speed'}
                      onClick={() => changeSpeed(x)}
                      aria-pressed={speed === x}
                    >
                      {x}&times;
                    </button>
                  ))}
                </div>

                {!replaying && (
                  <div className="ce-after">
                    {status === 'completed' && places.length > 0 ? (
                      <div className="ce-places">
                        {places.map((c) => (
                          <div key={c.id} className={club?.id === c.id ? 'ce-place ours' : 'ce-place'}>
                            <span className="ce-place-name">{c.name}</span>
                            <b>{ordinal(c.pos)}</b>
                            <span className="ce-place-pts">{c.pts} pts</span>
                          </div>
                        ))}
                      </div>
                    ) : status === 'live' ? (
                      <p className="ce-note">Updating the league table&hellip;</p>
                    ) : null}
                    {earned !== null && (
                      <p className={earned > 0 ? 'ce-earned' : 'ce-note'}>
                        {earned > 0 ? `+${earned.toLocaleString('en-GB')} coins earned` : 'No coins for a loss.'}
                      </p>
                    )}
                  </div>
                )}

                {replaying && (
                  <>
                    <Pitch
                      prev={latest}
                      next={nextEvent}
                      prevAt={prevAt}
                      nextAt={nextAt}
                      now={now}
                      restartUntil={banner ? banner.at + 3000 : 0}
                      scored={banner ? { team: banner.ev.team, at: banner.at } : null}
                      ticker={ticker}
                      pausedFor={null}
                      homeShape={homeOnPitch}
                      awayShape={awayOnPitch}
                      homeColor={homeKit}
                      awayColor={awayKit}
                      swapped={halfTimeGone}
                    />
                    {recent.length > 0 && (
                      <ul className="ce-feed ce-recent">{recent.map((e, i) => item(e, `r-${i}`))}</ul>
                    )}
                    <p className="ce-lede">
                      {shown.length} of {events.length} moments.
                    </p>
                  </>
                )}

                {events.length > 0 && !replaying && (
                  <>
                    <h2 className="ce-h2">Match stats</h2>
                    <table className="ce-stats">
                      <tbody>
                        {STAT_ROWS.map((row) => (
                          <tr key={row.key}>
                            <td className="num">{homeTally[row.key]}</td>
                            <th>{row.label}</th>
                            <td className="num">{awayTally[row.key]}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}

                {!replaying && events.length > 0 && (
                  <>
                    <button className="ce-ghost ce-all" onClick={() => setShowAll((v) => !v)}>
                      {showAll ? 'Hide commentary' : 'Commentary'}
                    </button>
                    {showAll && feed()}
                  </>
                )}
              </>
            ) : awaitingKickoff ? (
              <p className="ce-lede">Kicking off. This page will update by itself.</p>
            ) : (
              <p className="ce-lede">This match has not been played yet.</p>
            )}

            <p className="ce-note">
              <a href="/fixtures">Back to fixtures</a>
            </p>
          </>
        )}
      </div>
    </main>
  )
}

// ---------------------------------------------------------------- helpers

function ordinal(n: number) {
  const v = n % 100
  if (v >= 11 && v <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/**
 * The referee's whistle, made on the phone itself: a high warbling tone.
 * One blast at half time, three at full time.
 */
function whistle(ctx: AudioContext, blasts: number) {
  const start = ctx.currentTime
  for (let i = 0; i < blasts; i++) {
    const at = start + i * 0.42
    const length = blasts > 1 ? 0.26 : 0.55

    const tone = ctx.createOscillator()
    tone.type = 'square'
    tone.frequency.setValueAtTime(2850, at)

    // the warble that makes a whistle sound like a whistle
    const warble = ctx.createOscillator()
    warble.type = 'sine'
    warble.frequency.value = 36
    const warbleDepth = ctx.createGain()
    warbleDepth.gain.value = 180
    warble.connect(warbleDepth).connect(tone.frequency)

    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.35, at + 0.03)
    gain.gain.setValueAtTime(0.35, at + length - 0.06)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length)

    tone.connect(gain).connect(ctx.destination)
    warble.start(at)
    tone.start(at)
    warble.stop(at + length)
    tone.stop(at + length)
  }
}

/**
 * A crowd roar, made on the phone itself (no sound file to download):
 * shaped noise that swells and fades over about three seconds.
 */
function roar(ctx: AudioContext) {
  const seconds = 3.2
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

  const noise = ctx.createBufferSource()
  noise.buffer = buffer

  const band = ctx.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = 900
  band.Q.value = 0.6

  const low = ctx.createBiquadFilter()
  low.type = 'lowpass'
  low.frequency.value = 2400

  const gain = ctx.createGain()
  const t = ctx.currentTime
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.9, t + 0.35)
  gain.gain.setValueAtTime(0.9, t + 1.4)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds)

  noise.connect(band).connect(low).connect(gain).connect(ctx.destination)
  noise.start(t)
  noise.stop(t + seconds)
}

// ---------------------------------------------------------------- the pitch

interface PitchProps {
  prev: MatchEvent | null
  next: MatchEvent | null
  prevAt: number
  nextAt: number
  now: number
  /** while this is in the future, everyone stands at their kickoff spots */
  restartUntil: number
  /** the goal just scored, so the net can flash */
  scored: { team: 'home' | 'away' | null; at: number } | null
  /** substitutions and tactic changes to slide across the pitch */
  ticker: { ev: MatchEvent; at: number }[]
  /** how many defenders, midfielders and forwards each side lines up with */
  homeShape: { def: number; mid: number; fwd: number }
  awayShape: { def: number; mid: number; fwd: number }
  /** seconds left of a pause, or null when play is running */
  pausedFor: number | null
  homeColor: string
  awayColor: string
  /**
   * The sides have changed ends: true once the half-time whistle has gone
   * (chat 41). Ola and Dare both noticed the teams never swapped.
   */
  swapped: boolean
}

const W = 680
const H = 440
const MID_X = W / 2
const MID_Y = H / 2

/**
 * Where each line stands for the home side, attacking right; the away side is
 * the mirror. The dots are laid out from the formation itself, so a 3-5-2
 * really does show three at the back and five across the middle.
 */
const LINE_X = { def: 130, mid: 255, fwd: 360 }

/**
 * How wide each line stands, as a share of the pitch. Real shapes are not
 * spread evenly across the whole width: two strikers play close together in
 * the middle, three centre-backs stay central, and only full-backs and wide
 * midfielders hug the touchline. (chat 39, from Ola's test)
 */
function lineWidth(group: 'def' | 'mid' | 'fwd', n: number): number {
  if (group === 'fwd') return n <= 1 ? 0 : n === 2 ? 0.34 : 0.78
  if (group === 'def') return n <= 2 ? 0.34 : n === 3 ? 0.52 : 0.92
  return n <= 2 ? 0.4 : n === 3 ? 0.6 : 0.94
}

function shapePositions(shape: { def: number; mid: number; fwd: number }): [number, number][] {
  const spread = (n: number, x: number, group: 'def' | 'mid' | 'fwd'): [number, number][] => {
    if (n === 1) return [[x, MID_Y]]
    const width = lineWidth(group, n) * (H - 80)
    const top = MID_Y - width / 2
    const step = width / (n - 1)
    return Array.from({ length: n }, (_, i) => [x, top + i * step] as [number, number])
  }
  return [
    [40, MID_Y],
    ...spread(shape.def, LINE_X.def, 'def'),
    ...spread(shape.mid, LINE_X.mid, 'mid'),
    ...spread(shape.fwd, LINE_X.fwd, 'fwd'),
  ]
}

/** Small seeded random, so the same moment always lands in the same spot. */
function seeded(seed: number) {
  let t = seed >>> 0
  return () => {
    t += 0x6d2b79f5
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r)
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

function keyOf(e: MatchEvent) {
  let h = 7
  const k = `${e.minute}|${e.type}|${e.player ?? ''}|${e.team ?? ''}`
  for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0
  return h
}

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Where on the pitch a moment happens. Home attacks to the right. */
/**
 * What the moment is, in two or three words, to sit beside the ball while the
 * commentary says the same thing (chat 42). Managers said they could not tell
 * what the pitch was doing; the engine knew all along and never put it on the
 * picture.
 */
const SAYS: Record<string, string> = {
  goal: 'GOAL',
  own_goal: 'OWN GOAL',
  penalty_goal: 'PENALTY SCORED',
  penalty_missed: 'PENALTY MISSED',
  shot_saved: 'SAVED',
  shot_missed: 'OFF TARGET',
  shot_blocked: 'BLOCKED',
  corner: 'CORNER',
  offside: 'OFFSIDE',
  foul: 'FOUL',
  yellow_card: 'YELLOW CARD',
  red_card: 'RED CARD',
  tackle: 'WINS IT BACK',
  attack: 'ON THE BALL',
  substitution: 'SUBSTITUTION',
}

function spot(e: MatchEvent | null): [number, number] {
  if (!e || e.team === null) return [MID_X, MID_Y]
  const rnd = seeded(keyOf(e))
  const right = e.team === 'home'
  const y = MID_Y + (rnd() - 0.5) * 160
  switch (e.type) {
    case 'goal':
    case 'own_goal':
    case 'penalty_goal':
      return [right ? W - 14 : 14, MID_Y + (rnd() - 0.5) * 30]
    case 'shot_saved':
    case 'shot_missed':
    case 'shot_blocked':
    case 'penalty_missed':
      return [right ? W - 85 : 85, y]
    case 'corner':
      return [right ? W - 12 : 12, rnd() < 0.5 ? 12 : H - 12]
    case 'offside':
      return [right ? W - 170 : 170, y]
    case 'attack':
      // build-up play in the other team's half
      return [right ? W - 230 : 230, y]
    case 'tackle':
      // the team that won the ball, in its own half
      return [right ? 200 : W - 200, y]
    case 'foul':
    case 'yellow_card':
    case 'red_card':
      // the team given the foul or card was defending, deep in its own half
      return [right ? 200 : W - 200, y]
    default:
      return [MID_X, MID_Y]
  }
}

/**
 * The ball follows the real events: it holds where the last moment happened,
 * builds up through midfield, and arrives at the next moment's spot just as
 * that moment appears on screen.
 */
function Pitch({
  prev, next, prevAt, nextAt, now, restartUntil, scored, ticker, pausedFor,
  homeShape, awayShape, homeColor, awayColor, swapped,
}: PitchProps) {
  const a = spot(prev)
  let ball: [number, number] = a

  // nothing is happening at kickoff, half time or full time: the ball sits on
  // the centre spot and the players stand still
  const stopped =
    prev !== null && ['kickoff', 'half_time', 'full_time'].includes(prev.type)

  // while paused nothing moves at all, so the pitch itself shows the stoppage
  const frozen = pausedFor !== null || stopped

  // after a goal: back to the centre for the restart
  let restart = Date.now() < restartUntil
  const justScored = prev !== null && ['goal', 'own_goal', 'penalty_goal'].includes(prev.type)

  // The ball HOLDS where the moment being read out happened -- a corner stays
  // at the flag while the commentary says so -- and only then builds towards
  // the next attack. Before this it left for the next moment immediately, so
  // the picture never matched the words. (chat 39, from Ola's test)
  const HOLD = 0.45

  /** true while the ball is still sitting on the moment being read out */
  let holding = true

  if (next && nextAt > prevAt) {
    const b = spot(next)
    const t = clampN((now - prevAt) / (nextAt - prevAt), 0, 1)
    holding = t < HOLD
    if (justScored && t >= HOLD && t < 0.7) {
      // after a goal: everyone back to the centre for the restart
      ball = [MID_X, MID_Y]
      restart = true
    } else if (t < HOLD) {
      ball = a
    } else {
      /**
       * STRAIGHT THERE (chat 42). The ball used to detour via a random point
       * -- MID_Y plus or minus 100 -- on its way between two moments, so the
       * path it took meant nothing and changed every time. Managers said the
       * dots "don't simulate properly", and this was most of why: the only
       * part of the picture that is genuinely known, WHERE each moment
       * happened, was being joined up by invention.
       */
      const from: [number, number] = justScored ? [MID_X, MID_Y] : a
      const start = justScored ? 0.7 : HOLD
      const k = clampN((t - start) / (1 - start), 0, 1)
      ball = [lerp(from[0], b[0], k), lerp(from[1], b[1], k)]
    }
  }

  // No wobble. The ball sat jittering by a random 8px every 1.6 seconds even
  // when nothing at all was happening (chat 42).
  if (restart) ball = [MID_X, MID_Y]

  // The team stretches and squeezes rather than sliding as one block: the
  // keeper barely moves, defenders hold a line behind the ball, forwards push
  // beyond it, and each player drifts a little on his own.
  // (what used to be one shared `pull` and `drift` for everybody is now worked
  // out per player, from where HE is -- see placements)

  /**
   * How much each shirt follows the ball, by line: GK, DEF, MID, FWD.
   *
   * Dare, chat 41: "only the forwards get across the center, others stay
   * behind, although they move." He was right, and the numbers said why --
   * a defender followed at 0.22 of the ball's travel, which from his own
   * starting spot could not reach the halfway line however far the ball went.
   * Only the forwards, at 0.72, ever crossed.
   *
   * A real side moves up as a block and stretches, it does not leave its back
   * line rooted. The lines now travel far enough that defenders reach halfway
   * when their team is camped in the other half, and midfielders get well into
   * it -- while the keeper still stays home.
   */
  const FOLLOW_X = [0.12, 0.72, 0.88, 0.98]
  const FOLLOW_Y = [0.12, 0.26, 0.38, 0.44]

  /**
   * Where each shirt stands. Positions are worked out first and drawn second,
   * so the man nearest the ball can be found and ringed (chat 42).
   */
  function placements(home: boolean): { x: number; y: number; lag: number }[] {
    const shape = home ? homeShape : awayShape
    const spots = shapePositions(shape)
    const lineOfSpot = (i: number) => {
      if (i === 0) return 0
      if (i <= shape.def) return 1
      if (i <= shape.def + shape.mid) return 2
      return 3
    }
    return spots.map(([x, y], i) => {
      const line = lineOfSpot(i)
      const bx = home ? x : W - x
      // each player has his own small habits, steady for the whole match
      const own = seeded(i * 131 + (home ? 7 : 4001))
      // Each man has his own habits, but a narrower spread than before: at the
      // old width one defender could travel twice as far as the man beside him
      // and the back line lost its shape entirely (chat 41).
      const ownX = 0.85 + own() * 0.3
      const ownY = 0.8 + own() * 0.4
      // each player has his own pace, so the team never moves as one block
      const lag = 0.7 + own() * 0.3

      /**
       * A FIXED offset, not a moving one (chat 42).
       *
       * Every man used to carry a sine wave of 26px across and 22 down,
       * running the whole match whether the ball moved or not. Twenty-two dots
       * permanently wandering is why managers said the pitch "doesn't
       * simulate properly": most of the movement on screen had nothing to do
       * with the match. The offset stays -- it is what keeps a back four from
       * sitting in a dead straight line -- but it no longer changes, so a dot
       * now moves only when play moves.
       */
      const offX = (own() - 0.5) * 24
      const offY = (own() - 0.5) * 20
      /**
       * Nobody gets ahead of the ball except the forwards. Without this the
       * back line now travels far enough to end up in front of play, which
       * looks worse than not moving at all. A defender holds a line behind it,
       * a midfielder may get just past it, a forward runs beyond it. The
       * keeper is held in his own third whatever happens.
       */
      const AHEAD = [-150, -25, 45, 260]
      const forward = home ? 1 : -1
      /**
       * ...and each man holds his own line, not a shared one (chat 42).
       *
       * With a single limit per line, every defender whose own position would
       * have put him past it was pinned to EXACTLY the same x. Measured with
       * the ball deep in the home half, all four sat on one pixel column: a
       * dead flat bar, which is what Ola was describing. The clamp was
       * flattening the line even after the pull stopped doing it.
       */
      const limit = ball[0] + forward * (AHEAD[line] + (own() - 0.5) * 56)

      /**
       * EACH MAN ANSWERS THE BALL FROM WHERE HE IS (chat 42, Ola: "all dots as
       * defenders move in the same line, same midfielders, same attack").
       *
       * Every player used to be shifted by the same vector -- the ball's
       * distance from the centre spot -- scaled only by his line. Multiply one
       * vector by one number per line and a flat back four stays a flat back
       * four wherever it goes: the whole line slides as a bar.
       *
       * Now the pull is toward the ball from HIS OWN position, and how hard he
       * is pulled depends on how near he already is. The man the ball is
       * played at goes to meet it, the man on the far side tucks in a little
       * and holds his depth. That is both what a side actually does and what
       * bends the line, because two defenders at opposite ends of it are no
       * longer being sent the same distance in the same direction.
       */
      // At kickoff, half time, full time and through a pause nobody chases
      // anything: the side stands in its shape.
      const held = restart || frozen
      const toBallX = held ? 0 : ball[0] - bx
      const toBallY = held ? 0 : ball[1] - y
      const away = Math.hypot(toBallX, toBallY)
      /** 1 when the ball is on top of him, 0 when it is the length of the pitch away */
      const near = clampN(1 - away / 460, 0, 1)
      /**
       * How square the ball is to him. This is what BENDS a line rather than
       * sliding it: the defender the ball is in front of steps out to it,
       * while the one at the far post tucks in and holds his depth. Measured
       * off the sideways distance alone, because four defenders share a depth
       * and differ only in where they stand across the pitch -- so anything
       * measured on straight-line distance moves all four by nearly the same
       * amount and the bar stays a bar.
       */
      const square = clampN(1 - Math.abs(toBallY) / 240, 0, 1)
      const grabX = FOLLOW_X[line] * (0.25 + 1.05 * square) * ownX * lag
      const grabY = FOLLOW_Y[line] * (0.8 + 1.8 * near) * ownY * lag

      /**
       * Each man stops a little short of the touchline in his own place.
       * A shared edge of 16px was the last thing flattening a line: with the
       * ball in the far corner every defender ran past the limit, every one
       * was clamped to the same pixel, and the back four came out dead
       * straight again (chat 42).
       */
      const edge = 16 + Math.abs(offX)

      let px = bx + toBallX * grabX + offX
      px = home ? Math.min(px, limit) : Math.max(px, limit)
      px = clampN(px, edge, W - edge)

      const py = clampN(y + toBallY * grabY + offY, edge, H - edge)
      return { x: px, y: py, lag }
    })
  }

  const homeDots = placements(true)
  const awayDots = placements(false)

  /**
   * THE MAN ON THE BALL (chat 42). The commentary names someone every moment
   * and the pitch named nobody, so the words and the picture were two
   * separate things. The nearest shirt of the side the moment belongs to is
   * ringed while that moment is being read out.
   */
  const actingDots =
    frozen || restart || !prev?.team ? null : prev.team === 'home' ? homeDots : awayDots
  let onBall = -1
  if (actingDots && holding) {
    let best = Infinity
    actingDots.forEach((p, i) => {
      const d = (p.x - ball[0]) ** 2 + (p.y - ball[1]) ** 2
      if (d < best) {
        best = d
        onBall = i
      }
    })
  }

  function team(home: boolean) {
    const dots = home ? homeDots : awayDots
    const acting = actingDots === dots
    return dots.map((p, i) => (
      <g
        key={`${home ? 'h' : 'a'}${i}`}
        style={{
          transform: `translate(${p.x}px, ${p.y}px)`,
          // Crisper than it was. At 1.1-2.0s every dot was always mid-glide,
          // which read as drifting rather than moving (chat 42).
          transition: `transform ${(0.55 + p.lag * 0.45).toFixed(2)}s ease-out`,
        }}
      >
        {acting && i === onBall && (
          <circle r="17" fill="none" stroke="#FFFFFF" strokeWidth="2.5" opacity="0.85" />
        )}
        <circle r="11" fill={home ? homeColor : awayColor} stroke="#0B1712" strokeWidth="2.5" />
      </g>
    ))
  }

  return (
    <svg className="ce-pitch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The match, drawn from the live commentary">
      <rect x="0" y="0" width={W} height={H} fill="#2E7D3A" />
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} x={i * (W / 8)} y="0" width={W / 16} height={H} fill="#2A7335" />
      ))}
      <g fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="2">
        <rect x="6" y="6" width={W - 12} height={H - 12} />
        <line x1={MID_X} y1="6" x2={MID_X} y2={H - 6} />
        <circle cx={MID_X} cy={MID_Y} r="55" />
        <rect x="6" y={MID_Y - 110} width="100" height="220" />
        <rect x={W - 106} y={MID_Y - 110} width="100" height="220" />
        <rect x="6" y={MID_Y - 45} width="36" height="90" />
        <rect x={W - 42} y={MID_Y - 45} width="36" height="90" />
        <rect x="0" y={MID_Y - 30} width="6" height="60" />
        <rect x={W - 6} y={MID_Y - 30} width="6" height="60" />
      </g>
      {/*
        EVERYTHING THAT MOVES, mirrored in the second half so the sides change
        ends as they do in football (chat 41). The pitch itself is symmetrical,
        so only players, ball and the goal flash need turning round; the ticker
        and the stoppage card stay as they are so their text reads normally.
      */}
      <g transform={swapped ? `translate(${W} 0) scale(-1 1)` : undefined}>
      {/* the net flashes where the goal went in */}
      {scored && Date.now() < scored.at + 3000 && (
        <g className="ce-net">
          <rect
            x={scored.team === 'home' ? W - 42 : 6}
            y={MID_Y - 45}
            width="36"
            height="90"
            fill="#7CF2A8"
            opacity="0.55"
          />
          <circle
            cx={scored.team === 'home' ? W - 24 : 24}
            cy={MID_Y}
            r="30"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="3"
            className="ce-ripple"
          />
        </g>
      )}

      {/* Arrows showing which way each side attacks were tried here and taken
          out again (chat 42, Ola). The shape of the play says it. */}

      {team(true)}
      {team(false)}
      <g style={{ transform: `translate(${ball[0]}px, ${ball[1]}px)`, transition: 'transform 0.6s ease-out' }}>
        <circle r="7" fill="#FFFFFF" stroke="#0B1712" strokeWidth="2" />
      </g>
      </g>

      {/*
        WHAT JUST HAPPENED, ON THE PITCH (chat 42). Shown only while the ball
        is still sitting on the moment the commentary is reading out, so the
        words and the picture are the same event. Outside the mirrored group
        on purpose -- inside it the text would come out backwards at half
        time -- so the ball's position is flipped by hand instead.
      */}
      {holding && !frozen && !restart && prev?.player && SAYS[prev.type] && (
        <g
          transform={`translate(${clampN(swapped ? W - ball[0] : ball[0], 92, W - 92)}, ${clampN(ball[1] - 30, 20, H - 24)})`}
        >
          <rect x={-88} y={-15} width={176} height={26} rx={13} fill="#0B1712" opacity="0.82" />
          <text
            x={0}
            y={3}
            fill="#EDE7D9"
            fontSize="14"
            fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
            fontWeight="600"
            textAnchor="middle"
          >
            {`${prev.player} · ${SAYS[prev.type]}`}
          </text>
        </g>
      )}

      {/* the stoppage, shown on the pitch itself */}
      {pausedFor !== null && (
        <g>
          <rect x="0" y="0" width={W} height={H} fill="#0B1712" opacity="0.55" />
          <rect x={W / 2 - 165} y={MID_Y - 34} width="330" height="68" rx="4" fill="#0B1712" opacity="0.95" />
          <rect x={W / 2 - 165} y={MID_Y - 34} width="330" height="68" rx="4" fill="none" stroke="#E9A13B" strokeWidth="2" />
          <text
            x={W / 2}
            y={MID_Y - 6}
            fill="#E9A13B"
            fontSize="26"
            fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
            fontWeight="700"
            textAnchor="middle"
          >
            STOPPAGE
          </text>
          <text
            x={W / 2}
            y={MID_Y + 22}
            fill="#EDE7D9"
            fontSize="18"
            fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
            textAnchor="middle"
          >
            {`Play resumes in ${pausedFor}s`}
          </text>
        </g>
      )}

      {/* changes slide in on the side of the club making them */}
      {ticker.map((x, i) => {
        const left = x.ev.team === 'home'
        const y = H - 34 - i * 44
        return (
          <g key={`${x.at}-${i}`} className={left ? 'ce-tick from-left' : 'ce-tick from-right'}>
            <rect
              x={left ? 8 : W / 2 - 8}
              y={y - 20}
              width={W / 2}
              height="34"
              rx="3"
              fill="#0B1712"
              opacity="0.88"
            />
            <rect
              x={left ? 8 : W / 2 - 8}
              y={y - 20}
              width="5"
              height="34"
              fill={left ? homeColor : awayColor}
            />
            <text
              x={left ? 24 : W / 2 + 8}
              y={y}
              fill="#EDE7D9"
              fontSize="17"
              fontFamily="'Barlow Semi Condensed', system-ui, sans-serif"
              fontWeight="700"
            >
              {(x.ev.type === 'substitution' ? '\u21C5 ' : '\u2699 ') + x.ev.commentary}
            </text>
          </g>
        )
      })}
    </svg>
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
  margin: 0 0 2rem;
}

.ce-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
}
.ce-top .ce-mark { margin-bottom: 2rem; }

.ce-back {
  background: none;
  border: 0;
  padding: 0.2rem 0;
  color: var(--lamp);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.95rem;
  cursor: pointer;
}
.ce-back:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

/* his legs at a stoppage, and the line he stands in (chat 41) */
.ce-line {
  margin: 0.9rem 0 0.35rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.8rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
}

.ce-legs {
  display: block;
  height: 0.22rem;
  margin-top: 0.3rem;
  background: var(--rule);
  border-radius: 2px;
  overflow: hidden;
  max-width: 7rem;
}
.ce-legs i { display: block; height: 100%; border-radius: 2px; }
.ce-legs.fresh i  { background: #2E7D52; }
.ce-legs.tiring i { background: var(--lamp); }
.ce-legs.spent i  { background: #C0563E; }
.ce-legs.hurtbar i { background: #7A3B2E; }

/* positions and instructions during a match (chat 41) */
.ce-orders { margin: 0.9rem 0 0.4rem; }
.ce-orderlist { list-style: none; margin: 0; padding: 0; }
.ce-orderlist li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.4rem 0;
  border-bottom: 1px solid var(--rule);
}
.ce-oname {
  flex: 1;
  min-width: 0;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ce-orderlist select {
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 0.3rem 0.35rem;
  font: inherit;
  font-size: 0.9rem;
}
.ce-pushpick { display: inline-flex; gap: 0.25rem; }
.ce-pushpick button {
  width: 2.1rem;
  height: 2.1rem;
  background: var(--raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  color: var(--cream);
  font-size: 1rem;
  cursor: pointer;
}
.ce-pushpick button.on { background: var(--lamp); color: #14100A; border-color: var(--lamp); }
.ce-pushpick button:disabled:not(.on) { opacity: 0.5; cursor: default; }

.ce-frame.live { padding-top: 0.25rem; }
.ce-frame.live .ce-meta { margin-top: 0; }
.ce-frame.live .ce-score { padding-bottom: 0.85rem; margin-bottom: 0.85rem; }

.ce-meta {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  margin: 0 0 0.75rem;
}

.ce-score {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding-bottom: 1.25rem;
  border-bottom: 1px solid var(--rule);
  margin-bottom: 1.25rem;
}

.ce-side {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.3rem;
  line-height: 1.1;
}

.ce-side:last-child { text-align: right; }

.ce-side.mine { color: var(--lamp); }

.ce-nums {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 2.4rem;
  line-height: 1;
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.3rem;
}

.ce-nums em { font-style: normal; color: var(--muted); }

.ce-vs { font-size: 1.4rem; }

.ce-controls { margin-bottom: 1.75rem; }

.ce-ghost {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  background: transparent;
  color: var(--lamp);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.55rem 1rem;
  cursor: pointer;
}

.ce-ghost:focus-visible { outline: 2px solid var(--lamp); outline-offset: 2px; }

.ce-h2 {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
  color: var(--lamp);
  margin: 0 0 0.5rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--rule);
}

.ce-feed { list-style: none; margin: 0 0 2rem; padding: 0; }

.ce-feed li {
  display: flex;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--rule);
  line-height: 1.5;
}

.ce-min {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  width: 2.2rem;
  flex: none;
}

.ce-text { flex: 1; font-size: 0.95rem; }

.ce-feed li.t-goal,
.ce-feed li.t-own_goal,
.ce-feed li.t-penalty_goal { background: var(--raised); }

.ce-feed li.t-goal .ce-min,
.ce-feed li.t-own_goal .ce-min,
.ce-feed li.t-penalty_goal .ce-min { color: var(--lamp); }

.ce-feed li.t-goal .ce-text,
.ce-feed li.t-own_goal .ce-text,
.ce-feed li.t-penalty_goal .ce-text { font-weight: 500; }

.ce-feed li.t-kickoff .ce-text,
.ce-feed li.t-half_time .ce-text,
.ce-feed li.t-full_time .ce-text { color: var(--muted); }

.ce-stats { width: 100%; border-collapse: collapse; margin-bottom: 2rem; }

.ce-stats td, .ce-stats th {
  padding: 0.5rem 0.3rem;
  border-bottom: 1px solid var(--rule);
}

.ce-stats th {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 600;
  font-size: 0.9rem;
  color: var(--muted);
  text-align: center;
}

.ce-stats .num {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  width: 3rem;
}

.ce-stats td.num:first-child { text-align: left; }
.ce-stats td.num:last-child { text-align: right; }

.ce-lede { font-size: 0.95rem; color: var(--muted); margin: 0 0 1.5rem; }

.ce-note { margin: 1rem 0 0; font-size: 0.9rem; }

.ce-note a { color: var(--lamp); }
.ce-livebar {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-bottom: 1rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.1rem;
}

.ce-livetag {
  background: #C0392B;
  color: #fff;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  padding: 0.15rem 0.45rem;
  border-radius: 2px;
}

.ce-latest {
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  padding: 0.7rem 0.85rem;
  margin: 0 0 1.75rem;
  font-size: 0.95rem;
  line-height: 1.5;
}
.ce-controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }

.ce-speed {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.5rem 0.7rem;
  cursor: pointer;
}

.ce-speed.on { color: var(--lamp); border-color: var(--lamp); }

.ce-club {
  display: inline-block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.75rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0 0.35rem;
  margin-right: 0.45rem;
  vertical-align: 0.1em;
}

.ce-club.ours { color: var(--lamp); border-color: var(--lamp); }

.ce-feed li.ours { border-left: 2px solid var(--lamp); padding-left: 0.5rem; }

.ce-card {
  display: inline-block;
  width: 0.6rem;
  height: 0.85rem;
  border-radius: 1px;
  margin-right: 0.45rem;
  vertical-align: -0.05em;
}

.ce-card.yellow { background: #F2C12E; }
.ce-card.red { background: #D93A2B; }

@keyframes ce-goal-in {
  0% { transform: translate(-50%, -50%) scale(0.6); opacity: 0; }
  15% { transform: translate(-50%, -50%) scale(1.08); opacity: 1; }
  25% { transform: translate(-50%, -50%) scale(1); }
  85% { opacity: 1; }
  100% { opacity: 0; }
}

@keyframes ce-goal-pulse {
  0%, 100% { background: #1E8E4E; }
  50% { background: #2DBE6C; }
}

.ce-goal {
  position: fixed;
  left: 50%;
  top: 40%;
  z-index: 50;
  transform: translate(-50%, -50%);
  min-width: 16rem;
  max-width: 90vw;
  text-align: center;
  padding: 1.25rem 1.5rem;
  border-radius: 4px;
  background: #1E8E4E;
  color: #fff;
  box-shadow: 0 0 0 4px rgba(46, 190, 108, 0.35);
  animation: ce-goal-in 3.5s ease-out forwards, ce-goal-pulse 0.5s ease-in-out 6;
  pointer-events: none;
}

.ce-goal strong {
  display: block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 3rem;
  letter-spacing: 0.04em;
  line-height: 1;
}

.ce-goal span { display: block; margin-top: 0.4rem; font-size: 1rem; }

@media (prefers-reduced-motion: reduce) {
  .ce-goal { animation: none; }
}
.ce-pitch {
  display: block;
  width: 100%;
  height: auto;
  border-radius: 4px;
  margin: 0 0 1rem;
}

.ce-all { margin: 0 0 1.25rem; }
.ce-recent { margin: 0 0 1rem; }

.ce-recent li:first-child { background: var(--raised); }
.ce-sound {
  margin-left: auto;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.3rem 0.6rem;
  cursor: pointer;
}

.ce-sound.on { color: var(--lamp); border-color: var(--lamp); }

.ce-after { margin: 0 0 1.5rem; }

.ce-places { display: flex; flex-direction: column; gap: 0.35rem; margin: 0 0 0.75rem; }

.ce-place {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--rule);
  border-radius: 2px;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
}

.ce-place.ours { border-color: var(--lamp); }

.ce-place-name { flex: 1; font-weight: 700; }

.ce-place b { font-size: 1.2rem; }

.ce-place-pts { color: var(--muted); font-weight: 600; min-width: 3.5rem; text-align: right; }

.ce-earned {
  margin: 0;
  padding: 0.6rem 0.8rem;
  background: var(--raised);
  border-left: 2px solid #2E7D52;
  font-weight: 500;
}
.ce-bench { margin: 0 0 1.5rem; }

/* the half-time talk, inside the stoppage panel (chat 42) */
.ce-htalk {
  margin: 0 0 0.7rem;
  padding-bottom: 0.7rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}

.ce-htalkread {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  margin: 0 0 0.45rem;
}

.ce-htalkread b { font-size: 0.9rem; }
.ce-htalkread span { font-size: 0.74rem; opacity: 0.65; }

.ce-pausebar {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 0.6rem 0.8rem;
  margin-bottom: 0.75rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1.1rem;
}

.ce-pausebar span { color: var(--lamp); font-weight: 700; }

.ce-tacticrow { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0 0 1rem; }
@keyframes ce-net-flash {
  0%, 100% { opacity: 0; }
  20%, 60% { opacity: 0.6; }
}

@keyframes ce-ripple {
  0% { transform: scale(0.2); opacity: 0.9; }
  100% { transform: scale(1.8); opacity: 0; }
}

.ce-net rect { animation: ce-net-flash 0.45s ease-in-out 5; }

.ce-ripple { transform-box: fill-box; transform-origin: center; animation: ce-ripple 1.2s ease-out 2; }

@keyframes ce-tick-left {
  0% { transform: translateX(-110%); opacity: 0; }
  12%, 80% { transform: translateX(0); opacity: 1; }
  100% { transform: translateX(-110%); opacity: 0; }
}

@keyframes ce-tick-right {
  0% { transform: translateX(110%); opacity: 0; }
  12%, 80% { transform: translateX(0); opacity: 1; }
  100% { transform: translateX(110%); opacity: 0; }
}

.ce-tick.from-left { animation: ce-tick-left 5s ease-in-out forwards; }
.ce-tick.from-right { animation: ce-tick-right 5s ease-in-out forwards; }

@media (prefers-reduced-motion: reduce) {
  .ce-net rect, .ce-ripple, .ce-tick { animation: none; }
}
.ce-donebar {
  position: sticky;
  bottom: 0;
  padding: 0.75rem 0 0.25rem;
  background: linear-gradient(to bottom, rgba(11,23,18,0), var(--pitch) 45%);
}

.ce-donebar .ce-go { margin: 0; }
.ce-choices {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0.6rem;
  margin: 0 0 1.25rem;
}

.ce-choice {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  text-transform: capitalize;
  padding: 0.85rem 0.6rem;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 3px;
  cursor: pointer;
}

.ce-choice.on {
  background: var(--lamp);
  color: #14100A;
  border-color: var(--lamp);
}

.ce-choice:disabled:not(.on) { opacity: 0.45; cursor: default; }

.ce-choice.wide { grid-column: 1 / -1; width: 100%; }

.ce-choice.done {
  width: 100%;
  background: var(--lamp);
  color: #14100A;
  border-color: var(--lamp);
  font-size: 1.15rem;
  padding: 1rem;
}

.ce-choice.done:disabled { opacity: 0.55; }
.ce-dugout { margin: 0 0 0.75rem; }

.ce-tactics4 {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.4rem;
  margin: 0 0 0.6rem;
}

.ce-pill {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  text-transform: capitalize;
  padding: 0.55rem 0.3rem;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 3px;
  cursor: pointer;
}

.ce-pill.on { background: var(--lamp); color: #14100A; border-color: var(--lamp); }

.ce-pill:disabled:not(.on) { opacity: 0.45; cursor: default; }

.ce-pill.wide { width: 100%; margin: 0 0 0.75rem; font-size: 0.9rem; }
/* the pitch: short enough that the action and the controls fit one screen */
.ce-pitch { max-height: 40vh; }

.ce-sub {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--muted);
  margin: 1rem 0 0.4rem;
}

.ce-players { list-style: none; margin: 0; padding: 0; }

.ce-p {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 0.5rem;
  background: transparent;
  color: var(--cream);
  border: 0;
  border-bottom: 1px solid var(--rule);
  border-left: 2px solid transparent;
  text-align: left;
  font-family: inherit;
  cursor: pointer;
}

.ce-p.on { background: var(--raised); border-left-color: var(--lamp); }

.ce-p:disabled { opacity: 0.4; cursor: default; }

.ce-p-pos {
  flex: none;
  width: 2.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--muted);
  border: 1px solid var(--rule);
  border-radius: 2px;
  padding: 0.1rem 0;
  text-align: center;
}

.ce-p.on .ce-p-pos { color: var(--lamp); border-color: var(--lamp); }

.ce-p-name {
  flex: 1;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.05rem;
  /* the name sits above his legs now (chat 41) */
  display: block;
  min-width: 0;
}

.ce-p-rate {
  flex: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
}

.ce-swapbox {
  background: var(--raised);
  border: 1px solid var(--lamp);
  border-radius: 3px;
  padding: 0.7rem;
  margin: 0 0 1rem;
}

.ce-swaprow {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.3rem 0;
}

.ce-arrow {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1.2rem;
  width: 1rem;
  text-align: center;
}

.ce-arrow.off { color: #D4674A; }
.ce-arrow.on { color: #2E7D52; }

.ce-swapactions { display: flex; gap: 0.5rem; margin-top: 0.6rem; }

.ce-swapactions .ce-pill { flex: 1; }

/*
  THE SWAP COMES TO THE THUMB (chat 42, Ola: "during the live match and you try
  to make subs, you still have to scroll up to click Swap"). Picking the man
  coming on means scrolling down to the substitutes, and the box with both
  names and the button stayed at the top of the panel -- during a 30-second
  pause, with the match waiting. Same fix as the squad page, different screen.

  Three things share the foot of the screen while a pause is running, so they
  stack: the menu, then "Done -- restart play", then the swap box.
*/
.ce-donebar {
  bottom: calc(4.6rem + env(safe-area-inset-bottom, 0px));
}

.ce-swapbox {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  bottom: calc(8.6rem + env(safe-area-inset-bottom, 0px));
  z-index: 9;
  width: min(100% - 2.5rem, 27.5rem);
  margin: 0;
  border-radius: 16px;
  box-shadow: 0 0.75rem 2rem rgba(0, 0, 0, 0.6);
}

/* so the last substitute can be scrolled clear of all of it */
.ce-bench { padding-bottom: 8rem; }
/* a tighter live screen, so the pitch, the action and the controls all fit */
.ce-frame { padding-bottom: 0.5rem; }

.ce-livebar { margin-bottom: 0.6rem; }

.ce-recent { margin: 0.5rem 0 0.75rem; }

.ce-recent li { padding: 0.5rem 0; }

.ce-bench { margin-bottom: 1rem; }

.ce-bench .ce-note { margin-bottom: 0.6rem; }
.ce-tactics4.six { grid-template-columns: repeat(3, 1fr); }
.ce-shapepick {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin: 0 0 0.6rem;
}

.ce-shapepick span {
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 0.9rem;
  color: var(--muted);
}

.ce-shapepick select {
  flex: 1;
  background: var(--raised);
  color: var(--cream);
  border: 1px solid var(--rule);
  border-radius: 3px;
  padding: 0.5rem 0.6rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-weight: 700;
  font-size: 1rem;
}
/* the page must never be wider than the screen: a long <option> used to
   stretch the select, which pushed the whole match page sideways */
.ce-page { overflow-x: hidden; }

.ce-shapepick { min-width: 0; }

.ce-shapepick select { width: 100%; min-width: 0; max-width: 100%; }

.ce-warn {
  margin: 0 0 0.75rem;
  padding: 0.55rem 0.7rem;
  background: var(--raised);
  border-left: 2px solid var(--lamp);
  font-size: 0.88rem;
  line-height: 1.45;
  color: var(--cream);
}
`
