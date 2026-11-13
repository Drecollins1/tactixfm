'use client'

/**
 * Tactix FM — the academy fixtures page, closed on the live site.
 *
 * WHY EVERY ACADEMY TEST HAPPENS HERE. Preview and local both talk to the
 * PRODUCTION Supabase project, and real managers' squads are in it. Tapping
 * Release on the real /academy would DELETE a real row. So the screen is
 * driven here instead, against invented boys, with every action answered by
 * this file and nothing leaving the browser.
 *
 * ?case= picks what the server pretends to be:
 *
 *   normal     six boys, three focus places, two used    (the default)
 *   full       eight boys -- the academy at its cap
 *   squadfull  the senior squad is at 28, so Promote is refused before it is
 *              pressed, which is the one state the database would raise
 *   ageing     two boys in their last season, one of them on focus
 *   empty      nobody in there -- what a brand-new manager sees
 *   reject     every action is refused, so the error line can be read
 *   slow       every action takes two seconds, so the busy state can be read
 */

import { useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import AcademyScreen from '../../../components/AcademyScreen'
import type { Prospect } from '../../../components/AcademyScreen'

const CLUB = 'Da Newbreed FC'

const SIX: Prospect[] = [
  { id: 'a1', name: 'E. Okonkwo', age: 20, position: 'CAM', overall_rating: 58, potential_rating: 74, profile: 'Playmaker', training_focus: true },
  { id: 'a2', name: 'A. Touré', age: 18, position: 'ST', overall_rating: 51, potential_rating: 69, profile: 'Poacher', training_focus: true },
  { id: 'a3', name: 'I. Mensah', age: 17, position: 'GK', overall_rating: 49, potential_rating: 66, profile: 'Sweeper Keeper', training_focus: false },
  { id: 'a4', name: 'K. Adeyemi', age: 17, position: 'LB', overall_rating: 50, potential_rating: 58, profile: 'Overlapper', training_focus: false },
  { id: 'a5', name: 'D. Nwachukwu', age: 16, position: 'CB', overall_rating: 48, potential_rating: 68, profile: 'Stopper', training_focus: false },
  // no potential recorded at all: the row must still read sensibly
  { id: 'a6', name: 'B. Owusu', age: 16, position: 'CM', overall_rating: 48, potential_rating: null, profile: null, training_focus: false },
]

const EIGHT: Prospect[] = [
  ...SIX,
  { id: 'a7', name: 'M. Sarr', age: 19, position: 'RW', overall_rating: 54, potential_rating: 71, profile: 'Winger', training_focus: false },
  { id: 'a8', name: 'C. Eze', age: 18, position: 'CDM', overall_rating: 52, potential_rating: 63, profile: 'Ball-Winner', training_focus: false },
]

/** two in their last season -- the warning, and the warning on a focused boy */
const AGEING: Prospect[] = [
  { id: 'b1', name: 'S. Babatunde', age: 20, position: 'CB', overall_rating: 61, potential_rating: 72, profile: 'Stopper', training_focus: true },
  { id: 'b2', name: 'P. Boateng', age: 20, position: 'LM', overall_rating: 55, potential_rating: 58, profile: 'Workhorse', training_focus: false },
  { id: 'b3', name: 'T. Oyelaran', age: 17, position: 'RB', overall_rating: 49, potential_rating: 70, profile: 'Overlapper', training_focus: false },
]

export default function DevAcademy() {
  const params = useSearchParams()
  const which = params.get('case') ?? 'normal'

  const start =
    which === 'full' ? EIGHT : which === 'ageing' ? AGEING : which === 'empty' ? [] : SIX

  const [prospects, setProspects] = useState<Prospect[]>(start)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [squad, setSquad] = useState(which === 'squadfull' ? 28 : 22)
  const inFlight = useRef(false)

  const slots = 3
  const focusUsed = prospects.filter((p) => p.training_focus).length

  const act = async (id: string, run: () => void, said: string) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusyId(id)
    setFlash(null)
    if (which === 'slow') await new Promise((r) => setTimeout(r, 2000))
    if (which === 'reject') {
      setError('That player is not in your academy.')
    } else {
      setError(null)
      run()
      setFlash(said)
    }
    inFlight.current = false
    setBusyId(null)
  }

  const nameOf = (id: string) => prospects.find((p) => p.id === id)?.name ?? 'He'

  return (
    <AcademyScreen
      clubName={CLUB}
      slots={slots}
      focusUsed={focusUsed}
      squad={squad}
      squadCap={28}
      prospects={prospects}
      loading={false}
      error={error}
      flash={flash}
      busyId={busyId}
      onPromote={(id) =>
        void act(
          id,
          () => {
            setProspects((xs) => xs.filter((p) => p.id !== id))
            setSquad((n) => n + 1)
          },
          `${nameOf(id)} has joined your senior squad as a reserve.`,
        )
      }
      onRelease={(id) =>
        void act(
          id,
          () => setProspects((xs) => xs.filter((p) => p.id !== id)),
          `${nameOf(id)} has left your academy.`,
        )
      }
      onFocus={(id, on) =>
        void act(
          id,
          () =>
            setProspects((xs) => xs.map((p) => (p.id === id ? { ...p, training_focus: on } : p))),
          on ? `${nameOf(id)} is on training focus.` : `${nameOf(id)} is off training focus.`,
        )
      }
    />
  )
}
