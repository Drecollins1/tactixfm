'use client'

/**
 * Tactix FM — the live match screen, on its own (development only)
 *
 * Ola, chat 83: "I don't want us to depend solely on catching the
 * three-minute first-half window of a real match... I want to see the real
 * pitch, commentary, score, team-talk controls and substitution planner
 * together, including first-half planning and half-time execution states."
 *
 * The planner only renders when three things are true at once -- signed in,
 * your own club's match, first half -- and that window is about three
 * minutes of real time, twice a day. This stands the whole screen up on
 * demand instead, in either state.
 *
 * WHAT IS REAL HERE, and what is not.
 *
 * Real, imported from the live screen and not copied: PitchStage (the pitch,
 * the ball, the dots, the ticker, the celebration), SubPlanner, SubPicker,
 * SwapBox, PlanOutcome, the whole stylesheet from matchCss, and every rule
 * in lib/subQueue. The planner and the pitch you see below are the ones that
 * ship.
 *
 * Copied, and therefore able to drift: the score bar, the LIVE clock bar,
 * the commentary row and the four team-talk buttons. Those are inline JSX in
 * the match page rather than components, and lifting them out would be a
 * bigger change than this check is worth. They are here for LAYOUT -- to
 * answer whether the planner crowds the pitch or the controls -- and the
 * live page remains the only source of truth for their behaviour.
 *
 * It reads nothing and writes nothing. The players are invented, there is no
 * match, no club and no manager, and the only button that does anything is
 * Add, which appends to a list held in this page. There is no code path from
 * here to the database.
 */

import { useEffect, useRef, useState } from 'react'
import PitchStage from '../../match/[id]/PitchStage'
import { SubPlanner, SubPicker, SwapBox, PlanOutcome, type Man } from '../../../components/SubPlanner'
import { mayAdd, revalidate, describe, type Planned, type Outcome } from '../../../lib/subQueue'
import { css } from '../../match/[id]/matchCss'
import { FORMATIONS } from '../../../lib/engine/match-engine'

/** The four the live page offers, mirroring app/match/[id]/page.tsx. The
 *  SHAPE list is imported above, never typed here. */
const TACTICS = ['attacking', 'balanced', 'defensive', 'counter'] as const

const HOME = 'Da Newbreed FC'
const AWAY = 'Maiduguri FC'

const man = (
  id: string, name: string, position: string, role: string,
  rating: number, freshness: number, injured = 0,
): Man => ({ id, name, position, squad_role: role, overall_rating: rating, freshness, injured_for: injured })

/** A side half an hour in: legs going, a keeper on the bench, one injury. */
const SQUAD: Man[] = [
  man('gk1', 'T. Owusu', 'GK', 'Starting XI', 74, 88),
  man('cb1', 'S. Dlamini', 'CB', 'Starting XI', 70, 41),
  man('cb2', 'B. Eze', 'CB', 'Starting XI', 68, 63),
  man('lb1', 'V. Ndlovu', 'LB', 'Starting XI', 66, 29),
  man('rb1', 'K. Adeyemi', 'RB', 'Starting XI', 67, 72),
  man('cm1', 'C. Chukwu', 'CM', 'Starting XI', 73, 35),
  man('cm2', 'O. Okafor', 'CM', 'Starting XI', 71, 58),
  man('cam', 'M. Asante', 'CAM', 'Starting XI', 76, 66),
  man('lm1', 'J. Diallo', 'LM', 'Starting XI', 69, 44),
  man('st1', 'G. Khumalo', 'ST', 'Starting XI', 72, 31),
  man('st2', 'F. Musa', 'ST', 'Starting XI', 70, 77),
  man('gk2', 'A. Keita', 'GK', 'Bench', 66, 100),
  man('cb3', 'L. Afolabi', 'CB', 'Bench', 69, 100),
  man('cm3', 'N. Mensah', 'CM', 'Bench', 71, 100),
  man('st3', 'W. Diallo', 'ST', 'Bench', 74, 100),
  man('rb2', 'T. Adjei', 'RB', 'Bench', 65, 100),
  man('lm2', 'Y. Toure', 'LM', 'Bench', 67, 100),
  man('hurt', 'P. Nwachukwu', 'ST', 'Bench', 73, 100, 3),
]

/** The real screen's legs bar, markup and all. */
function legsClass(f: number): string {
  if (f >= 75) return 'fresh'
  if (f >= 45) return 'tiring'
  return 'spent'
}
const legs = (p: Man) => {
  const hurt = Number(p.injured_for ?? 0) > 0
  const left = typeof p.freshness === 'number' ? Math.max(0, Math.min(100, p.freshness)) : 100
  return (
    <span className={`ce-legs ${hurt ? 'hurtbar' : legsClass(left)}`}>
      <i style={{ width: `${hurt ? 100 : left}%` }} />
    </span>
  )
}

interface Moment {
  minute: number
  type: string
  team: 'home' | 'away' | null
  player: string | null
  commentary: string
}

const FEED: Moment[] = [
  { minute: 14, type: 'goal', team: 'home', player: 'G. Khumalo',
    commentary: 'Khumalo gets across his man and turns it in at the near post.' },
  { minute: 21, type: 'yellow_card', team: 'away', player: 'D. Sow',
    commentary: 'Sow goes into the book for pulling back the runner.' },
  { minute: 26, type: 'corner', team: 'home', player: null,
    commentary: 'Deflected behind. Corner on the right.' },
  { minute: 29, type: 'attack', team: 'away', player: 'B. Owusu',
    commentary: 'Owusu drives at the defence and wins a throw deep in the corner.' },
]

const SHAPE = { def: 4, mid: 4, fwd: 2 }

const HALF_TALKS = [
  { choice: 'calm', label: 'Keep it calm' },
  { choice: 'push', label: 'Go after them' },
  { choice: 'tighten', label: 'Tighten up' },
  { choice: 'praise', label: 'Well played' },
]

/** What the manager sees at the whistle: two went on, one could not. */
const RESULTS: Outcome[] = [
  { offId: 'st1', onId: 'st3', ok: true, off: 'G. Khumalo', on: 'W. Diallo' },
  { offId: 'lb1', onId: 'rb2', ok: true, off: 'V. Ndlovu', on: 'T. Adjei' },
  {
    offId: 'cm1', onId: 'hurt', ok: false, off: 'C. Chukwu', on: 'P. Nwachukwu',
    why: 'That player is injured and cannot come on.',
  },
]

export default function DevMatch() {
  /**
   * 'first'   planning during the first half
   * 'whistle' the half-time break
   * 'paused'  a 30-second stoppage in play
   *
   * The stoppage is new here. The harness could stand in front of the
   * planner and the break but not the state the Done button exists for,
   * which is the one state worth testing when the question is whether
   * that button can be reached.
   *
   * EVERYTHING IN IT IS THE REAL THING. The tactic control is the four
   * pills the live page renders, from the same list; the shape select
   * takes its options from the engine's own FORMATIONS; the picker and
   * the swap box are the real components. Nothing about the tactical
   * interface is invented here -- an earlier harness did invent it, and
   * a screenshot of that was read as the game.
   */
  const [phase, setPhase] = useState<'first' | 'whistle' | 'paused'>('first')
  const [shape, setShape] = useState('4-4-2')
  const [tactic, setTactic] = useState<string>('balanced')
  /** the allowances the server would send; nothing here enforces them */
  const [subsLeft, setSubsLeft] = useState(3)
  const [pausesLeft, setPausesLeft] = useState(2)
  /** a countdown that actually runs, so "pinned" can be judged while it does */
  const [left, setLeft] = useState(30)
  useEffect(() => {
    const t = setInterval(() => setLeft((s) => (s > 0 ? s - 1 : 0)), 1000)
    return () => clearInterval(t)
  }, [])

  /**
   * The live page scrolls the dugout into view when a stoppage begins
   * (page.tsx, on control.pausedUntil). Mirrored, so what is measured
   * here is where a manager actually lands.
   */
  const dugout = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (phase !== 'paused') return
    dugout.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [phase])
  const [plan, setPlan] = useState<Planned[]>([{ offId: 'st1', onId: 'st3' }])
  const [note, setNote] = useState<string | null>(null)
  const [pickedOff, setPickedOff] = useState<string | null>(null)
  const [pickedOn, setPickedOn] = useState<string | null>(null)
  const [talk, setTalk] = useState<string | null>(null)

  /** the clock the pitch animates against */
  const [now, setNow] = useState(() => Date.now())
  /**
   * The moment the harness mounted, fixed for its lifetime.
   *
   * This was a `useRef(Date.now())`, which React's purity rule objects to
   * twice over: the argument is evaluated on every render even though only
   * the first is kept, and `start.current` was then read during render to
   * place the two commentary lines. A lazy `useState` initialiser is the
   * same value by the same clock -- taken once, at mount -- and is read as
   * an ordinary value, which is what the two lines below actually want.
   * There is no setter: nothing is meant to move it.
   */
  const [start] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])

  const minute = phase === 'first' ? 30 : 47
  const prev = FEED[FEED.length - 1]
  const next = FEED[0]
  const prevAt = start - 2000
  const nextAt = start + 6000

  function addToPlan() {
    if (!pickedOff || !pickedOn) return
    const verdict = mayAdd(SQUAD, plan, pickedOff, pickedOn, 0)
    if (!verdict.ok) {
      setNote(verdict.why)
      return
    }
    setPlan([...plan, { offId: pickedOff, onId: pickedOn }])
    setNote(null)
    setPickedOff(null)
    setPickedOn(null)
  }

  /**
   * What the plan would come to at the whistle, worked out by the real
   * revalidate() against the real squad -- so the result panel shows this
   * plan's outcome rather than a canned one, unless nothing is planned.
   */
  function outcomeOfPlan(): Outcome[] {
    if (plan.length === 0) return RESULTS
    const { send, skipped } = revalidate(SQUAD, plan, 5)
    const made: Outcome[] = send.map((q) => ({ ...q, ...describe(SQUAD, q), ok: true }))
    const byPair = new Map<string, Outcome>()
    for (const r of [...made, ...skipped]) byPair.set(`${r.offId}:${r.onId}`, r)
    return plan.map((q) => byPair.get(`${q.offId}:${q.onId}`)).filter((r): r is Outcome => Boolean(r))
  }

  return (
    <main className="ce-page">
      <style>{css}</style>
      <div className="ce-frame live">
        <p className="ce-mark">
          Live match screen &middot; development fixture &middot; invented players
        </p>

        <div className="ce-controls">
          <button className="ce-ghost" onClick={() => setPhase('first')}
            disabled={phase === 'first'}>
            First half
          </button>
          <button className="ce-ghost" onClick={() => setPhase('whistle')}
            disabled={phase === 'whistle'}>
            Half time
          </button>
          <button className="ce-ghost" onClick={() => setPhase('paused')}
            disabled={phase === 'paused'}>
            Stoppage
          </button>
        </div>

        {/* ---- the branch wrapper, exactly as app/match/[id]/page.tsx has it ---- */}
        <div className="ce-livehead">
        {/* ---- copied from the live page for layout: score bar ---- */}
        <div className="ce-score">
          <span className="ce-side mine">{HOME}</span>
          <span className="ce-nums">1<em>&ndash;</em>0</span>
          <span className="ce-side">{AWAY}</span>
        </div>

        <div className="ce-livebar">
          <span className="ce-livetag">LIVE</span>
          <span>{minute}&rsquo;</span>
          <button className="ce-sound">Sound off</button>
        </div>

        {/* ---- the REAL pitch ---- */}
        <PitchStage
          prev={prev as never}
          next={next as never}
          prevAt={prevAt}
          nextAt={nextAt}
          now={now}
          restartUntil={0}
          scored={null}
          ticker={[]}
          pausedFor={phase === 'whistle' ? 24 : null}
          homeShape={SHAPE}
          awayShape={SHAPE}
          homeColor="#2E7D52"
          awayColor="#C0563E"
          swapped={phase === 'whistle'}
          mode="sim"
          homeLineup={SQUAD.filter((p) => p.squad_role === 'Starting XI')
            .map((p) => ({ name: p.name, position: p.position }))}
          awayLineup={SQUAD.filter((p) => p.squad_role === 'Starting XI')
            .map((p) => ({ name: p.name, position: p.position }))}
          homeTactic="balanced"
          awayTactic="counter"
        />
        </div>

        {/* ---- copied for layout: the recent commentary ---- */}
        <ul className="ce-feed ce-recent">
          {[...FEED].reverse().map((e, i) => (
            <li key={i} className={`t-${e.type}${e.team === 'home' ? ' ours' : ''}`}>
              <span className="ce-min">{e.minute}&rsquo;</span>
              <span className="ce-text">
                {e.type === 'yellow_card' && <span className="ce-card yellow" />}
                <span className={e.team === 'home' ? 'ce-club ours' : 'ce-club'}>
                  {e.team === 'home' ? HOME : AWAY}
                </span>
                {e.commentary}
              </span>
            </li>
          ))}
        </ul>

        {/* ---- the dugout: the real planner, and the real result panel ---- */}
        <section className="ce-bench" ref={dugout}>
          {/*
            A STOPPAGE IN PLAY, mirroring app/match/[id]/page.tsx: the
            pause bar, the four tactic pills (no shape select -- the live
            page keeps that inside {!control.paused}), the allowance, and
            the real SubPicker, with the real SwapBox and the Done bar
            after it.
          */}
          {phase === 'paused' ? (
            <>
              <div className="ce-pausebar">
                <strong>Stoppage &middot; 67&rsquo;</strong>
                <span>{left}s</span>
              </div>

              <div className="ce-tactics4">
                {TACTICS.map((t) => (
                  <button
                    key={t}
                    className={t === tactic ? 'ce-pill on' : 'ce-pill'}
                    disabled={t === tactic}
                    onClick={() => setTactic(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>

              <h2 className="ce-h2">
                Substitutions <span>{subsLeft} left</span>
              </h2>
              <p className="ce-note">
                {subsLeft <= 0
                  ? 'You have used all five.'
                  : 'Tap a player on the pitch, then a substitute, then Swap.'}
              </p>

              <SubPicker
                squad={SQUAD}
                pickedOff={pickedOff}
                pickedOn={pickedOn}
                setPickedOff={setPickedOff}
                setPickedOn={setPickedOn}
                disabled={subsLeft <= 0}
                legs={legs}
                /* one man sent off, so the sheet can be seen marking him and
                   refusing the tap (18 November) */
                sentOff={(id) => id === SQUAD[3].id}
              />

              <SwapBox
                off={SQUAD.find((p) => p.id === pickedOff) ?? null}
                on={SQUAD.find((p) => p.id === pickedOn) ?? null}
                label="Swap"
                /* what the live page ends up with once its POST returns: one
                   fewer substitution, and both picks cleared */
                onConfirm={() => { setSubsLeft((n) => Math.max(0, n - 1)); setPickedOff(null); setPickedOn(null) }}
                onCancel={() => { setPickedOff(null); setPickedOn(null) }}
                disabled={false}
              />

              <div className="ce-donebar">
                {/* the live page resumes the match here; the fixture goes back
                    to ordinary play, which is what the manager sees */}
                <button className="ce-choice done" onClick={() => setPhase('first')}>
                  Done — restart play ({left}s)
                </button>
              </div>
            </>
          ) : phase === 'whistle' ? (
            <>
              <div className="ce-pausebar">
                <strong>Half time &middot; 47&rsquo;</strong>
                <span>24s</span>
              </div>

              <PlanOutcome results={outcomeOfPlan()} firing={false} />

              {/* copied for layout: the half-time talk */}
              <div className="ce-htalk">
                <p className="ce-htalkread">
                  <b>You are ahead.</b>
                  <span>Say something before they go back out.</span>
                </p>
                <div className="ce-tactics4">
                  {HALF_TALKS.map((t) => (
                    <button key={t.choice} className="ce-pill" onClick={() => setTalk(t.label)}>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              {talk && <p className="ce-note">You told them: {talk.toLowerCase()}.</p>}

              <h2 className="ce-h2">
                Substitutions <span>{Math.max(0, 5 - outcomeOfPlan().filter((r) => r.ok).length)} left</span>
              </h2>
              <p className="ce-note">
                Tap a player on the pitch, then a substitute, then Swap.
              </p>

              <div className="ce-donebar">
                <button className="ce-choice done">Done — restart play (24s)</button>
              </div>
            </>
          ) : (
            <>
            {/* normal play: the real dugout, shape select and pills */}
            <div className="ce-dugout">
              <label className="ce-shapepick">
                <span>Shape</span>
                <select value={shape} onChange={(e) => setShape(e.target.value)}>
                  {Object.keys(FORMATIONS).map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </label>
              <div className="ce-tactics4">
                {TACTICS.map((t) => (
                  <button
                    key={t}
                    className={t === tactic ? 'ce-pill on' : 'ce-pill'}
                    disabled={t === tactic}
                    onClick={() => setTactic(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <button
              className="ce-pill wide"
              disabled={pausesLeft <= 0 || subsLeft <= 0}
              onClick={() => { setPausesLeft((p) => Math.max(0, p - 1)); setPhase('paused') }}
            >
              {pausesLeft > 0
                ? `Substitutions · ${subsLeft} left · ${pausesLeft} pause${pausesLeft === 1 ? '' : 's'}`
                : 'No pauses left'}
            </button>

            <SubPlanner
              squad={SQUAD}
              plan={plan}
              subsLeft={5}
              note={note}
              working={false}
              pickedOff={pickedOff}
              pickedOn={pickedOn}
              setPickedOff={setPickedOff}
              setPickedOn={setPickedOn}
              onAdd={addToPlan}
              onRemove={(i) => {
                setPlan(plan.filter((_, k) => k !== i))
                setNote(null)
              }}
              legs={legs}
              sentOff={(id) => id === SQUAD[3].id}
            />
            </>
          )}
        </section>
      </div>
    </main>
  )
}
