'use client'

/**
 * Tactix FM — have a look around  (/look-around)
 *
 * THE DOOR THAT DOES NOT ASK FOR AN EMAIL. A visitor who has read the front
 * page knows what we say the game is. This lets them see it: a club of their
 * own for five minutes, a match already kicking off, and the four screens a
 * manager actually spends his week in.
 *
 * WHAT IT IS MADE OF, and this is the point of it: the real screens. The
 * pitch is PitchStage, the one the live match draws on. The formation
 * changer is TacticalPitch with lib/arrangeXi behind it, the component and
 * the arranger a manager uses mid-match. The market is MarketScreen, the
 * same one /market mounts. A preview built out of pretend controls teaches
 * a visitor nothing about this game, and would quietly become a second
 * product to maintain.
 *
 * WHAT IT CANNOT DO. There is no fetch in this subtree, no Supabase client,
 * no route handler, no server action -- the club is a constant in demo.ts
 * and every change a visitor makes lives in React state until they close the
 * tab. That is how "guest actions stay inside the demo" is guaranteed:
 * there is nothing here to write with.
 *
 * AND IT NEVER PRETENDS. The club is called Demo City, the chip beside it
 * says DEMO, the flag under the header says so in a sentence, and anything a
 * visitor "does" answers in a box that says demo in it. The way out is on
 * screen the whole time, at the top and at the foot of every area.
 */

import { useState } from 'react'
import Link from 'next/link'
import { css } from './lookCss'
import { CLUB } from './demo'
import type { Tactic } from '../../lib/engine/types'
import type { Instruction } from '../../lib/instructions'
import DemoMatch from './DemoMatch'
import DemoSquad from './DemoSquad'
import DemoLeague from './DemoLeague'
import DemoTransfers from './DemoTransfers'

type Area = 'match' | 'squad' | 'league' | 'market'

/** The bottom bar's drawings, in the house set: components/Nav.tsx. */
const TABS: { key: Area; label: string; icon: string }[] = [
  {
    key: 'match',
    label: 'Live Match',
    // a pitch: touchline, halfway line, centre circle
    icon: 'M3 5h18v14H3V5Zm9 0v14M12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6Z',
  },
  {
    key: 'squad',
    label: 'Squad',
    icon: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm0 2c-3.3 0-6 1.8-6 4v3h12v-3c0-2.2-2.7-4-6-4Zm8.5-2a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm.5 2c-.8 0-1.6.1-2.3.4 1.1.9 1.8 2.1 1.8 3.6v3h5v-3c0-2.2-2.4-4-4.5-4Z',
  },
  { key: 'league', label: 'League', icon: 'M4 20V10h4v10H4Zm6 0V4h4v16h-4Zm6 0v-7h4v7h-4Z' },
  {
    key: 'market',
    label: 'Transfers',
    icon: 'M4 5h2l2.2 9.2a2 2 0 0 0 2 1.5h6.9a2 2 0 0 0 1.9-1.4L21 8H7m2 12.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  },
]

export default function LookAround() {
  const [area, setArea] = useState<Area>('match')
  /**
   * THE SHAPE, HELD BY THE SHELL so the four areas are one club: a visitor
   * who switches to 4-2-3-1 on the tactical pitch goes back to the match and
   * finds his side playing it.
   */
  const [formation, setFormation] = useState('4-3-3')
  /**
   * AND HIS ORDERS WITH IT. Each area is mounted only while it is open, so
   * a visitor who told his side to attack, read the league table and came
   * back used to find them balanced again -- the demo quietly undoing the
   * one thing he had done. The match restarts from kick-off either way;
   * what he chose should survive the walk.
   */
  const [tactic, setTactic] = useState<Tactic>('balanced')
  const [told, setTold] = useState<Record<string, Instruction>>({})

  /**
   * A NEW AREA STARTS AT THE TOP OF ITSELF.
   *
   * The four areas share one scrolling page, so without this a visitor who
   * had scrolled down the match -- which is easy now the pitch pins and the
   * page under it is long -- opened the league table half way down it, with
   * no heading in sight and nothing to say where he was.
   */
  function show(next: Area) {
    setArea(next)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 })
  }

  return (
    <main className="lk">
      <style>{css}</style>

      <header className="lk-top">
        <Link className="lk-mark" href="/">Tactix FM</Link>
        <span className="lk-chip">DEMO</span>
        <p className="lk-club">{CLUB}</p>
        <a className="lk-cta" href="/signup">Take over a club</a>
      </header>

      {/*
        TWO LENGTHS, BECAUSE THE SHORT PHONE CANNOT AFFORD THE LONG ONE. Six
        lines of flag is sixty pixels, and sixty pixels is the difference
        between a visitor seeing the tactics and having to go looking for
        them. Both say the two things that must be said -- invented, and not
        saved -- and the longer wording is under the controls either way.
      */}
      <p className="lk-flag">
        <span className="brief">
          <b>{CLUB}</b> is a demo club: invented, and nothing you do is saved.
        </span>
        <span className="full">
          <b>{CLUB}</b> is a made-up club in a made-up league: every name,
          result and price in here is invented and nothing you do is saved.
          The football is real — played by the game&rsquo;s own engine, in
          your browser.
        </span>
      </p>

      <nav className="lk-tabs" aria-label="Preview areas">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={area === t.key ? 'on' : undefined}
            aria-current={area === t.key ? 'page' : undefined}
            onClick={() => show(t.key)}
          >
            <svg viewBox="0 0 24 24" className={t.key === 'match' ? 'line' : undefined} aria-hidden="true" focusable="false">
              <path d={t.icon} />
            </svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <div className="lk-body">
        {area === 'match' && (
          <DemoMatch
            formation={formation}
            tactic={tactic}
            onTactic={setTactic}
            told={told}
            onTold={setTold}
          />
        )}
        {area === 'squad' && <DemoSquad formation={formation} onFormation={setFormation} />}
        {area === 'league' && <DemoLeague onSeeMatch={() => show('match')} />}
        {area === 'market' && <DemoTransfers />}

        <div className="lk-doors">
          <a className="lk-cta big" href="/signup">Take over a club</a>
          <p>
            A real club, a real league, your own matches.{' '}
            <a className="plain" href="/login">Already have one?</a>
          </p>
        </div>
      </div>
    </main>
  )
}
