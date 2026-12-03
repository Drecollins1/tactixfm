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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import PendingChanges from './PendingChanges'
import TacticalPitch, {
  legsClass, type Placing, type Proposal, type SubOffOn, type ArrangeMode,
} from './TacticalPitch'
import { bestFit, effectiveRating, type Candidate } from '../../../lib/arrangeXi'
import { bringOnFromBench, sendBackToBench } from '../../../lib/manualSub'
import { readBookings, bookingOf } from '../../../lib/bookings'
import { CardMark } from './CardMark'
import { LABEL, allowedFor } from '../../../lib/instructions'
import { supabase } from '../../../lib/supabase'
import { kickoffText } from '../../../lib/matchClock'
import { useDeviceZone } from '../../../lib/useDeviceZone'
import { useManager } from '../../../lib/useManager'
import PitchStage from './PitchStage'
import BoardLinks from './BoardLinks'
import { type Advert, type SlotId } from '../../../lib/pitchAds'
import { weatherFor, WEATHERS, type Weather } from '../../../lib/pitchWeather'
import EnableAlerts from '../../../components/EnableAlerts'
import type { Sequence } from '../../../lib/engine/narrative'
import {
  mayAdd, describe, revalidate, MAX_SUBS, type Planned, type Outcome,
} from '../../../lib/subQueue'
import { SubPicker, SwapBox, SubPlanner, PlanOutcome } from '../../../components/SubPlanner'
import { css } from './matchCss'
import { landscapeCss } from './landscapeCss'

const TICK_MS = 5000

/**
 * HOW LONG A PASSAGE ACTUALLY TAKES (chat 45).
 *
 * A replay used to give every moment the same five seconds. The
 * passages are not the same length -- across round 8: shortest 2.5 s,
 * median 7.3 s, longest 20.7 s -- so 62 of 72 were squeezed, sixteen of
 * them by more than double, and four were cut off by the renderer's
 * step guard before they finished. The men therefore changed speed at
 * every commentary line, from life pace to four times it and back,
 * which is what reads as a skip.
 *
 * /replay has always paced each passage by its own length, and it does
 * not skip. This is the same arithmetic.
 */
const lengthOf = (e: MatchEvent | null | undefined) => {
  const secs = e?.sequence?.actions.reduce((s, a) => s + a.seconds, 0) ?? 0
  return secs > 0 ? secs * 1000 : TICK_MS
}

/**
 * The shortest a passage can be and still be read. Below this a manager
 * sees a flicker rather than a move, so under pressure we would rather
 * skip a moment than show an unreadable one.
 */
const FLOOR_MS = 600

/**
 * WHAT MAY NEVER BE SKIPPED, however far behind the queue falls.
 *
 * Anything that changes the scoreline or the eleven: every kind of
 * goal, both penalties, both cards, and the whistles that structure the
 * match. A manager missing his own goal on the pitch is worse than any
 * stutter, so these are drawn even if the queue has to stay behind to
 * do it. Everything else -- an attack, a tackle, a foul, a corner, an
 * offside, a shot that came to nothing -- may be dropped.
 */
const NEVER_SKIP = new Set([
  'goal', 'own_goal', 'penalty_goal', 'penalty_missed',
  'yellow_card', 'red_card', 'kickoff', 'half_time', 'full_time',
  'substitution',
])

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
  /** the account, when the server has authorised Stage 2 for this viewer */
  sequence?: Sequence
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
  /** changes confirmed and not yet made, from the match row (chat 92) */
  queue?: { subs?: { off: string; on: string; slot?: string | null }[]; formation?: string | null }
  /** the club's standing choice, which a mid-match shape never changes */
  savedFormation?: string | null
  /** what the engine is actually playing, derived from the men on the pitch */
  playingNow?: string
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
  /** and what he does with the ball in front of him, if his slot allows one (chat 95) */
  instruction?: string | null
}

/** The slots of each line, left to right, for moving a man during a match (chat 41). */
const LINE_SLOTS: Record<string, string[]> = {
  Defence: ['LWB', 'LB', 'CB', 'RB', 'RWB'],
  Midfield: ['LM', 'CDM', 'CM', 'CAM', 'RM'],
  Attack: ['LW', 'ST', 'CF', 'RW'],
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

/**
 * The kick-off line comes from lib/matchClock.ts now (chat 88): the same
 * Lagos time, labelled WAT, with the manager's own clock beside it when his
 * device reads differently.
 */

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
  /** the manager's own clock, once the page is alive; null on the server (chat 88) */
  const zone = useDeviceZone()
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
  /** what each side was told to do, so the pitch can show the tactic (chat 43) */
  /** who is on the pitch, so the renderer can draw the account by name (chat 44) */
  /**
   * THE SERVER SAYS whether this viewer plays the account. The URL only
   * ASKS; /api/match decides, against the authorised manager and the named
   * pilot fixture, and a reload without the parameter turns it off at once.
   */
  const [stage2, setStage2] = useState(false)
  const [homeLineup, setHomeLineup] = useState<{ name: string; position: string }[]>([])
  const [awayLineup, setAwayLineup] = useState<{ name: string; position: string }[]>([])
  const [homeTactic, setHomeTactic] = useState<string | null>(null)
  const [awayTactic, setAwayTactic] = useState<string | null>(null)
  const [awayShape, setAwayShape] = useState({ def: 4, mid: 4, fwd: 2 })
  /** the side panel while live: the dugout, or every word of the commentary */
  const [panel, setPanel] = useState<'dugout' | 'feed'>('dugout')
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
  /**
   * THE TACTICAL PITCH (chat 92, phase 3), open or shut.
   *
   * It sits beside the animated pitch rather than replacing it: that one
   * shows the football, this one shows the side. Ola's seventh condition
   * was that the animated view, the pinned head, the commentary and the
   * Done bar all stay exactly as they are, so nothing above this line
   * changed to make room for it.
   */
  const [showPitch, setShowPitch] = useState(false)
  /**
   * The pending-changes panel, open or shut (chat 93). It shuts itself when a
   * formation is confirmed, because at that moment it is reporting something
   * that has already happened. Nothing is sent when it shuts: substitutions
   * waiting on the match row are untouched, and the one-line summary says how
   * many there are.
   */
  const [pendOpen, setPendOpen] = useState(true)
  /** the shape being considered, with everybody's place in it. Not saved. */
  const [proposal, setProposal] = useState<Proposal | null>(null)
  /** the first man of a swap, while the manager adjusts the proposal */
  const [adjust, setAdjust] = useState<string | null>(null)
  /** which way the next proposal is arrived at (chat 92) */
  const [mode, setMode] = useState<ArrangeMode>('auto')
  const [pickedOff, setPickedOff] = useState<string | null>(null)
  const [pickedOn, setPickedOn] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  /**
   * CHANGES DECIDED EARLY, MADE AT THE WHISTLE (chat 81).
   *
   * The break is thirty seconds and a substitution costs three taps and a
   * round trip, so in 505 matches with a manager only 27 ever contained one
   * and nobody has made more than two of a possible five. The thinking moves
   * to the first half, where there is time for it; the doing stays exactly
   * where it was.
   *
   * The plan lives HERE, in the page, and nowhere else. That is the whole
   * reason this needed no migration and cannot affect a match nobody is
   * watching -- and it is also its one real limitation, which the screen
   * says out loud: close this page and the plan goes with it.
   */
  const [plan, setPlan] = useState<Planned[]>([])
  const [planNote, setPlanNote] = useState<string | null>(null)
  const [planResults, setPlanResults] = useState<Outcome[] | null>(null)
  const [firing, setFiring] = useState(false)
  /** the pause a plan has already been fired into, so it fires once */
  const firedFor = useRef<string | null>(null)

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

  /**
   * The boards round the pitch (chat 43). Asked for ONCE, when the page opens,
   * not with the two-second match poll -- otherwise one person watching one
   * half would count a sponsor forty-five impressions.
   */
  /**
   * THE WEATHER OVER THIS FIXTURE — presentation only.
   *
   * Derived from the fixture's own id and its round, so it is the same every
   * time this match is opened: a refresh mid-game, a replay next week, two
   * managers on different phones. Nothing stores it and nothing reads it
   * except the drawing, so it cannot touch the simulation or the result.
   *
   * `?weather=sunny|cloudy|rain|harmattan` overrides it for review, IN
   * DEVELOPMENT ONLY -- gated exactly as ?sampleads=1 is below, and for the
   * same reason. `process.env.NODE_ENV` is replaced by a literal at build
   * time, so in a production build the block below reads `if (false)` and the
   * bundler drops it: the parameter does nothing on the live site because the
   * code that reads it is not in the chunk. Checked by grepping the build
   * output, not assumed.
   *
   * It is a review switch for one browser on one page. Even in development it
   * changes only what is drawn -- the fixture's actual condition is whatever
   * weatherFor says, and that is what every other screen shows.
   */
  const weather: Weather = useMemo(() => {
    if (process.env.NODE_ENV !== 'production') {
      if (typeof window !== 'undefined') {
        const want = new URLSearchParams(window.location.search).get('weather')
        if ((WEATHERS as readonly string[]).includes(want ?? '')) return want as Weather
      }
    }
    /*
     * THE KICKOFF IS PART OF THE QUESTION NOW. Fixtures that kicked off
     * before lib/pitchWeather's EXPANDED_FROM keep the two-condition weather
     * they were played in; the kickoff is what tells them apart, so it has to
     * be passed here as well as on the dashboard. Until the match row has
     * loaded it is null, which is read as "old" -- the safe direction, and
     * nothing is drawn before then anyway.
     */
    return weatherFor(matchId, round, kickoff)
  }, [matchId, round, kickoff])

  const [adverts, setAdverts] = useState<Advert[]>([])
  useEffect(() => {
    let gone = false
    /*
      TWELVE, NOT SIX. There are six faces now, and each of them holds a
      playlist rather than one advert -- six adverts cannot fill six boards
      and still leave anything to take turns with.

      WHAT THIS DOES TO IMPRESSIONS, said plainly because it is a real
      change and nobody should find it in a report. The unit is untouched:
      one advert served to one person opening one match is one impression.
      But up to twelve adverts are now served per viewing instead of up to
      six, so up to twelve rows get their +1 instead of six, and a given
      advert will be credited more often than it was.

      It also changes what `weight` does while there are twelve or fewer
      live adverts: the function takes up to twelve, so every eligible
      advert is served every time and weight only decides the ORDER they
      come back in -- which is the order they are dealt onto boards, so it
      still decides who gets the far board. Weight goes back to deciding
      WHETHER an advert is served at all as soon as there are more than
      twelve live. Twelve is also the function's own hard ceiling (047), so
      this is the most the boards can ever ask for.
    */
    fetch('/api/adverts?count=12')
      .then((r) => r.json())
      .then((b) => {
        if (!gone && b?.ok) setAdverts(b.adverts ?? [])
      })
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [])

  /**
   * ?sampleads=1 — THE SAMPLE ADVERTISERS, ON THIS SCREEN, IN DEVELOPMENT ONLY.
   *
   * The rotation and the advert panel cannot honestly be judged on a harness.
   * They have to be driven here, with the real 1x/2x/4x controls and a real
   * simulation underneath, and `public.adverts` has no column for artwork or a
   * destination yet (ADVERT-SCHEMA-PROPOSAL.md) -- so there is nothing in the
   * database that can make a board tappable to try it with.
   *
   * IT CANNOT EXIST IN A PRODUCTION BUILD. `process.env.NODE_ENV` is replaced
   * by a literal at build time, so in production this reads `if (true) return`
   * and the import below it is unreachable code that the bundler drops. The
   * sample advertisers are never in a production chunk and this branch is
   * never in a production browser -- which is checked by grepping the build
   * output, not assumed.
   */
  const [sampleAds, setSampleAds] = useState<Partial<Record<SlotId, Advert[]>> | undefined>(undefined)
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return
    if (!new URLSearchParams(window.location.search).has('sampleads')) return
    let gone = false
    import('../../../lib/devSampleAds')
      .then((m) => { if (!gone) setSampleAds(m.samplePlaylists()) })
      .catch(() => {})
    return () => { gone = true }
  }, [])

  const [stats, setStats] = useState<{ home: SideStats; away: SideStats } | null>(null)

  const [now, setNow] = useState<number>(Date.now())

  // replay of a finished match: how many events are on screen, null = all
  const [revealed, setRevealed] = useState<number | null>(null)
  const [speed, setSpeed] = useState(1)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /**
   * WHEN THE REPLAY LAST REVEALED A MOMENT, and it must be stamped in the
   * SAME render as the moment itself (chat 45).
   *
   * This used to be a useEffect on [revealed], which runs one render
   * LATE. For that one frame the pitch had the new moment but the old
   * window, so `through` -- (now - prevAt) / (nextAt - prevAt) -- was
   * already past 1, the whole of the new passage was stepped in a
   * single frame, and twenty-two men crossed the pitch between two
   * frames. A jump at every event boundary, in replays only; a live
   * match takes its window from the server clock and never lagged.
   *
   * So it is stamped alongside setRevealed, in the same batch.
   */
  /** when the moment the pitch is playing reached it, on the server clock */
  const [arrival, setArrival] = useState<{ key: string; at: number }>({ key: '', at: 0 })
  /** how far through the queue of arrived moments the pitch has got */
  const [cursor, setCursor] = useState(-1)
  const [revealAt, setRevealAt] = useState(0)

  /**
   * STAMPED ON THE SAME CLOCK THE PITCH READS (chat 45).
   *
   * PitchStage works in server time: it is handed `now`, which is
   * Date.now() + the server offset, and ticks on from there. revealAt
   * was plain Date.now(), so prevAt and nowAt sat on clocks a whole
   * skew apart and every passage began at
   *
   *     through = skew / window
   *
   * rather than at 0. A phone three seconds off the server therefore
   * started each passage 40% of the way in -- a skip at every single
   * commentary change, its size set by how wrong the device clock is.
   * /replay never showed it because it runs one clock for both.
   */
  const stamp = () => setRevealAt(Date.now() + offset.current)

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

      const wants =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('stage2') === '1'
      const res = await fetch(
        `/api/match?id=${encodeURIComponent(matchId)}${wants ? '&stage2=1' : ''}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      })
      const body = await res.json()

      if (!body.ok) {
        setError(body.error ?? 'Could not load the match.')
        return
      }

      setStage2(body.stage2 === true)
      offset.current = Number(body.serverNow) - Date.now()
      const m = body.match

      setHomeId(m.homeId)
      setAwayId(m.awayId)
      setHomeName(m.homeName)
      setAwayName(m.awayName)
      setHomeKit(m.homeKit)
      setAwayKit(m.awayKit)
      setHomeTactic(m.homeTactic ?? null)
      setAwayTactic(m.awayTactic ?? null)
      if (Array.isArray(m.homeLineup)) setHomeLineup(m.homeLineup)
      if (Array.isArray(m.awayLineup)) setAwayLineup(m.awayLineup)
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
      /**
       * WHEN THE MOMENT ARRIVED, stamped here rather than inferred later
       * (chat 45).
       *
       * A live passage used to be timed from its NOMINAL minute --
       * kickoff + minute x 4000 -- but moments reach the client by a
       * two-second poll, seconds after the minute they belong to. So by
       * the time the pitch had a passage to play, most or all of its
       * window had already gone, `through` started near 1, and the whole
       * move landed in one frame. That is the jumping, every event.
       *
       * Stamped in the handler, not in an effect, so it lands in the same
       * React batch as the events themselves -- an effect would be one
       * render late, which is the fault this page already had once.
       * On the server's clock, because that is the clock the pitch reads.
       */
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
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  function runReplay(from: number, pace: number) {
    if (timer.current) clearTimeout(timer.current)
    stamp()
    setRevealed(from)
    /**
     * Each moment is held for as long as its own passage takes, so the
     * football runs at one speed the whole way through instead of
     * changing pace at every commentary line.
     */
    const schedule = (n: number) => {
      timer.current = setTimeout(() => {
        // the stamp and the moment go into the same batch, so the pitch
        // never has a new passage with the previous passage's window
        stamp()
        const next = n + 1
        if (next >= events.length) {
          setRevealed(null) // finished: show everything
          return
        }
        setRevealed(next)
        schedule(next)
      }, lengthOf(events[n]) / pace)
    }
    schedule(from)
  }

  /**
   * It returns whether the server accepted it, so a caller that wants to
   * SAY something afterwards can tell the difference between "done" and
   * "refused" -- and never writes a cheerful line over a refusal, which
   * act() has already put in the one notice line.
   */
  async function act(payload: Record<string, unknown>): Promise<boolean> {
    setWorking(true)
    setNotice(null)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) {
        setNotice('Your session has expired. Sign in again.')
        return false
      }
      const res = await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: matchId, ...payload }),
      })
      const body = await res.json()
      /**
       * A CHANGE THAT LANDED AND WAS NOT ANNOUNCED (16 November 2026).
       *
       * The server used to report that as a failure, which is what sent a
       * manager back to make a substitution he had already made. It now
       * reports the change, with a sentence saying what was lost -- and that
       * sentence belongs on his screen, because the other side was not told.
       */
      if (!body.ok) setNotice(body.error ?? 'That did not work.')
      else if (body.warning) setNotice(String(body.warning))
      await load()
      return Boolean(body.ok)
    } catch {
      setNotice('Could not reach the server. Check your connection.')
      return false
    } finally {
      setWorking(false)
    }
  }

  /**
   * ASK WHERE EVERYONE WOULD STAND (chat 92, phase 3).
   *
   * Read-only on the server: it writes nothing and announces nothing, so a
   * manager may look at all seven shapes and pick none of them. The answer
   * becomes the PROPOSAL on screen, which he can adjust before confirming.
   */
  async function propose(formation: string) {
    setWorking(true)
    setNotice(null)
    setAdjust(null)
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
        body: JSON.stringify({ id: matchId, action: 'arrange', formation }),
      })
      const body = await res.json()
      if (!body.ok) {
        setNotice(body.error ?? 'That did not work.')
        return
      }
      setProposal({
        formation: body.formation as string,
        playingNow: body.playingNow as string,
        mode: 'manual',
        subs: [],
        placings: (body.placings ?? []) as Placing[],
      })
    } catch {
      setNotice('Could not reach the server. Check your connection.')
    } finally {
      setWorking(false)
    }
  }

  /**
   * Swap two men's places in the proposal.
   *
   * Ola's decision: auto-arrange proposes, the manager adjusts. Two taps --
   * one man, then the man he should change places with -- because dragging
   * is not a thing to ask of somebody watching a match on a phone. Nothing
   * is sent: this edits the proposal in the browser, and the server checks
   * the whole arrangement when it is confirmed.
   */
  function swapInProposal(id: string) {
    if (!proposal) return
    if (!adjust) { setAdjust(id); return }
    if (adjust === id) { setAdjust(null); return }
    const a = proposal.placings.find((p) => p.id === adjust)
    const b = proposal.placings.find((p) => p.id === id)
    if (!a || !b) { setAdjust(null); return }
    setProposal({
      ...proposal,
      placings: proposal.placings.map((p) =>
        p.id === a.id ? { ...p, to: b.to, moved: p.from !== b.to }
          : p.id === b.id ? { ...p, to: a.to, moved: p.from !== a.to }
            : p),
    })
    setAdjust(null)
  }

  /**
   * BRING A SUBSTITUTE ON BY HAND (Ola, 10 November).
   *
   * The second half of the two-tap gesture the pitch already has: a man in
   * the proposed eleven is picked, and this is the bench tap that puts
   * somebody else in his place. Tapping a man who is ALREADY coming on sends
   * him back instead, which is how a single choice is undone without
   * throwing the whole proposal away.
   *
   * It edits the draft and nothing else. The substitution itself is still
   * queued by Confirm and still made at the next eligible stoppage by the
   * machinery that was already there -- this changes who, never when.
   */
  function benchPick(id: string) {
    if (!proposal) return
    const man = squad.find((p) => p.id === id)
    if (!man) return

    /**
     * He may already be coming on, because auto-pick's proposal reaches the
     * bench too. With a man picked in the eleven, the tap means "put him
     * HERE instead" and he is moved; with nobody picked, it means "I don't
     * want this change" and he goes back to the bench.
     */
    const coming = proposal.subs.find((s) => s.onId === id)
    const wasOn = coming ? squad.find((p) => p.id === coming.offId) : null
    const asReturn = wasOn
      ? {
        id: wasOn.id, name: wasOn.name, position: wasOn.position,
        rating: wasOn.overall_rating,
        freshness: typeof wasOn.freshness === 'number' ? wasOn.freshness : 100,
        plays: wasOn.plays ?? null,
      }
      : undefined

    if (coming && !adjust) {
      if (!asReturn) return
      const back = sendBackToBench(proposal, id, asReturn)
      if (!back.ok) { setNotice(back.why); return }
      setNotice(null)
      setProposal({ ...proposal, mode: 'manual', placings: back.placings, subs: back.subs })
      setAdjust(null)
      return
    }

    if (!adjust) {
      setNotice('Tap the man he should replace first.')
      return
    }
    /** the five, less those already made and already waiting at the break */
    const left = Math.max(0, (control?.subsLeft ?? 0) - plan.length)
    const done = bringOnFromBench(proposal, adjust, {
      id: man.id, name: man.name, position: man.position,
      rating: man.overall_rating,
      freshness: typeof man.freshness === 'number' ? man.freshness : 100,
      injured: (man.injured_for ?? 0) > 0,
    }, left, asReturn)
    if (!done.ok) { setNotice(done.why); return }
    setNotice(null)
    setProposal({ ...proposal, mode: 'manual', placings: done.placings, subs: done.subs })
    setAdjust(null)
  }

  /**
   * AUTO-PICK BEST FIT (chat 92), worked out here rather than asked for.
   *
   * It needs the bench, every man's rating and every man's legs, and the
   * page already holds all three in `squad`. lib/arrangeXi is pure, so the
   * proposal is the same answer the server would give -- and the server
   * still checks the arrangement when it is confirmed, which is the only
   * place a decision actually counts.
   */
  function proposeAuto(formation: string) {
    setNotice(null)
    setAdjust(null)
    const asCandidate = (p: Squad, onBench: boolean): Candidate => ({
      id: p.id, name: p.name, position: p.position, plays: p.plays ?? null,
      rating: p.overall_rating,
      freshness: typeof p.freshness === 'number' ? p.freshness : 100,
      injured: (p.injured_for ?? 0) > 0,
      onBench,
    })
    const left = Math.max(0, (control?.subsLeft ?? 0) - plan.length)
    const fit = bestFit(
      onPitch.map((p) => asCandidate(p, false)),
      onBench.map((p) => asCandidate(p, true)),
      formation,
      left,
    )
    const named = new Map(squad.map((p) => [p.id, p]))
    setProposal({
      formation,
      playingNow: control?.playingNow ?? control?.formation ?? formation,
      mode: 'auto',
      placings: fit.chosen.map((c): Placing => {
        const was = named.get(c.id)
        const from = c.onBench ? 'bench' : (was?.plays ?? c.position)
        return {
          id: c.id, name: c.name, position: c.position, from, to: c.slot,
          moved: from !== c.slot,
          lineGap: 0,
          fit: c.rating === 0 ? 1 : c.effective / c.rating,
          note: c.position === c.slot ? null
            : `A ${c.position} playing ${c.slot}.`
              + (c.effective !== c.rating
                ? ` He gives about ${Math.round((1 - c.effective / c.rating) * 100)}% less there.`
                : ''),
          rating: c.rating,
          effective: c.effective,
          freshness: typeof named.get(c.id)?.freshness === 'number'
            ? (named.get(c.id)!.freshness as number) : 100,
        }
      }),
      subs: fit.subs.map((x): SubOffOn => ({
        offId: x.offId, offName: x.offName,
        offRating: named.get(x.offId)?.overall_rating ?? 0,
        onId: x.onId, onName: x.onName,
        onRating: named.get(x.onId)?.overall_rating ?? 0,
        slot: x.slot,
      })),
    })
  }

  /**
   * Confirm the proposal.
   *
   * A proposal that wants changes is TWO things happening at different
   * times. The SHAPE goes on now, for the men who are out there, through
   * the route that already checks it. The SUBSTITUTIONS go into the plan
   * that already exists and are made at the break -- Ola: "never silently
   * use a substitution", and "prepare them for the future queued-
   * substitution workflow rather than executing them immediately".
   *
   * So what is sent to the server is always an arrangement the CURRENT
   * eleven can stand in, and the side is never left counting to a shape
   * it has not got yet.
   */
  async function confirmProposal() {
    if (!proposal) return

    /**
     * A PROPOSAL THAT NEEDS MEN OFF THE BENCH GOES TO THE SERVER'S QUEUE
     * (chat 92, phase 5), shape and all.
     *
     * Both land together at the next stoppage the engine writes, which is
     * Ola's sixth condition: a shape built around a man who has not come
     * on yet is not the shape that was confirmed, so it waits for him.
     * Nothing is applied now and no window is spent.
     *
     * It is stored on the match row rather than in this page, so it
     * survives a refresh, a second device and a reconnection -- and so the
     * engine can make the changes for a manager who has closed the tab.
     */
    if (proposal.subs.length > 0) {
      /**
       * THE WHOLE ARRANGEMENT GOES WITH IT (chat 94).
       *
       * It used to send the shape's NAME and the substitutes' slots, and
       * nothing else. The ten men already on the pitch were never told to
       * move, so at the whistle flush_sub_queue wrote the label and left
       * them standing where they were -- and shapeFor, which counts the
       * real lines, reported what was actually out there. Maiduguri FC
       * away, 3 November: the row said 5-3-2, the eleven counted 4-4-2,
       * and the centre-back the plan had swapped for a striker was simply
       * gone from the back line with nobody dropping in to replace him.
       *
       * `placings` is the proposal as it stands on screen, INCLUDING any
       * two-tap swaps the manager made himself. Sending it means the
       * arrangement that is applied is the arrangement he confirmed --
       * not one worked out again later from a different eleven.
       *
       * `const ok` is chat 93's: the pending panel shuts itself only when
       * the server actually took the plan, so a refusal leaves it open with
       * act()'s reason in it. The two changes meet here and agree.
       */
      const ok = await act({
        action: 'queue',
        formation: proposal.formation,
        subs: proposal.subs.map((s) => ({ off: s.offId, on: s.onId, slot: s.slot })),
        orders: Object.fromEntries(proposal.placings.map((p) => [p.id, p.to])),
      })
      // confirmed: the panel reports what is waiting in one line until he
      // asks for it back. A refusal leaves it open, with act()'s reason.
      if (ok) setPendOpen(false)
      /**
       * NOBODY IN TWO QUEUES AT ONCE (chat 92).
       *
       * The half-time planner is still here and still fires at the whistle.
       * A man waiting in both would be attempted twice -- the second
       * attempt refused ALREADY_USED, which is harmless but reads to a
       * manager like a change that failed. So confirming here takes those
       * men out of the planner, and the server queue owns them.
       */
      const claimed = new Set(proposal.subs.flatMap((s) => [s.offId, s.onId]))
      setPlan(plan.filter((q) => !claimed.has(q.offId) && !claimed.has(q.onId)))
      setProposal(null)
      setAdjust(null)
      return
    }
    const assignments = Object.fromEntries(proposal.placings.map((p) => [p.id, p.to]))
    const ok = await act({ action: 'formation', formation: proposal.formation, assignments })
    // the shape is on. Saying so in a panel he has to scroll past is noise.
    if (ok) setPendOpen(false)
    setProposal(null)
    setAdjust(null)
  }
  /**
   * One substitution, on its own, reporting back rather than shouting.
   *
   * act() owns the shared `working` flag and the one `notice` line, which is
   * right for a tap but wrong for a plan: five changes going through together
   * need five answers, and a refusal on the third must not erase the two that
   * worked. So this returns its outcome and says nothing.
   */
  async function postSub(q: Planned): Promise<Outcome> {
    const names = describe(squad, q)
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) return { ...q, ...names, ok: false, why: 'Your session has expired.' }
      const res = await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: matchId, action: 'sub', playerOff: q.offId, playerOn: q.onId }),
      })
      const body = await res.json()
      return body.ok
        ? { ...q, ...names, ok: true }
        : { ...q, ...names, ok: false, why: String(body.error ?? 'That did not work.') }
    } catch {
      return { ...q, ...names, ok: false, why: 'Could not reach the server.' }
    }
  }

  /**
   * The whistle has gone and the break is open: make the changes he decided
   * on earlier.
   *
   * ONE AT A TIME, ON PURPOSE. make_sub takes a row lock on the match and
   * counts the substitutions already made, so the fifth has to see the
   * fourth. Sent together they would serialise anyway, but in no fixed
   * order -- and a manager who planned a keeper change would not know which
   * of two swaps the database had refused.
   *
   * A refusal stops nothing. Each is reported on its own, because the
   * database is the only thing entitled to decide and it may have learnt
   * something the plan could not know: a man injured during the first half
   * is still on the bench and still planned for.
   */
  async function firePlan(queued: Planned[]) {
    setFiring(true)

    /**
     * READ THE PLAN AGAIN BEFORE SENDING ANY OF IT (Ola, chat 82).
     *
     * A plan made at the 25th minute can be stale by the whistle, and the
     * usual reason is the manager himself: an ordinary pause at the 30th, a
     * change made by hand, and two of his planned men are no longer where he
     * left them -- while his allowance has gone down by one.
     *
     * make_sub would refuse those anyway, so nothing unsafe could happen.
     * But he would get database words for changes that stopped making sense
     * half an hour ago. So they are judged here first, against the side as
     * it stands and the substitutions he has left, and only what can still
     * be done is sent.
     */
    const { send, skipped } = revalidate(squad, queued, control?.subsLeft ?? 0)

    /**
     * The break is thirty seconds and these go one at a time, so the window
     * is checked before each one rather than assumed. Five round trips take
     * about a second, but a slow connection is exactly when a manager most
     * needs to be told the truth: make_sub would refuse a late change with
     * NOT_PAUSED anyway, and this says the same thing without the wait.
     */
    const deadline = control?.pausedUntil ?? 0

    const results: Outcome[] = []
    try {
      for (const q of send) {
        if (deadline > 0 && Date.now() >= deadline) {
          results.push({
            ...q, ...describe(squad, q), ok: false,
            why: 'Play restarted before this change could be made.',
          })
          continue
        }
        results.push(await postSub(q))
      }
    } finally {
      // reported in the order he planned them, whatever order they were
      // decided in, so the list on screen is the list he wrote
      const byPair = new Map<string, Outcome>()
      for (const r of [...results, ...skipped]) byPair.set(`${r.offId}:${r.onId}`, r)
      const ordered = queued
        .map((q) => byPair.get(`${q.offId}:${q.onId}`))
        .filter((r): r is Outcome => Boolean(r))

      setPlanResults(ordered)
      // half time has gone, so there is nothing left for a plan to do
      setPlan([])
      setFiring(false)
      await load()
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
    if (timer.current) clearTimeout(timer.current)
    setRevealed(null)
  }


  const replaying = isOver && revealed !== null

  /**
   * THE QUEUE (chat 45).
   *
   * `shown` used to be every revealed moment, and the pitch played the
   * newest of them. When a poll brought two at once the older was never
   * drawn at all -- across round 8, fourteen of seventy-two moments,
   * one in five, and the pitch relocated discontinuously each time. Ola
   * spotted that this fits "jumping at every commentary change" far
   * better than lag does, and he was right: it is invisible to any
   * measurement taken over the moments that survived.
   *
   * So moments now queue in match order and are played one at a time.
   * `cursor` is how far the pitch has got; the commentary card follows
   * it, so the two cannot disagree. The queue drains because each span
   * is divided by how many are waiting -- compression the accounts were
   * already subject to, 54 of 72 passages being longer than their gap.
   */
  const arrived = isLive ? events.filter((e) => Number(e.minute) <= liveMinute) : []
  const shown = isLive
    ? arrived.slice(0, Math.min(cursor + 1, arrived.length))
    : replaying
      ? events.slice(0, revealed ?? 0)
      : events

  // a running score while live or replaying; the stored score once it is over
  const countGoals = (side: 'home' | 'away') =>
    shown.filter((e) => GOAL_TYPES.includes(e.type) && e.team === side).length

  const showHome = isLive || replaying ? countGoals('home') : homeScore ?? 0
  const showAway = isLive || replaying ? countGoals('away') : awayScore ?? 0

  const latest = (isLive || replaying) && shown.length > 0 ? shown[shown.length - 1] : null

  /**
   * DRAINING THE QUEUE. Each moment is held for its natural span --
   * the gap to the one after it -- divided by how many are waiting
   * behind it, so a backlog is always shrinking rather than growing.
   * Nothing is discarded for being superseded; a moment is skipped only
   * when even the floor could not drain the queue, and only if it is
   * not one of the things a manager must never miss.
   */
  const naturalSpan = (i: number) => {
    const a = arrived[i], b = arrived[i + 1]
    if (!a) return TICK_MS
    const gap = b ? (Number(b.minute) - Number(a.minute)) * msPerMinute : lengthOf(a)
    return gap > 0 ? gap : lengthOf(a)
  }

  /**
   * HOW LONG THIS MOMENT IS ON SCREEN. One number, used twice.
   *
   * It was computed twice, differently: the queue held a moment for its
   * natural span divided by the backlog, while the pitch was given a
   * window measured to the server's next-attack hint. The hold was
   * nearly always the longer of the two, so the passage finished and
   * the men then stood still until the queue moved on.
   *
   * In Ola's round 15 recording that is two thirds of every frame with
   * a motionless pitch, 800 bursts of movement with a median length of
   * ONE frame, and freezes of almost exactly two seconds -- the poll
   * interval -- beginning on whole seconds. Fast forward, then nothing,
   * which is what he described and what the recording measures.
   *
   * The passage must last exactly as long as the moment is held, so it
   * is still moving when the next one arrives.
   */
  const holdMs =
    cursor < 0 || arrived.length === 0
      ? 0
      : Math.max(FLOOR_MS, naturalSpan(cursor) / (1 + (arrived.length - 1 - cursor)))

  useEffect(() => {
    if (!isLive) return
    if (arrived.length === 0) return
    if (cursor >= arrived.length - 1) return        // level with the server
    const held = holdMs
    const t = setTimeout(() => {
      let next = cursor + 1
      // if even the floor cannot drain this, skip what may be skipped
      while (
        next < arrived.length - 1 &&
        naturalSpan(next) / (arrived.length - next) < FLOOR_MS &&
        !NEVER_SKIP.has(arrived[next].type)
      ) next++
      const e = arrived[next]
      setArrival({
        key: `${e.minute}|${e.type}|${e.team}|${e.player ?? ''}`,
        at: Date.now() + offset.current,
      })
      setCursor(next)
    }, held)
    return () => clearTimeout(t)
  // arrived is a fresh array every render, so depend on its LENGTH or this
  // effect would clear and reschedule its own timer forever and never fire
  }, [isLive, arrived.length, cursor, msPerMinute])

  // the last few moments, newest first. The engine records everything in the
  // same match minute together (a goal, then a foul), so showing only the
  // last one could hide a goal.
  /**
   * THE LINE ON SCREEN IS THE LAST THING THAT WAS SAID (chat 45).
   *
   * Filler passages are football and nothing else -- narrateIdle writes
   * them for the minutes the engine left empty and they carry no
   * commentary at all. They belong on the pitch and not in the ticker, so
   * the last SPOKEN moment stays up while the idle football plays
   * underneath it, rather than the line going blank for four seconds
   * every time a quiet minute passes.
   */
  const spoken = shown.filter((e) => !(e as { filler?: boolean }).filler)
  const recent = isLive || replaying ? spoken.slice(-1) : []

  // the pitch timeline: the moment on screen, and the one coming next
  // In a replay the page has every moment. Live, the server only says which
  // side attacks next and when, so the ball builds towards that side's attack.
  const nextEvent: MatchEvent | null = replaying
    ? events[shown.length] ?? null
    : isLive && hint
      ? { minute: 0, type: 'attack', team: hint.team, player: null, commentary: '' }
      : null
  const clockFrom = startedAt ?? kickoffMs
  const latestKey = latest
    ? `${latest.minute}|${latest.type}|${latest.team}|${latest.player ?? ''}`
    : ''

  /**
   * THE WINDOW A LIVE PASSAGE PLAYS IN: it STARTS when the moment
   * reached this browser, and it LASTS until the next one is expected.
   *
   * Only the start moved. The span has to stay the gap between moments,
   * because a passage cannot be given its own length: across round 8,
   * 54 of 72 passages are longer than the gap before them, and letting
   * each run in full would put the pitch 3.3 MINUTES behind the match
   * by the final whistle. Some moments even share a minute and have no
   * gap at all. So the passage is still fitted into the gap, as it
   * always was -- it simply now begins at nought instead of halfway
   * through.
   *
   * With no hint to measure against, the passage takes its own length
   * rather than nothing, which is the degenerate window that put a
   * whole move into one frame.
   */
  const arrivedAt = isLive && arrival.key === latestKey && arrival.at > 0 ? arrival.at : null
  // the same number the queue holds this moment for; see holdMs above
  const span = arrivedAt ? holdMs : 0

  const prevAt = replaying
    ? revealAt
    : arrivedAt
      ? arrivedAt
      : latest && Number.isFinite(clockFrom)
        ? clockFrom + Number(latest.minute) * msPerMinute
        : now
  const nextAt = replaying
    ? revealAt + lengthOf(nextEvent) / speed
    : arrivedAt
      ? arrivedAt + span
      : isLive && hint
        ? hint.at
        : prevAt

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
    // 'start', not 'center' (landscape, December 2026): the dugout lives in
    // the side panel and is already on screen, so centring it only scrolled
    // the panel past its first lines -- the stoppage clock and the half-time
    // talk. Its top is what a manager needs to see when the whistle goes.
    dugout.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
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
   * Fire once, when the half-time break opens for this side.
   *
   * Keyed on the pause itself so a re-render, a poll or a second viewer
   * cannot send the plan twice. Only at half time: an ordinary pause taken
   * in the first half is for something the manager is doing by hand, and
   * emptying his plan into it would take the changes he was saving.
   */
  useEffect(() => {
    if (!control?.paused || !control.mine) return
    if (!control.pausedSides?.[control.mine]) return
    if (!halfTimeGone || plan.length === 0 || firing) return
    const key = `${control.pausedUntil ?? ''}:${control.pauseMinute ?? ''}`
    if (firedFor.current === key) return
    firedFor.current = key
    void firePlan(plan)
    // plan and firing are read, not depended on: the key guards re-entry
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [control?.paused, control?.pausedUntil, control?.pauseMinute, control?.mine, halfTimeGone])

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
   * THE WORDS AND THE DOTS SAY THE SAME THING (Ola, 18 November).
   *
   * The dots have dropped a man per red card since chat 41; the "On the
   * pitch now" label was the saved eleven's shape and did not. Both are
   * built from the cards SHOWN SO FAR -- sentOff() counts revealed events
   * only -- so neither can announce a dismissal the clock has not reached.
   */
  const myOnPitch = control?.mine === 'away' ? awayOnPitch : homeOnPitch
  const onPitchLabel = `${myOnPitch.def}-${myOnPitch.mid}-${myOnPitch.fwd}`

  /**
   * HALF TIME BOOKS ITSELF (chat 41, Ola: "can half time team talk not happen
   * automatically? not needing to click any button?").
   *
   * Only while a manager is actually watching. A match nobody has open is never
   * held up -- which matters on a Sunday, when the rollover waits for the last
   * match of the week to finish.
   *
   * Booked the moment the page opens (chat 43). It used to wait for the 44th
   * minute, because booking put the panel into "waiting" and took the
   * substitutions button away for the whole first half -- but that left a
   * window of eight to sixteen real seconds, and the engine does not run
   * smoothly through it: a match nobody is watching is advanced fifteen match
   * minutes at a time, so the clock jumps from the thirties into the fifties
   * and the whistle goes by unbooked. Twenty-two pre-match talks had been
   * given against one at half time.
   *
   * 049 gives the booking a place of its own that does not touch `waiting`,
   * so it can be made early and the subs button stays where it is -- which
   * was the only reason it was ever late.
   */
  /**
   * Moved out of the `control` effect (051). `control` only exists once the
   * match is LIVE, and a half is about three minutes of real time, so waiting
   * for it meant a manager who opened the page a few minutes after kickoff
   * had already missed the whistle. Nothing was ever booked, on any match.
   *
   * This fires on the fixture itself, so it books while the manager is
   * sitting there waiting for kickoff -- the one moment that reliably comes
   * before the whistle.
   *
   * The flag is set only when the server says it worked. Latching it before
   * knowing was the other half of the fault: one refusal and the page never
   * asked again for the rest of the match.
   */
  useEffect(() => {
    if (bookedTalk.current) return
    const myClub = club?.id ?? null
    if (!myClub || !homeId || !awayId) return
    if (myClub !== homeId && myClub !== awayId) return
    if (halfTimeGone || isOver || status === 'completed') return

    let gone = false
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession()
        const token = data.session?.access_token
        if (!token) return
        const res = await fetch('/api/match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ id: matchId, action: 'halftime' }),
        })
        const body = await res.json().catch(() => null)
        if (!gone && body?.ok) bookedTalk.current = true
      } catch {
        // left unlatched on purpose: the next poll tries again
      }
    })()
    return () => {
      gone = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [club?.id, homeId, awayId, status, halfTimeGone, isOver])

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
    /**
     * WHERE HE IS STANDING, not what he is by trade (chat 92).
     *
     * This counted `position`, which was right while nothing moved anybody:
     * the lines were whatever the squad page had left. Now that confirming
     * a shape assigns places, a side can be a perfectly good 4-5-1 made of
     * centre backs -- and counting natural positions called it short of
     * midfielders and warned about a shape it was already playing. The
     * engine counts the slot (shapeFor reads `plays ?? position`), so this
     * counts the slot too, and the warning means what it says again.
     */
    return list.filter((p) => sets[group].includes(p.plays ?? p.position)).length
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

  /**
   * WHO IS CARRYING A CARD (chat 93, Ola: "I cannot identify him while
   * making substitutions unless I remember his name from commentary").
   *
   * Read from `shown` rather than `events`, for the same reason the thinned
   * pitch shape is: during a live match a card exists for the manager at
   * the moment it is read out, not when the engine wrote it. In a finished
   * match `shown` is every event, so the markers are complete.
   *
   * The WHOLE squad goes in, not the eleven: a booked man who has been
   * substituted still carries his card, and a sent-off man has to stay
   * identifiable wherever he is listed.
   */
  const bookings = readBookings(shown, squad)
  const bookingFor = (id: string) => {
    const b = bookingOf(bookings, id)
    return { yellows: b.yellows, sentOff: b.sentOff }
  }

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

  const plannedOff = new Set(plan.map((q) => q.offId))
  const plannedOn = new Set(plan.map((q) => q.onId))

  /** How many more he may still plan: the five, less those already made. */
  const planLeft = Math.max(0, (control?.subsLeft ?? 0) - plan.length)

  /** Add the chosen pair to the plan, or say why it cannot be added. */
  function addToPlan() {
    if (!pickedOff || !pickedOn) return
    const used = control ? Math.max(0, 5 - control.subsLeft) : 0
    const verdict = mayAdd(squad, plan, pickedOff, pickedOn, used)
    if (!verdict.ok) {
      setPlanNote(verdict.why)
      return
    }
    setPlan([...plan, { offId: pickedOff, onId: pickedOn }])
    setPlanNote(null)
    setPickedOff(null)
    setPickedOn(null)
  }

  /* ---------------------------------------------------------------------
     LANDSCAPE (December 2026). The live match is one screen held sideways,
     the way the canvas mock-up draws it: the scoreboard and clock along the
     top, the pitch filling the middle with the dugout beside it, the latest
     moment in a bar under the pitch, and the manager's situation -- subs,
     pauses, tactic, cards -- along the foot. Every control the portrait
     page had is still here and still does what it did; the dugout block
     below is the same JSX, moved into the side panel.
     --------------------------------------------------------------------- */
  const progress = Math.max(0, Math.min(100, (liveMinute / 90) * 100))
  const panelNow: 'dugout' | 'feed' = control?.mine && (control.paused || panel === 'dugout') ? 'dugout' : 'feed'
  const myBooked = control?.mine
    ? squad.filter((p) => bookingFor(p.id).yellows > 0 && !bookingFor(p.id).sentOff).length
    : 0
  const mySentOff = control?.mine ? squad.filter((p) => bookingFor(p.id).sentOff).length : 0
  const subsMade = control?.mine ? MAX_SUBS - (control.subsLeft ?? MAX_SUBS) : 0
  const latestLine = recent.length > 0 ? recent[recent.length - 1] : null
  const lineTeam = latestLine ? clubOf(latestLine) : null
  const lineKit = latestLine?.team === 'home' ? homeKit : latestLine?.team === 'away' ? awayKit : null

  /** The scoreboard chip: names, kit stripes, and the score or "v". */
  const scoreChip = (
    <div className="mx-score" aria-label={isLive || isOver ? `${homeName} ${showHome}, ${awayName} ${showAway}` : `${homeName} v ${awayName}`}>
      <span className={mine === 'home' ? 'mx-team mine' : 'mx-team'}>{homeName}</span>
      <span className="mx-kit" style={{ background: homeKit }} aria-hidden="true" />
      <span className="mx-nums">
        {isLive || isOver ? <>{showHome}&nbsp;&ndash;&nbsp;{showAway}</> : 'v'}
      </span>
      <span className="mx-kit" style={{ background: awayKit }} aria-hidden="true" />
      <span className={mine === 'away' ? 'mx-team mine' : 'mx-team'}>{awayName}</span>
    </div>
  )

  /** The stage: the drawn match and the boards over it. */
  const stage = (
    <div className="mx-pitch" aria-label="Pitch">
      <span className="mx-endname left" aria-hidden="true">{halfTimeGone ? awayName : homeName}</span>
      <span className="mx-endname right" aria-hidden="true">{halfTimeGone ? homeName : awayName}</span>
      <div className="ce-stage mx-stage">
        <PitchStage
          prev={latest}
          next={nextEvent}
          prevAt={prevAt}
          nextAt={nextAt}
          now={now}
          restartUntil={banner ? banner.at + 3000 : 0}
          scored={banner
            ? { team: banner.ev.team, at: banner.at, who: banner.ev.player, club: clubOf(banner.ev) }
            : null}
          ticker={ticker}
          pausedFor={isLive && control?.paused ? secondsLeft : null}
          homeShape={homeOnPitch}
          awayShape={awayOnPitch}
          homeColor={homeKit}
          awayColor={awayKit}
          swapped={halfTimeGone}
          adverts={adverts}
          adPlaylists={sampleAds}
          mode="sim"
          playAccount={stage2}
          homeLineup={homeLineup}
          awayLineup={awayLineup}
          homeTactic={homeTactic}
          awayTactic={awayTactic}
          weather={weather}
          sceneSeed={matchId}
        />
        <BoardLinks adverts={adverts} playlists={sampleAds} />
      </div>
    </div>
  )

  /** The bar under the pitch: the last thing that was said, in the colour of the side it was about. */
  const lineBar = (
    <div
      className={`mx-line${lineKit ? ' kit' : ''}`}
      role="status"
      aria-live="polite"
      style={lineKit ? { boxShadow: `inset 0.375rem 0 0 ${lineKit}` } : undefined}
    >
      {/*
        LATEST EVENT, NOT THIS MOMENT (chat 95). This is the last thing that
        was said, which stays until the next thing is, so its minute is
        printed with it.
      */}
      {latestLine ? (
        <>
          <span className="mx-linemin">{clockOf(Number(latestLine.minute), added, halfTimeGone)}&rsquo;</span>
          {lineTeam && <span className="mx-lineteam">{lineTeam}</span>}
          <span className="mx-linetext">{say(latestLine)}</span>
        </>
      ) : (
        <span className="mx-linetext quiet">{shown.length === 0 ? 'The teams are coming out.' : 'Latest event'}</span>
      )}
    </div>
  )

  return (
    <main className={`txg ce-page mx${isLive ? ' live' : ''}`}>
      <style>{css}</style>
      <style>{landscapeCss}</style>

      {/* The pitch shouts GOAL! over its own middle; this line is what a
          screen reader announces, because a canvas announces nothing (chat
          45). In landscape it sits over the top of the pitch, clear of the
          dugout's buttons (chat 96). */}
      {banner && (
        <div className="ce-goal mx-goal" key={`${banner.at}`} role="status" aria-live="assertive">
          <strong>GOAL!</strong>{' '}
          <span>
            {banner.ev.player ? `${banner.ev.player} · ` : ''}
            {clubOf(banner.ev) ?? ''}
          </span>
        </div>
      )}

      {authLoading || loading ? (
        <section className="txg-card mx-alone"><p className="mx-quiet">Loading the match.</p></section>
      ) : error ? (
        <section className="txg-card mx-alone">
          <h1 className="txg-title">Something is wrong.</h1>
          <p className="mx-quiet">{error}</p>
          <p className="mx-quiet"><a href="/fixtures">Back to fixtures</a></p>
        </section>
      ) : (
        <>
          <header className="mx-head">
            <div className="mx-headleft">
              {/* the way back (chat 41): wherever he came from */}
              <button className="mx-ib" onClick={() => router.back()} aria-label="Back" title="Back">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
              </button>
              {(isLive || replaying) && (
                <div className="mx-clock" aria-label={`Minute ${clockOf(liveMinute, added, halfTimeGone)}`}>
                  <span>{isLive ? `${clockOf(liveMinute, added, halfTimeGone)}’` : `${shown.length}/${events.length}`}</span>
                  <i style={{ width: `${isLive ? progress : events.length > 0 ? (shown.length / events.length) * 100 : 0}%` }} />
                </div>
              )}
              {scoreChip}
            </div>
            <div className="mx-headright">
              {isLive ? (
                <>
                  <span className="mx-livetag">LIVE</span>
                  <button className={sound ? 'mx-btn on' : 'mx-btn'} onClick={toggleSound} aria-pressed={sound}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 10v4h4l6 5V5L7 10z" />
                      {sound ? <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" /> : <path d="M17 9l5 6M22 9l-5 6" />}
                    </svg>
                    <span>{sound ? 'Sound on' : 'Sound off'}</span>
                  </button>
                </>
              ) : isOver ? (
                <>
                  {replaying ? (
                    <button className="mx-btn" onClick={stopReplay}>Skip to the end</button>
                  ) : (
                    <button className="mx-btn hi" onClick={startReplay}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" /></svg>
                      <span>Watch it back</span>
                    </button>
                  )}
                  <div className="txg-seg mx-speeds" role="group" aria-label="Replay speed">
                    {SPEEDS.map((x) => (
                      <button key={x} className={speed === x ? 'on' : ''} onClick={() => changeSpeed(x)} aria-pressed={speed === x}>
                        {x}&times;
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              <a className="mx-ib" href="/dashboard" aria-label="Back to your club" title="Back to your club">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4 6.5v5c0 4.4 3.2 8.2 8 9.5 4.8-1.3 8-5.1 8-9.5v-5L12 3Z" /></svg>
              </a>
            </div>
          </header>

          {isLive ? (
            <>
              <div className={`mx-body${control?.mine ? '' : ' watching'}`}>
                {/*
                  MORE ROOM TO WORK (chat 95). On a portrait phone the canvas
                  stood aside while Team Management was open; held sideways
                  there is room for both, so it stays.
                */}
                <div className={showPitch ? 'ce-livehead managing mx-stagewrap' : 'ce-livehead mx-stagewrap'}>
                  {stage}
                </div>

                <aside className="mx-panel" aria-label="Match information">
                  <div className="mx-panelhead">
                    <h2>{panelNow === 'dugout' ? (control?.paused ? 'Stoppage' : 'Dugout') : 'Commentary'}</h2>
                    {control?.mine && (
                      <div className="txg-seg mx-tabs" role="tablist" aria-label="Panel">
                        <button
                          role="tab"
                          aria-selected={panelNow === 'dugout'}
                          className={panelNow === 'dugout' ? 'on' : ''}
                          onClick={() => setPanel('dugout')}
                        >
                          Dugout
                        </button>
                        <button
                          role="tab"
                          aria-selected={panelNow === 'feed'}
                          className={panelNow === 'feed' ? 'on' : ''}
                          disabled={Boolean(control.paused)}
                          onClick={() => setPanel('feed')}
                        >
                          Commentary
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="mx-panelbody">
                    {panelNow === 'dugout' ? (
                      <>
                {control?.mine && (
                  <section className="ce-bench" ref={dugout}>
                    {!control.paused && (
                      <div className="ce-dugout">
                        {/*
                          THE SHAPE DROPDOWN THAT USED TO LIVE HERE IS GONE
                          (Ola, 3 Nov, after winning a match with this panel).

                          There were two formation selectors on one screen: this
                          one, which changed the shape the moment it was touched,
                          and Team Management, which proposes an arrangement and
                          asks you to confirm it. Team Management does the whole
                          job -- it shows WHERE everyone would stand before
                          anything happens -- so the bare dropdown was the lesser
                          of the two and it has been removed.

                          Nothing is lost. A shape on its own still goes through
                          `action: 'formation'` and still takes effect from the
                          next minute; it is simply reached by confirming it
                          rather than by a dropdown that acted with no warning.

                          The warning below is NOT part of that control -- it is
                          driven by an effect watching control.formation, so it
                          still appears whenever the live shape changes, however
                          it changed. The four mentality buttons are untouched.
                        */}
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
                    {/*
                      THE TACTICAL PITCH (chat 92, phase 3), lifted whole
                      into its own file so the dev route at /dev/tactics can
                      mount THIS component rather than a copy of it.
                    */}
                    <TacticalPitch
                      open={showPitch}
                      onToggle={() => {
                        setShowPitch(!showPitch)
                        if (showPitch) { setProposal(null); setAdjust(null) }
                      }}
                      working={working}
                      playingNow={control.playingNow ?? control.formation}
                      onPitchLabel={onPitchLabel}
                      savedFormation={control.savedFormation ?? null}
                      formations={control.formations}
                      proposal={proposal}
                      adjust={adjust}
                      mode={mode}
                      /*
                        MANUAL KEEPS WHAT IS ON SCREEN (Ola, 10 November:
                        "Switch from Auto-pick to Manual while retaining that
                        proposed arrangement").

                        It used to ask the server to arrange the side again,
                        which answered with a different eleven: auto-pick's
                        proposal vanished at the very moment a manager reached
                        for Manual to edit it. Manual is now what its name says
                        -- the draft as it stands, his to change. Auto-pick
                        still recomputes, because that is what IT means, and a
                        manager with no proposal yet still gets one from the
                        server when he picks a shape.
                      */
                      onMode={(m) => {
                        setMode(m)
                        setAdjust(null)
                        if (!proposal) return
                        if (m === 'auto') proposeAuto(proposal.formation)
                        else setProposal({ ...proposal, mode: 'manual' })
                      }}
                      subsMade={MAX_SUBS - (control.subsLeft ?? MAX_SUBS)}
                      subsTotal={MAX_SUBS}
                      // both queues: the server's and the half-time planner's
                      subsQueued={(control.queue?.subs?.length ?? 0) + plan.length}
                      pausesLeft={control.pausesLeft ?? 0}
                      /*
                        Which slot at the foot of the screen Confirm may pin
                        itself to. The swap box wins outright -- a manager
                        half-way through a substitution should not have a
                        formation bar over it -- and during a stoppage Confirm
                        goes above "Done -- restart play" rather than under it.
                      */
                      stickyFoot={pickedOff && pickedOn
                        ? 'none'
                        : control.paused ? 'high' : 'low'}
                      onPitch={onPitch}
                      onBench={onBench}
                      onPropose={(f) => {
                        if (mode === 'auto') proposeAuto(f)
                        else void propose(f)
                      }}
                      bookingFor={bookingFor}
                      onSwap={swapInProposal}
                      onBenchPick={benchPick}
                      onConfirm={() => void confirmProposal()}
                      onCancel={() => { setProposal(null); setAdjust(null) }}
                    />
                    {/*
                      WHAT IS WAITING (chat 92, phase 4), read from the match
                      row so it is the same list on every device.
                    */}
                    {((control.queue?.subs?.length ?? 0) > 0
                      || (control.savedFormation && control.savedFormation !== (control.playingNow ?? control.formation))) && (
                      <PendingChanges
                        playingNow={control.playingNow ?? control.formation}
                        savedFormation={control.savedFormation ?? null}
                        made={MAX_SUBS - (control.subsLeft ?? MAX_SUBS)}
                        total={MAX_SUBS}
                        pausesLeft={control.pausesLeft ?? 0}
                        working={working}
                        queue={(control.queue?.subs ?? []).map((q) => {
                          const off = squad.find((x) => x.id === q.off)
                          const on = squad.find((x) => x.id === q.on)
                          return {
                            offId: q.off, offName: off?.name ?? 'a player',
                            offRating: off?.overall_rating ?? 0,
                            onId: q.on, onName: on?.name ?? 'a substitute',
                            onRating: on?.overall_rating ?? 0,
                            slot: q.slot ?? on?.position ?? '',
                            problem: (on?.injured_for ?? 0) > 0
                              ? 'He is injured now, so this one will be dropped.' : null,
                          }
                        })}
                        collapsed={!pendOpen}
                        onExpand={() => setPendOpen(true)}
                        onEditShape={() => {
                          setShowPitch(true)
                          if (mode === 'auto') proposeAuto(control.playingNow ?? control.formation)
                          else void propose(control.playingNow ?? control.formation)
                        }}
                        onRevertShape={control.savedFormation
                          && control.savedFormation !== (control.playingNow ?? control.formation)
                          ? () => { setShowPitch(true); void propose(control.savedFormation as string) }
                          : null}
                        /*
                          CANCELLING THE LAST CHANGE CANCELS THE PLAN.
                          (Ola, 3 Nov: option 1.)

                          A combined plan is one confirmed instruction --
                          "this shape, with these men" -- and the shape was
                          only ever going on at the stoppage BECAUSE the
                          substitutions were. Cancel the last of them and
                          there is no longer a plan for the shape to belong
                          to, so the whole queue goes.

                          Keeping the shape behind was not a smaller
                          cancellation, it was a silent one: the server
                          stores `{subs: [], formation: X}` happily,
                          hasQueue() in lib/liveMatch.ts reads a queue as
                          "subs waiting" so the engine never even tries it,
                          and flush_sub_queue wraps all its work in
                          `jsonb_array_length(v_subs) > 0`, so the shape was
                          never applied and never cleared -- and the flush
                          still answered ok. A manager kept playing the old
                          shape and was never told.

                          A shape on its own is not queued at all: it goes
                          through `action: 'formation'` from confirmProposal
                          and takes effect from the next minute. That path
                          is untouched, which is the whole reason this one
                          can be a cancellation.

                          And he is TOLD. Ola: "never silently discard a
                          confirmed instruction."
                        */
                        onCancelSub={(onId) => {
                          const left = (control.queue?.subs ?? []).filter((q) => q.on !== onId)
                          const shape = control.queue?.formation ?? null
                          const playing = control.playingNow ?? control.formation
                          void act({
                            action: 'queue',
                            formation: left.length > 0 ? shape : null,
                            subs: left,
                          }).then((ok) => {
                            if (ok && left.length === 0 && shape) {
                              setNotice(
                                `That was the last change in the plan, so the ${shape} it was`
                                + ` confirmed with is cancelled too. Your side keeps playing`
                                + ` ${playing}. To change shape on its own, pick it again --`
                                + ` on its own it takes effect from the next minute.`,
                              )
                            }
                          })
                        }}
                        onClear={() => {
                          const shape = control.queue?.formation ?? null
                          const playing = control.playingNow ?? control.formation
                          void act({ action: 'queue', subs: [] }).then((ok) => {
                            if (ok && shape) {
                              setNotice(
                                `All waiting changes are cancelled, including the ${shape}`
                                + ` confirmed with them. Your side keeps playing ${playing}.`,
                              )
                            }
                          })
                        }}
                      />
                    )}
                    <div className="ce-orders">
                      <button
                        className="ce-pill wide"
                        disabled={working}
                        onClick={() => setShowOrders(!showOrders)}
                      >
                        {showOrders ? 'Hide positions & instructions' : 'Positions & instructions'}
                      </button>
                      {/*
                        WHERE HE IS PLAYING, NOT WHERE HE WAS BORN (Ola, 10
                        November: "The first video shows a 4-3-3 tactical
                        arrangement while Positions & Instructions presents a
                        4-4-2-like grouping").

                        The engine was never playing a 4-4-2. This list was
                        grouping men by `p.position`, the natural position on
                        the squad card, while the tactical pitch above draws
                        them by `plays` -- the role they hold in this match. A
                        side of four midfielders, three of them pushed forward
                        into a 4-3-3, therefore read as four midfielders here
                        and three attackers there, from the same eleven.

                        Worse, the dropdown offered that natural line's slots.
                        A CAM playing RW was filed under Midfield, whose slots
                        are LM/CDM/CM/CAM/RM -- "RW" was not among them, so the
                        browser fell back to the first option and the control
                        announced him as an LM. That is the "LM" Ola saw
                        against O. Babatunde while the pitch had him at RW.

                        Grouping by the assigned role fixes both at once: the
                        line always holds the slot he is in, so the select can
                        always show it, and the natural position is printed
                        beside his name whenever the two differ.
                      */}
                      {showOrders &&
                        LINES.filter((l) => l.label !== 'Goalkeeper').map((line) => {
                          const men = squad.filter(
                            (p) => p.squad_role === 'Starting XI'
                              && line.positions.includes(p.plays ?? p.position),
                          )
                          if (men.length === 0) return null
                          return (
                            <div key={line.label}>
                              <p className="ce-line">{line.label}</p>
                              <ul className="ce-orderlist">
                                {men.map((p) => {
                                  const at = p.plays ?? p.position
                                  /**
                                   * THE SLOTS THE ROUTE WILL ACTUALLY TAKE.
                                   *
                                   * /api/match 'orders' moves a man within
                                   * his OWN line -- "He can only be moved
                                   * within his own line" -- which is his
                                   * natural line, not the one he is playing
                                   * in. Now that this list groups him by
                                   * where he plays, offering the slots of
                                   * THAT line would offer moves the server
                                   * refuses. So the choices are his natural
                                   * line's, plus wherever he is standing now
                                   * if that is somewhere else -- which is
                                   * also what stops a select from showing a
                                   * value it does not contain.
                                   */
                                  const home = LINES.find((l) => l.positions.includes(p.position))
                                  const choices = (LINE_SLOTS[home?.label ?? ''] ?? [])
                                  const slots = choices.includes(at) ? choices : [at, ...choices]
                                  return (
                                    <li key={p.id} className={bookingFor(p.id).sentOff ? 'ce-off' : undefined}>
                                      <span className="ce-oname">
                                        {p.name}
                                        {/* his own position, kept visible and
                                            kept apart from the role he holds */}
                                        {p.position !== at
                                          ? <i className="ce-onat">{p.position}</i>
                                          : null}
                                        {/* and what he is carrying (chat 93) */}
                                        <CardMark
                                          yellows={bookingFor(p.id).yellows}
                                          sentOff={bookingFor(p.id).sentOff}
                                          withWords={bookingFor(p.id).sentOff}
                                        />
                                      </span>
                                      <select
                                        value={at}
                                        /* a man sent off is not somewhere a
                                           manager can move (chat 93) */
                                        disabled={working || bookingFor(p.id).sentOff}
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
                                        {slots.map((slot) => (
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
                                      {/*
                                        WHAT HE DOES WITH IT (chat 95). A
                                        dropdown rather than pills because
                                        this row is already tight at 375px,
                                        and only for the men whose slot in
                                        THIS match allows one -- the same
                                        judgement the server makes.
                                      */}
                                      {allowedFor(at).length > 0 ? (
                                        <select
                                          className="ce-told"
                                          value={p.instruction ?? ''}
                                          disabled={working || bookingFor(p.id).sentOff}
                                          aria-label={`What ${p.name} does`}
                                          onChange={(e) =>
                                            void act({
                                              action: 'orders',
                                              playerId: p.id,
                                              instruction: e.target.value || null,
                                            })
                                          }
                                        >
                                          <option value="">No instruction</option>
                                          {allowedFor(at).map((i) => (
                                            <option key={i} value={i}>
                                              {LABEL[i]}
                                            </option>
                                          ))}
                                        </select>
                                      ) : null}
                                    </li>
                                  )
                                })}
                              </ul>
                            </div>
                          )
                        })}
                      {showOrders && (
                        <p className="ce-note">
                          &uarr; push up, &darr; hold back. What a man can be told depends
                          on where he is playing: a forward to get in behind or hold it up,
                          a midfielder to press, a centre-back or full-back to bring it out.
                          Changes take effect from the next minute and last for this match
                          only.
                        </p>
                      )}
                      {/*
                        AND THIS IS THE SIDE ON THE PITCH (Ola, 10 November:
                        "Draft or queued changes must remain distinguishable
                        from the team currently playing"). A proposal in Team
                        Management and a substitution waiting for a stoppage
                        are both things that have not happened yet, so neither
                        appears in this list -- which is worth saying while one
                        of them is outstanding, rather than leaving a manager
                        to wonder why his new man is not here.
                      */}
                      {showOrders
                        && (proposal !== null
                          || plan.length > 0
                          || (control.queue?.subs?.length ?? 0) > 0) && (
                        <p className="ce-note">
                          This is the side on the pitch now.{' '}
                          {proposal
                            ? 'Your proposed arrangement is in Team Management and is not shown here.'
                            : 'Substitutions waiting for a stoppage are not shown here until they are made.'}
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
                              WHAT BECAME OF THE PLAN (chat 81). Shown first,
                              because it is the one thing on this screen he
                              did not just do: the changes went in while the
                              whistle was still in his ears. Each is named,
                              and a refusal says why -- he may have thirty
                              seconds left to do it another way.
                            */}
                            <PlanOutcome results={planResults} firing={firing} />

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

                            {/*
                              THE ASK, AT THE ONE MOMENT IT ARGUES ITSELF
                              (chat 43). He has just given a half-time talk
                              and watched it land, so there is nothing left to
                              explain about what a talk is worth -- only that
                              he had to be sitting here to catch it.

                              After the talk, never before: offering this while
                              he still has a decision to make would be taking
                              his attention at the moment the game wants it.
                              It respects the same three-day "not now" as the
                              dashboard, and disappears once reminders are on.
                            */}
                            {halfTalkGiven && <EnableAlerts why="after-talk" />}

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

                            <SwapBox
                              off={offPlayer}
                              on={onPlayer}
                              label={working ? 'Making the change' : 'Swap'}
                              disabled={working}
                              onCancel={() => {
                                setPickedOff(null)
                                setPickedOn(null)
                              }}
                              onConfirm={() =>
                                void act({ action: 'sub', playerOff: pickedOff, playerOn: pickedOn }).then(
                                  () => {
                                    setPickedOff(null)
                                    setPickedOn(null)
                                  },
                                )
                              }
                            />

                            {/*
                              Grouped by line, with every man's legs under his
                              name (chat 41, from Dare's test): at a stoppage the
                              two questions are who is where and who is spent,
                              and neither could be answered from the old list.
                              The same two lists serve the planner in the first
                              half, so the two cannot drift apart.
                            */}
                            <SubPicker
                              squad={squad}
                              pickedOff={pickedOff}
                              pickedOn={pickedOn}
                              setPickedOff={setPickedOff}
                              setPickedOn={setPickedOn}
                              disabled={working || control.subsLeft <= 0}
                              legs={legsOf}
                              sentOff={(id) => bookingFor(id).sentOff}
                            />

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

                    {/*
                      PLANNING, WHILE THERE IS TIME TO THINK (chat 81).
                      Shown whenever play is running and the whistle is still
                      to come -- including while a pause is being waited for,
                      which is exactly when a manager is sitting watching.
                    */}
                    {!control.paused && !halfTimeGone && control.subsLeft > 0 && (
                      <SubPlanner
                        squad={squad}
                        plan={plan}
                        subsLeft={control.subsLeft}
                        note={planNote}
                        working={working}
                        pickedOff={pickedOff}
                        pickedOn={pickedOn}
                        setPickedOff={setPickedOff}
                        setPickedOn={setPickedOn}
                        onAdd={addToPlan}
                        onRemove={(i) => {
                          setPlan(plan.filter((_, k) => k !== i))
                          setPlanNote(null)
                        }}
                        legs={legsOf}
                        sentOff={(id) => bookingFor(id).sentOff}
                      />
                    )}

                    {notice && (
                      <p className="ce-error" role="alert">
                        {notice}
                      </p>
                    )}
                  </section>
                )}

                      </>
                    ) : shown.length === 0 ? (
                      <p className="mx-quiet">The teams are coming out.</p>
                    ) : (
                      <>
                        {feed()}
                        <p className="mx-quiet">Stats appear at full time.</p>
                      </>
                    )}
                  </div>
                </aside>
              </div>

              {lineBar}

              <footer className="mx-foot">
                {control?.mine ? (
                  <>
                    <span className="mx-chip" aria-label={`Substitutions: ${subsMade} of ${MAX_SUBS} used, ${control.subsLeft} left`}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4" /></svg>
                      <span className="mx-chipstack">
                        <span>{control.subsLeft}/{MAX_SUBS} subs left</span>
                        <span className="mx-pips" aria-hidden="true">
                          {Array.from({ length: MAX_SUBS }, (_, i) => <i key={i} className={i < subsMade ? '' : 'on'} />)}
                        </span>
                      </span>
                    </span>
                    <span className="mx-chip">
                      <b>{control.pausesLeft}</b> pause{control.pausesLeft === 1 ? '' : 's'} left
                    </span>
                    <span className="mx-chip">
                      <span className="mx-dim">Tactic</span> <b className="cap">{control.tactic}</b>
                    </span>
                    <span className="mx-chip">
                      <span className="mx-dim">Shape</span> <b>{control.playingNow ?? control.formation}</b>
                    </span>
                    {(myBooked > 0 || mySentOff > 0) && (
                      <span className="mx-chip" aria-label={`${myBooked} booked, ${mySentOff} sent off`}>
                        {myBooked > 0 && <><span className="mx-card yellow" aria-hidden="true" /><b>{myBooked}</b></>}
                        {mySentOff > 0 && <><span className="mx-card red" aria-hidden="true" /><b>{mySentOff}</b></>}
                      </span>
                    )}
                    <span className="mx-chip grow">
                      {control.paused
                        ? `Stoppage · ${secondsLeft}s`
                        : control.waiting[control.mine]
                          ? (control.halfTimeBooked ? 'Team talk booked for half time' : 'Waiting for the ball to go out')
                          : `Round ${round ?? ''}`}
                    </span>
                  </>
                ) : (
                  <span className="mx-chip grow">
                    Round {round} &middot; {kickoff ? kickoffText(kickoff, zone, { withDay: true }) : 'Date to be confirmed'}
                  </span>
                )}
              </footer>
            </>
          ) : isOver ? (
            <>
              <div className="mx-body">
                {replaying ? (
                  <div className="mx-stagewrap">{stage}</div>
                ) : (
                  <section className="txg-card mx-ft" aria-label="Full time">
                    <p className="txg-lab">
                      Full time &middot; Round {round}
                      {kickoff ? ` · ${kickoffText(kickoff, zone, { withDay: true })}` : ''}
                    </p>
                    <div className="mx-ftscore">
                      <span className={mine === 'home' ? 'mine' : ''}>{homeName}</span>
                      <b>{showHome}&nbsp;&ndash;&nbsp;{showAway}</b>
                      <span className={mine === 'away' ? 'mine' : ''}>{awayName}</span>
                    </div>
                    {status === 'completed' && places.length > 0 ? (
                      <div className="mx-places">
                        {places.map((c) => (
                          <div key={c.id} className={club?.id === c.id ? 'mx-place ours' : 'mx-place'}>
                            <span>{c.name}</span>
                            <b>{ordinal(c.pos)}</b>
                            <small>{c.pts} pts</small>
                          </div>
                        ))}
                      </div>
                    ) : status === 'live' ? (
                      <p className="mx-quiet">Updating the league table&hellip;</p>
                    ) : null}
                    {earned !== null && (
                      <p className={earned > 0 ? 'mx-earned' : 'mx-quiet'}>
                        {earned > 0 ? `+${earned.toLocaleString('en-GB')} coins earned` : 'No coins for a loss.'}
                      </p>
                    )}
                    {events.length > 0 && (
                      <div className="mx-stats" aria-label="Match stats">
                        {STAT_ROWS.map((row) => {
                          const h = Number(homeTally[row.key]) || 0
                          const a = Number(awayTally[row.key]) || 0
                          const share = h + a > 0 ? (h / (h + a)) * 100 : 50
                          return (
                            <div key={row.key} className="mx-stat">
                              <span className="mx-statnum">{homeTally[row.key]}</span>
                              <span className="mx-statmid">
                                <span className="mx-statlab">{row.label}</span>
                                <span className="mx-statbar" aria-hidden="true">
                                  <i style={{ width: `${share}%`, background: homeKit }} />
                                  <i style={{ background: awayKit }} />
                                </span>
                              </span>
                              <span className="mx-statnum right">{awayTally[row.key]}</span>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </section>
                )}

                <aside className="mx-panel" aria-label="Commentary">
                  <div className="mx-panelhead"><h2>Commentary</h2></div>
                  <div className="mx-panelbody">
                    {events.length === 0 ? (
                      <p className="mx-quiet">No commentary for this match.</p>
                    ) : feed()}
                  </div>
                </aside>
              </div>
              {replaying ? (
                lineBar
              ) : (
                <p className="mx-backline"><a href="/fixtures">Back to fixtures</a></p>
              )}
            </>
          ) : (
            <section className="txg-card mx-alone">
              <p className="txg-lab">
                Round {round} &middot; {kickoff ? kickoffText(kickoff, zone, { withDay: true }) : 'Date to be confirmed'}
              </p>
              <p className="mx-quiet">
                {awaitingKickoff ? 'Kicking off. This page will update by itself.' : 'This match has not been played yet.'}
              </p>
              <p className="mx-quiet"><a href="/fixtures">Back to fixtures</a></p>
            </section>
          )}
        </>
      )}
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
