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
 *   generated  REAL generateProspect output, drawn fresh on every reload
 *
 * ILLUSTRATION OR OUTPUT -- THE PAGE SAYS WHICH. Every case but the last is
 * written by hand, and hand-written rows are chosen to sit on the states the
 * screen has to handle, not to be a fair sample of anything. So the page
 * carries a banner saying so, and ?case=generated runs the real generator for
 * a Bronze club so the two can be compared side by side. Reload it: the
 * mixture changes, and most reloads contain nobody special, which is the
 * honest shape of a 1-in-100 chance.
 *
 * THE HAND-WRITTEN SIX are a realistic MIXTURE under the weighted bands in
 * lib/academy.ts: two who top out in the fifties, two in the sixties and
 * seventies, one Outstanding and one Exceptional. A real intake of three
 * would rarely look this good. It is a showcase of the range, on purpose.
 */

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import AcademyScreen from '../../../components/AcademyScreen'
import type { Prospect } from '../../../components/AcademyScreen'
import { generateProspect, type Position } from '../../../lib/playerGenerator'
import { bandOf } from '../../../lib/academy'
import { rolloverGateIso } from '../../../lib/rolloverGate'

const CLUB = 'Da Newbreed FC'

/**
 * A real season end, put through the real gate -- so this page shows what the
 * live one would, rather than a hand-picked instant that happens to look
 * right. 2026-11-22T23:59Z is the shape production stores; the gate it
 * describes is the Sunday at 22:00 WAT, which is 21:00 UTC.
 */
const NEXT_ROLLOVER = rolloverGateIso('2026-11-22T23:59:00Z')

const SIX: Prospect[] = [
  // Useful: the ordinary case, and the one most of them are
  { id: 'a1', name: 'E. Okonkwo', age: 20, position: 'CAM', overall_rating: 58, potential_rating: 74, profile: 'Playmaker', training_focus: true },
  // Exceptional, 90+: about one boy in a hundred. Worth a focus place for years
  { id: 'a2', name: 'A. Touré', age: 18, position: 'ST', overall_rating: 51, potential_rating: 92, profile: 'Poacher', training_focus: true },
  // Limited: he will not make it, and the number says so plainly
  { id: 'a3', name: 'I. Mensah', age: 17, position: 'GK', overall_rating: 49, potential_rating: 61, profile: 'Sweeper Keeper', training_focus: false },
  { id: 'a4', name: 'K. Adeyemi', age: 17, position: 'LB', overall_rating: 50, potential_rating: 58, profile: 'Overlapper', training_focus: false },
  // Outstanding, in the 80s: roughly one boy in fourteen
  { id: 'a5', name: 'D. Nwachukwu', age: 16, position: 'CB', overall_rating: 48, potential_rating: 86, profile: 'Stopper', training_focus: false },
  // no potential recorded at all: the row must still read sensibly
  { id: 'a6', name: 'B. Owusu', age: 16, position: 'CM', overall_rating: 48, potential_rating: null, profile: null, training_focus: false },
]

const EIGHT: Prospect[] = [
  ...SIX,
  // Good, mid-seventies: one in five
  { id: 'a7', name: 'M. Sarr', age: 19, position: 'RW', overall_rating: 54, potential_rating: 79, profile: 'Winger', training_focus: false },
  { id: 'a8', name: 'C. Eze', age: 18, position: 'CDM', overall_rating: 52, potential_rating: 66, profile: 'Ball-Winner', training_focus: false },
]

/** two in their last season -- the warning, and the warning on a focused boy */
const AGEING: Prospect[] = [
  { id: 'b1', name: 'S. Babatunde', age: 20, position: 'CB', overall_rating: 61, potential_rating: 72, profile: 'Stopper', training_focus: true },
  { id: 'b2', name: 'P. Boateng', age: 20, position: 'LM', overall_rating: 55, potential_rating: 58, profile: 'Workhorse', training_focus: false },
  { id: 'b3', name: 'T. Oyelaran', age: 17, position: 'RB', overall_rating: 49, potential_rating: 70, profile: 'Overlapper', training_focus: false },
]

/** six real draws for a Bronze club, exactly as the generator makes them */
function drawSix(): Prospect[] {
  const spots: Position[] = ['GK', 'CB', 'LB', 'CM', 'RW', 'ST']
  return spots.map((position, i) => {
    const g = generateProspect('Bronze', position)
    return {
      id: `g${i}`,
      name: g.name,
      age: g.age,
      position: g.position,
      overall_rating: g.overall_rating,
      potential_rating: g.potential_rating,
      profile: g.profile ?? null,
      training_focus: false,
    }
  })
}

export default function DevAcademy() {
  const params = useSearchParams()
  const which = params.get('case') ?? 'normal'

  const start =
    which === 'generated'
      ? []
      : which === 'full'
        ? EIGHT
        : which === 'ageing'
          ? AGEING
          : which === 'empty'
            ? [] : SIX

  const [prospects, setProspects] = useState<Prospect[]>(start)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [squad, setSquad] = useState(which === 'squadfull' ? 28 : 22)
  const inFlight = useRef(false)

  /**
   * REAL OUTPUT, AND IT HAS TO BE DRAWN AFTER MOUNT.
   *
   * This page is statically prerendered, so drawing during render made the
   * server's six and the browser's six different and React refused to
   * hydrate -- caught by the console, not by eye. Drawing in an effect means
   * the server renders an empty list and the browser fills it, which is both
   * correct and honest: these numbers exist only in the browser.
   *
   * Six rather than three, because three is too few to show a spread at all.
   */
  useEffect(() => {
    if (which !== 'generated') return
    let alive = true
    // the draw is handed to a microtask for the same reason the training page
    // splits reading from applying: react-hooks/set-state-in-effect fires on a
    // setState called straight from an effect body. `alive` also stops a draw
    // landing on a screen the reader has already left.
    Promise.resolve().then(() => {
      if (alive) setProspects(drawSix())
    })
    return () => {
      alive = false
    }
  }, [which])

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
      nextIntakeAt={NEXT_ROLLOVER}
      prospects={prospects}
      banner={
        which === 'generated'
          ? prospects.length === 0
            ? 'GENERATED. Drawing six real generateProspect() prospects for a Bronze club\u2026'
            : `GENERATED. Real generateProspect() draws for a Bronze club, made fresh in your browser on load -- ${prospects
                .map((d) => `${d.potential_rating} ${bandOf(d.potential_rating ?? 0)}`)
                .join(', ')}. Reload for another six.`
          : 'ILLUSTRATIVE. These rows are written by hand to show the screen\u2019s states and the full range of ceilings. They are not generator output, and a real intake of three would rarely look this good. Use ?case=generated for the real thing.'
      }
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
