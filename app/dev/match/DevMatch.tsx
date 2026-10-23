'use client'

/**
 * Tactix FM — the substitution planner, on its own (development only)
 *
 * Ola, chat 81: "show me the mobile design and results before deployment."
 *
 * The planner only exists during the first half of a live match, on the
 * screen of the manager whose match it is. That is three conditions nobody
 * can conjure on demand, so the one screen a manager will meet under time
 * pressure was also the one nobody could look at.
 *
 * It uses the REAL components and the REAL stylesheet, imported from the
 * match page's own module. A fixtures page wearing different CSS tests
 * nothing worth knowing -- /dev/offers learned that when its own wrapper hid
 * a live page still capped at 448px.
 *
 * It reads nothing and writes nothing. The players are invented, there is no
 * match, and the only thing that happens when you press Add is that a line
 * appears in a list held in this page. There is no code path from here to
 * the database.
 */

import { useState } from 'react'
import { SubPlanner, PlanOutcome, type Man } from '../../../components/SubPlanner'
import { mayAdd, type Planned, type Outcome } from '../../../lib/subQueue'
import { css } from '../../match/[id]/matchCss'

const man = (
  id: string, name: string, position: string, role: string,
  rating: number, freshness: number, injured = 0,
): Man => ({ id, name, position, squad_role: role, overall_rating: rating, freshness, injured_for: injured })

/** A side an hour into a match: legs going, a keeper on the bench, one injury. */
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

/** The same three bands the real screen uses, so a bar means the same thing. */
function legsClass(f: number): string {
  if (f >= 75) return 'fresh'
  if (f >= 45) return 'tiring'
  return 'spent'
}

/** The real screen's legs bar, markup and all, so the fixture is faithful. */
const legs = (p: Man) => {
  const hurt = Number(p.injured_for ?? 0) > 0
  const left = typeof p.freshness === 'number' ? Math.max(0, Math.min(100, p.freshness)) : 100
  return (
    <span className={`ce-legs ${hurt ? 'hurtbar' : legsClass(left)}`}>
      <i style={{ width: `${hurt ? 100 : left}%` }} />
    </span>
  )
}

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
  const [plan, setPlan] = useState<Planned[]>([{ offId: 'st1', onId: 'st3' }])
  const [note, setNote] = useState<string | null>(null)
  const [pickedOff, setPickedOff] = useState<string | null>(null)
  const [pickedOn, setPickedOn] = useState<string | null>(null)
  const [showResults, setShowResults] = useState(false)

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

  return (
    <main className="ce-page">
      <style>{css}</style>
      {/*
        ONE .ce-frame CHILD, like the real screen. .ce-page is a flex row,
        so two siblings here sit side by side and the whole thing reads as a
        desktop two-column layout that the live page never has.
      */}
      <div className="ce-frame live">
        <p className="ce-mark">Substitution planner</p>
        <p className="ce-lede">Invented players. Nothing here reaches the database.</p>

        <section className="ce-bench">
        <button className="ce-ghost" onClick={() => setShowResults((v) => !v)}>
          {showResults ? 'Show the planner (first half)' : 'Show the result (at the whistle)'}
        </button>

        {showResults ? (
          <>
            <div className="ce-pausebar">
              <strong>Half time &middot; 47&rsquo;</strong>
              <span>24s</span>
            </div>
            <PlanOutcome results={RESULTS} firing={false} />
            <p className="ce-note">
              The talk and the manual swap follow underneath, exactly as before.
            </p>
          </>
        ) : (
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
          />
          )}
        </section>
      </div>
    </main>
  )
}
