'use client'

/**
 * Tactix FM — the training fixtures page, closed on the live site.
 *
 * WHY EVERY TRAINING TEST HAPPENS HERE. Preview and local both talk to the
 * PRODUCTION Supabase project, and fifteen real managers' squads are in it.
 * Tapping a switch on the real /training would put a real player on focus
 * and change what the rollover does to him. So the screen is driven here
 * instead, against invented players, with onFocus answered by this file and
 * nothing leaving the browser.
 *
 * ?case= picks what the server pretends to be:
 *
 *   normal   level 3, two slots used, every request succeeds   (the default)
 *   full     level 3, all three used -- the blocked state
 *   maxed    level 5, nothing left to buy
 *   reject   every request is refused, so the rollback can be watched
 *   slow     requests take two seconds, so the saving state can be read
 *   empty    level 2, nobody on focus -- what a new manager sees
 *
 * The fixtures are chosen to sit on every boundary in lib/trainingBands.ts,
 * including the two that are easy to get wrong: a man of 23 TODAY, who is
 * aged as 24 and so belongs in the "+1" band, and a man one point below his
 * ceiling, where "adds 1-2" would promise what the cap will not give.
 */

import { useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import TrainingScreen from '../../../components/TrainingScreen'
import type { TrainingPlayer } from '../../../components/TrainingScreen'

const CLUB = 'Da Newbreed FC'

/** age is TODAY's age; the rule uses age + 1. */
const SQUAD: TrainingPlayer[] = [
  // --- under 24 next season, with room: "adds 1-2"
  { id: 'p1', name: 'E. Okonkwo', age: 21, position: 'CAM', squad_role: 'Starting XI', overall_rating: 74, potential_rating: 86, training_focus: true },
  { id: 'p2', name: 'A. Touré', age: 19, position: 'ST', squad_role: 'Reserve', overall_rating: 68, potential_rating: 84, training_focus: false },
  { id: 'p3', name: 'I. Mensah', age: 22, position: 'GK', squad_role: 'Bench', overall_rating: 65, potential_rating: 80, training_focus: false },
  // --- under 24 next season, ONE point of room: "adds 1", not "1-2"
  { id: 'p4', name: 'K. Adeyemi', age: 20, position: 'LW', squad_role: 'Bench', overall_rating: 76, potential_rating: 77, training_focus: false },
  // --- 23 TODAY, so aged as 24: the "+1" band, not "+1-2". The boundary.
  { id: 'p5', name: 'D. Nwachukwu', age: 23, position: 'CM', squad_role: 'Starting XI', overall_rating: 71, potential_rating: 81, training_focus: false },
  // --- 24 to 29, with room
  { id: 'p6', name: 'W. Diallo', age: 26, position: 'LB', squad_role: 'Starting XI', overall_rating: 73, potential_rating: 78, training_focus: false },
  { id: 'p7', name: 'M. Sarr', age: 28, position: 'RB', squad_role: 'Starting XI', overall_rating: 70, potential_rating: 74, training_focus: false },
  // --- at his ceiling under 30: focus buys nothing, and says so
  { id: 'p8', name: 'B. Owusu', age: 27, position: 'CDM', squad_role: 'Starting XI', overall_rating: 74, potential_rating: 74, training_focus: false },
  // --- 29 TODAY, so aged as 30: decline, NOT the ceiling branch
  { id: 'p9', name: 'C. Eze', age: 29, position: 'CB', squad_role: 'Starting XI', overall_rating: 77, potential_rating: 77, training_focus: false },
  // --- 30 and over: slows the decline
  { id: 'p10', name: 'S. Babatunde', age: 31, position: 'CB', squad_role: 'Starting XI', overall_rating: 79, potential_rating: 79, training_focus: true },
  { id: 'p11', name: 'P. Boateng', age: 34, position: 'CF', squad_role: 'Bench', overall_rating: 68, potential_rating: 70, training_focus: false },
  // --- 30 and over, already at the floor of 40: nothing to slow
  { id: 'p12', name: 'T. Oyelaran', age: 35, position: 'RM', squad_role: 'Reserve', overall_rating: 40, potential_rating: 44, training_focus: false },
  // --- a stale potential BELOW the rating: must read as no room, never negative
  { id: 'p13', name: 'F. Kamara', age: 25, position: 'RW', squad_role: 'Bench', overall_rating: 72, potential_rating: 69, training_focus: false },
  // --- no potential recorded at all
  { id: 'p14', name: 'G. Abiodun', age: 24, position: 'GK', squad_role: 'Reserve', overall_rating: 61, potential_rating: null, training_focus: false },
  // --- no age recorded: the rule falls back to 25, so 26 next season
  { id: 'p15', name: 'N. Chukwu', age: null, position: 'CM', squad_role: 'Reserve', overall_rating: 64, potential_rating: 72, training_focus: false },
]

type Case = 'normal' | 'full' | 'maxed' | 'reject' | 'slow' | 'empty'

const SETUP: Record<Case, { level: number; coins: number; nextCost: number | null; focus: string[] }> = {
  normal: { level: 3, coins: 410177, nextCost: 100000, focus: ['p1', 'p10'] },
  full: { level: 3, coins: 12000, nextCost: 100000, focus: ['p1', 'p10', 'p8'] },
  maxed: { level: 5, coins: 410177, nextCost: null, focus: ['p1', 'p10', 'p8'] },
  reject: { level: 3, coins: 410177, nextCost: 100000, focus: ['p1', 'p10'] },
  slow: { level: 3, coins: 410177, nextCost: 100000, focus: ['p1', 'p10'] },
  empty: { level: 2, coins: 5000, nextCost: 50000, focus: [] },
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function DevTraining() {
  const param = (useSearchParams().get('case') ?? 'normal') as Case
  const which: Case = param in SETUP ? param : 'normal'
  const setup = SETUP[which]

  const [players, setPlayers] = useState<TrainingPlayer[]>(() =>
    SQUAD.map((p) => ({ ...p, training_focus: setup.focus.includes(p.id) })),
  )
  const [level, setLevel] = useState(setup.level)
  const [coins, setCoins] = useState(setup.coins)
  const [nextCost, setNextCost] = useState<number | null>(setup.nextCost)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [upgrading, setUpgrading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)

  /**
   * Exactly the optimistic flip, guard and rollback app/training/page.tsx
   * performs -- including the ref. This harness is only worth having while
   * it behaves the way the real page does, and the "5 of 3 slots used" bug
   * was found here precisely because it did.
   */
  const inFlight = useRef(false)

  async function onFocus(id: string, on: boolean) {
    if (inFlight.current) return
    const before = players.find((p) => p.id === id)
    if (!before) return
    inFlight.current = true
    const was = Boolean(before.training_focus)
    const name = before.name

    setPlayers((xs) => xs.map((p) => (p.id === id ? { ...p, training_focus: on } : p)))
    setSavingId(id)
    setError(null)
    setFlash(null)

    await wait(which === 'slow' ? 2000 : 240)

    if (which === 'reject') {
      setPlayers((xs) => xs.map((p) => (p.id === id ? { ...p, training_focus: was } : p)))
      setError('Your training hub is full. Take someone off focus, or build the hub up.')
      inFlight.current = false
      setSavingId(null)
      return
    }

    // what set_training_focus() would answer, counted the same way
    const used = players.filter((p) => (p.id === id ? on : p.training_focus)).length
    setFlash(
      on
        ? `${name} is on training focus. ${used} of ${level} slots used.`
        : `${name} is off training focus.`,
    )
    inFlight.current = false
    setSavingId(null)
  }

  async function onUpgrade() {
    if (upgrading) return
    setUpgrading(true)
    setError(null)
    setFlash(null)
    await wait(which === 'slow' ? 2000 : 320)
    if (which === 'reject') {
      setError('You do not have enough coins for that yet.')
      setUpgrading(false)
      return
    }
    const cost = nextCost ?? 0
    const next = level + 1
    setCoins((c) => c - cost)
    setLevel(next)
    // training_cost(): 20k, 50k, 100k, 180k, then null above level 5
    const prices: Record<number, number | null> = { 2: 20000, 3: 50000, 4: 100000, 5: 180000 }
    setNextCost(prices[next + 1] ?? null)
    setFlash(`Training hub is now level ${next}.`)
    setUpgrading(false)
  }

  return (
    <>
      <p style={{
        margin: 0, padding: '0.6rem 0.9rem', background: 'rgba(233,161,59,.1)',
        borderBottom: '1px solid rgba(233,161,59,.4)', color: '#F0C572',
        fontFamily: "'Barlow Semi Condensed', system-ui, sans-serif",
        fontSize: '0.85rem', fontWeight: 600,
      }}>
        Development only &middot; invented players &middot; nothing leaves the browser &middot; case:{' '}
        {which}
      </p>
      <TrainingScreen
        clubName={CLUB}
        hubLevel={level}
        slots={level}
        coins={coins}
        hubNextCost={nextCost}
        players={players}
        loading={false}
        error={error}
        flash={flash}
        savingId={savingId}
        upgrading={upgrading}
        onFocus={(id, on) => void onFocus(id, on)}
        onUpgrade={() => void onUpgrade()}
      />
    </>
  )
}
