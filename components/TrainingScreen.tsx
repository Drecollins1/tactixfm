'use client'

/**
 * Tactix FM — the Training screen.
 *
 * Everything visible at /training, with no session and no fetching in it, so
 * the same markup can be shown filled with invented players at /dev/training.
 * app/training/page.tsx is the half that can reach the database.
 *
 * WHY THIS SCREEN EXISTS (Ola, 28 October: "I find it very difficult to
 * locate a particular player and change his training focus").
 *
 * There was no training screen. Focus was a button inside the squad page --
 * reachable only after tapping a player, on a page whose job is picking the
 * eleven, where that same tap is the first half of a SWAP
 * (app/squad/page.tsx:375). Tapping a second man to look at him proposed a
 * change to your side instead.
 *
 * Measured on production the same day, which is what decided the shape:
 *
 *   9 of 15 human clubs had NO player on focus at all
 *   45% of the 31 slots managers had bought were in use
 *   3 of the 14 focused men were already at their potential, where
 *     lib/ageing.ts gives them nothing
 *
 * So the problem was never scrolling -- reserves lists run 0 to 7 men. It was
 * that the control was invisible, that "who is on focus?" could only be
 * answered by tapping all twenty-five men one at a time, and that nothing
 * said which of them the rollover would actually grow.
 *
 * Hence: focused men together at the top, a search and four position chips,
 * the switch on the man's own row, and one line per player saying what focus
 * changes for HIM, from lib/trainingBands.ts.
 *
 * NOT CHANGED, deliberately: the cap is still set_training_focus(), which
 * locks the club and raises FOCUS_FULL; the hub is still upgrade_training()
 * at training_cost()'s prices; the squad page's own focus button still works.
 * This screen shows the limit before it is hit instead of after.
 */

import { useMemo, useState } from 'react'
import {
  trainingBand,
  growsWithoutPlaying,
  groupOf,
  matchesSearch,
  POS_GROUPS,
} from '../lib/trainingBands'
import type { PosGroup } from '../lib/trainingBands'

export interface TrainingPlayer {
  id: string
  name: string
  age: number | null
  position: string
  squad_role: string | null
  overall_rating: number
  potential_rating: number | null
  training_focus: boolean | null
}

export interface TrainingScreenProps {
  clubName: string
  /** clubs.training_facilities_level: 1 to 5, and the number of focus slots */
  hubLevel: number
  slots: number
  coins: number
  /** training_cost(level + 1); null above level 5, where the hub is finished */
  hubNextCost: number | null
  players: TrainingPlayer[]
  loading: boolean
  error: string | null
  flash: string | null
  /** the one man whose switch is in flight, so only his row shows it busy */
  savingId: string | null
  upgrading: boolean
  onFocus: (id: string, on: boolean) => void
  onUpgrade: () => void
}

const fmt = (n: number) => n.toLocaleString('en-GB')

export default function TrainingScreen({
  clubName,
  hubLevel,
  slots,
  coins,
  hubNextCost,
  players,
  loading,
  error,
  flash,
  savingId,
  upgrading,
  onFocus,
  onUpgrade,
}: TrainingScreenProps) {
  const [term, setTerm] = useState('')
  const [group, setGroup] = useState<PosGroup | null>(null)

  const onFocusNow = useMemo(() => players.filter((p) => p.training_focus), [players])
  const used = onFocusNow.length
  const full = used >= slots

  /**
   * ONE SAVE AT A TIME, AND IT SHOWS.
   *
   * The page serialises these -- set_training_focus() locks the club, so
   * they would serialise in the database anyway -- and a tap made while
   * one is in flight is dropped. A dropped tap on a switch that still
   * looks tappable is a switch that feels broken, so while any save is
   * running none of them are live. Only the row being saved says so.
   */
  const saving = savingId !== null

  /** how many sit in each group, so a chip can say so before it is pressed */
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const p of players) {
      const g = groupOf(p.position)
      c[g] = (c[g] ?? 0) + 1
    }
    return c
  }, [players])

  const shown = useMemo(
    () =>
      players.filter(
        (p) => matchesSearch(p.name, term) && (group === null || groupOf(p.position) === group),
      ),
    [players, term, group],
  )

  const maxed = hubNextCost === null
  const affordable = hubNextCost !== null && coins >= hubNextCost


  /** The four lines, said in words on the filter (the groups are lib/trainingBands'). */
  const LINE: Record<PosGroup, string> = { GK: 'Keepers', DEF: 'Defence', MID: 'Midfield', FWD: 'Attack' }

  if (loading) {
    return (
      <main className="txg tr">
        <style>{css}</style>
        <header className="txg-head">
          <div><h1 className="txg-title">Training</h1></div>
        </header>
        <p className="tr-quiet">Loading your training hub.</p>
      </main>
    )
  }

  return (
    <main className="txg tr">
      <style>{css}</style>

      <header className="txg-head">
        <div className="tr-headtext">
          <h1 className="txg-title">Training</h1>
          <p className="txg-sub">
            {clubName} &middot; Put a player on focus and he develops faster, or declines slower,
            at the next rollover.
          </p>
        </div>
        {/* find anybody by line: the four groups, each saying how many sit in it */}
        <div className="txg-seg tr-lines" role="group" aria-label="Filter by position">
          <button type="button" className={group === null ? 'on' : ''} aria-pressed={group === null} onClick={() => setGroup(null)}>
            All <small>{players.length}</small>
          </button>
          {POS_GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              className={group === g ? 'on' : ''}
              aria-pressed={group === g}
              onClick={() => setGroup(group === g ? null : g)}
            >
              <span className="tr-wide">{LINE[g]}</span>
              <span className="tr-narrow">{g}</span> <small>{counts[g] ?? 0}</small>
            </button>
          ))}
        </div>
      </header>

      <div className="tr-body">
        <section className="txg-card tr-card" aria-label="Your squad">
          <div className="tr-tools">
            {/* find anybody, by name */}
            <div className="tr-find">
              <label htmlFor="tr-search" className="tr-sr">Search your squad by name</label>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4" /></svg>
              <input
                id="tr-search"
                type="search"
                value={term}
                placeholder="Search your squad"
                onChange={(e) => setTerm(e.target.value)}
              />
              {term ? (
                <button type="button" className="tr-clear" onClick={() => setTerm('')} aria-label="Clear the search">
                  <span>&times;</span>
                </button>
              ) : null}
            </div>
            <span className="tr-count">
              {shown.length === players.length ? `${players.length} players` : `${shown.length} of ${players.length}`}
            </span>
          </div>

          {error ? <p className="tr-error" role="alert">{error}</p> : null}
          {flash ? <p className="tr-flash" role="status">{flash}</p> : null}

          <div className="tr-row tr-th" aria-hidden="true">
            <span>Player</span><span>Pos</span><span>Age</span><span>Now &rarr; potential</span><span>What focus changes</span><span />
          </div>

          {shown.length === 0 ? (
            <p className="tr-empty">Nobody in your squad matches that.</p>
          ) : (
            <ul className="tr-list">
              {shown.map((p) => {
                const band = trainingBand(p)
                const on = Boolean(p.training_focus)
                const savingThis = savingId === p.id
                // The cap is the database's; this only stops a tap that could
                // not succeed, and says which it is.
                const blocked = !on && full
                const pot = p.potential_rating ?? p.overall_rating
                // the bar runs from the engine's floor of 40 to his ceiling
                const nowW = pot > 40 ? Math.max(4, Math.min(100, ((p.overall_rating - 40) / (pot - 40)) * 100)) : 100
                return (
                  // The ROW is never dimmed. Only the button is: a man who
                  // cannot be focused right now is still a man whose name,
                  // rating and ceiling the manager is reading in order to
                  // decide who to take off (Ola, 28 October).
                  <li key={p.id} className={`tr-row${on ? ' on' : ''}`}>
                    <span className="tr-who">
                      <span className="tr-nm">{p.name}</span>
                      <small>{p.squad_role ?? 'Reserve'}</small>
                    </span>
                    <span className="tr-pos">{p.position}</span>
                    <span className="tr-age">{p.age ?? '—'}</span>
                    {/*
                      TWO NUMBERS THAT SAY WHICH IS WHICH (Ola, 28 October:
                      "74 OVR · 86 POT, rather than two unexplained numbers").
                      Rating, a bar towards the ceiling, then the ceiling.
                    */}
                    <span className="tr-rate" aria-label={`${p.overall_rating} now, potential ${pot}`}>
                      <b>{p.overall_rating}</b>
                      <span className="tr-bar"><i style={{ width: `${nowW.toFixed(0)}%` }} /></span>
                      <span className="tr-pot">{pot}</span>
                    </span>
                    <span className={`tr-band ${band.worth ? 'good' : 'warn'}`}>
                      {savingThis ? 'Saving…' : band.says}
                      {!savingThis && growsWithoutPlaying(band, p.squad_role) ? ' · even without playing' : ''}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={`Training focus for ${p.name}`}
                      className={`tr-fb${on ? ' on' : ''}${savingThis ? ' saving' : ''}`}
                      disabled={saving || blocked}
                      onClick={() => onFocus(p.id, !on)}
                    >
                      {savingThis ? 'Saving…' : on ? 'On focus' : blocked ? 'No place free' : 'Put on focus'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <aside className="tr-side">
          {/*
            THE BUDGET, NEVER A MYSTERY. The old page showed "(2/3)" on the
            button of whoever happened to be tapped, so the only way to learn
            how many slots were left was to tap somebody. It is the first
            thing in the rail, with who holds them under it.
          */}
          <section className={`txg-card tr-places${full ? ' full' : ''}`} aria-label="Focus places">
            <p className="txg-lab">On focus now</p>
            <p className="tr-big">
              {used} <span>of {slots} in use</span>
            </p>
            <span className="tr-pips" aria-hidden="true">
              {Array.from({ length: slots }, (_, i) => (
                <i key={i} className={i < used ? (full ? 'gold' : 'on') : ''} />
              ))}
            </span>

            {/*
              SAID ONCE, HERE (Ola, 28 October: "avoid repeating 'Hub full --
              take someone off first' underneath every player. Show that
              explanation once prominently near the Training Hub").
            */}
            {full ? (
              <p className="tr-hubfull" role="status">
                <b>Your hub is full.</b> Take someone off focus to make room
                {maxed ? '' : ', or build the hub up'}.
              </p>
            ) : null}

            {used === 0 ? (
              <p className="tr-note">
                Nobody is on training focus. You have {slots} slot{slots === 1 ? '' : 's'} going unused —
                turn one on and he develops faster at the end of the season.
              </p>
            ) : (
              <ul className="tr-focused">
                {onFocusNow.map((p) => {
                  const band = trainingBand(p)
                  return (
                    <li key={p.id} className={band.worth ? '' : 'waste'}>
                      <span className="tr-fpos">{p.position}</span>
                      <span className="tr-fwho">
                        <span className="tr-nm">
                          {p.name}
                          {band.worth ? null : (
                            <em className="tr-tag">
                              {p.overall_rating} of {p.potential_rating ?? p.overall_rating}
                            </em>
                          )}
                        </span>
                        {band.worth ? null : <small>{band.says}</small>}
                      </span>
                      <button type="button" className="tr-off" onClick={() => onFocus(p.id, false)} disabled={saving}>
                        {savingId === p.id ? 'Saving…' : 'Take off'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="txg-card tr-hub" aria-label="Training hub">
            <div className="tr-hubhead">
              <p className="txg-lab">Training hub</p>
              <span className="txg-coin-amt">
                <span className="txg-coin" aria-hidden="true" /> {fmt(coins)}
              </span>
            </div>
            <p className="tr-level">
              Level {hubLevel}
              <span>{slots} focus place{slots === 1 ? '' : 's'}</span>
            </p>
            {/*
              AT LEVEL 5 THERE IS NOTHING TO SELL (Ola, point 7). training_cost()
              returns NULL above 5 and upgrade_training() raises CAPPED, so a
              button here could only ever fail. It says the hub is finished.
            */}
            {maxed ? (
              <p className="tr-maxed">Fully upgraded</p>
            ) : (
              <>
                <button
                  type="button"
                  className="txg-btn cta tr-build"
                  onClick={onUpgrade}
                  disabled={upgrading || !affordable}
                  title={affordable ? undefined : `You need ${fmt(hubNextCost ?? 0)} coins`}
                >
                  {upgrading ? 'Building…' : `Build up · ${fmt(hubNextCost ?? 0)}`}
                </button>
                {!affordable ? (
                  <p className="tr-short">{fmt((hubNextCost ?? 0) - coins)} short of the next level</p>
                ) : (
                  <p className="tr-note">One more focus place for every level.</p>
                )}
              </>
            )}
          </section>

          <p className="tr-foot">
            A focused player develops at the end of the season. Nothing here is guaranteed — focus
            changes what the rollover adds, and no player ever grows past his ceiling.
          </p>
        </aside>
      </div>
    </main>
  )
}

const css = `
/* ==========================================================================
   Training, Night, landscape (December 2026). The squad on the left with a
   focus button on every row; how many places are in use, who holds them,
   and the hub on the right.
   ========================================================================== */
main.tr { height: 100dvh; display: flex; flex-direction: column; gap: .75rem; }
main.tr .txg-head { margin-bottom: 0; flex: none; }
.tr-headtext { min-width: 0; }
.tr-headtext .txg-sub { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; line-height: 1.3; }
.tr-lines { flex: none; }
.tr-lines small { margin-left: .2rem; font-size: .75rem; opacity: .7; }
.tr-narrow { display: none; }
.tr-quiet { color: var(--tx-muted); }
.tr-body { flex: 1; min-height: 14rem; display: grid; grid-template-columns: minmax(0, 1fr) minmax(15rem, 18.75rem); gap: .75rem; }

/* ------------------------------------------------------------ the squad */
.tr-card { min-height: 0; display: flex; flex-direction: column; padding: .625rem .625rem .5rem; }
.tr-tools { flex: none; display: flex; align-items: center; justify-content: space-between; gap: .75rem; padding: .125rem .25rem .5rem; }
.tr-find { position: relative; flex: 1; max-width: 20rem; }
.tr-find svg { position: absolute; left: .7rem; top: 50%; width: 1rem; height: 1rem; transform: translateY(-50%); fill: none; stroke: var(--tx-muted); stroke-width: 2; stroke-linecap: round; }
.tr-find input {
  width: 100%; min-height: 2.5rem; padding: 0 2.25rem 0 2.2rem; border-radius: .625rem; border: 1px solid var(--tx-rule);
  background: var(--tx-sunk); color: var(--tx-text); font: 500 .9375rem var(--tx-body);
}
.tr-find input::placeholder { color: var(--tx-muted); }
.tr-find input::-webkit-search-cancel-button { display: none; }
.tr-clear {
  position: absolute; right: .3rem; top: 50%; transform: translateY(-50%); width: 2rem; height: 2rem;
  border: 0; border-radius: .4rem; background: transparent; color: var(--tx-muted); font-size: 1.25rem; cursor: pointer;
}
.tr-count { font-size: .8125rem; color: var(--tx-muted); white-space: nowrap; }
.tr-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.tr-error, .tr-flash { flex: none; margin: 0 .25rem .5rem; padding: .5rem .75rem; border-radius: .625rem; font-size: .875rem; }
.tr-error { background: rgba(225, 29, 72, .14); border-left: 3px solid var(--tx-danger); color: #FECDD3; }
.tr-flash { background: rgba(124, 196, 250, .12); border-left: 3px solid var(--tx-good); color: #D6ECFD; }
.tr-empty { margin: .75rem; color: var(--tx-muted); font-size: .9375rem; }

.tr-row {
  display: grid; grid-template-columns: minmax(0, 1fr) 2.75rem 2.25rem 7.5rem minmax(0, 1.3fr) 6.75rem;
  gap: .75rem; align-items: center; padding: .45rem .75rem; border-radius: .625rem; font-size: .9375rem;
}
.tr-th { flex: none; padding-top: .2rem; padding-bottom: .2rem; font-size: .75rem; font-weight: 600; color: var(--tx-muted); }
.tr-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.tr-list > .tr-row:nth-child(odd) { background: var(--tx-panel2); }
.tr-list > .tr-row.on { background: #3A2C6B; }
.tr-who { min-width: 0; display: flex; flex-direction: column; }
.tr-nm { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tr-who small { font-size: .6875rem; color: var(--tx-muted); }
.tr-pos, .tr-age { font-size: .875rem; color: var(--tx-muted); }
.tr-rate { display: flex; align-items: center; gap: .5rem; }
.tr-rate b { font-weight: 700; font-variant-numeric: tabular-nums; }
.tr-bar { position: relative; flex: 1; height: .375rem; border-radius: .2rem; background: var(--tx-sunk); overflow: hidden; }
.tr-bar i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--tx-accent); border-radius: .2rem; }
.tr-pot { color: var(--tx-muted); font-variant-numeric: tabular-nums; }
.tr-band { font-size: .8125rem; line-height: 1.3; }
.tr-band.good { color: var(--tx-good); }
.tr-band.warn { color: var(--tx-low); }
.tr-fb {
  min-height: 2.25rem; padding: 0 .75rem; border-radius: 999px; border: 1px solid #4A4870;
  background: transparent; color: var(--tx-text); font: 700 .8125rem var(--tx-body); cursor: pointer; white-space: nowrap;
}
.tr-fb:hover:not(:disabled) { border-color: var(--tx-accent); }
.tr-fb.on { background: var(--tx-hi); border-color: var(--tx-hi); color: #FFFFFF; }
.tr-fb:disabled { color: var(--tx-muted); cursor: default; }
.tr-fb.on:disabled { color: #FFFFFF; opacity: .7; }
.tr-fb.saving { opacity: .6; }

/* ------------------------------------------------------------ the rail */
.tr-side { min-height: 0; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: .75rem; }
.tr-side > .txg-card { flex: none; display: flex; flex-direction: column; gap: .55rem; }
.tr-big { margin: 0; font: 700 2.5rem/1 var(--tx-cond); }
.tr-big span { font-size: 1.375rem; color: var(--tx-muted); }
.tr-pips { display: flex; gap: .375rem; }
.tr-pips i { flex: 1; height: .5rem; border-radius: .25rem; background: var(--tx-sunk); }
.tr-pips i.on { background: var(--tx-accent); }
.tr-pips i.gold { background: var(--tx-coin); }
.tr-places.full { border-color: rgba(250, 204, 21, .45); }
.tr-hubfull { margin: 0; padding: .45rem .6rem; border-radius: .5rem; background: rgba(250, 204, 21, .1); color: #FDE68A; font-size: .8125rem; line-height: 1.4; }
.tr-hubfull b { color: var(--tx-coin); }
.tr-note { margin: 0; font-size: .8125rem; line-height: 1.4; color: var(--tx-muted); }
.tr-focused { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .3rem; }
.tr-focused li { display: grid; grid-template-columns: 2.25rem minmax(0, 1fr) auto; gap: .5rem; align-items: center; padding: .35rem .4rem .35rem .5rem; border-radius: .5rem; background: var(--tx-panel2); }
.tr-focused li.waste { box-shadow: inset 3px 0 0 var(--tx-low); }
.tr-fpos { font: 700 .75rem/1 var(--tx-cond); color: var(--tx-accent); }
.tr-focused li.waste .tr-fpos { color: var(--tx-low); }
.tr-fwho { min-width: 0; display: flex; flex-direction: column; }
.tr-fwho .tr-nm { font-size: .875rem; }
.tr-fwho small { font-size: .6875rem; line-height: 1.3; color: var(--tx-low); }
.tr-tag { margin-left: .35rem; font: 700 .625rem/1 var(--tx-cond); font-style: normal; padding: .15rem .3rem; border-radius: .25rem; background: rgba(251, 146, 60, .16); color: var(--tx-low); }
.tr-off {
  min-height: 2rem; padding: 0 .6rem; border-radius: .5rem; border: 1px solid var(--tx-rule);
  background: transparent; color: var(--tx-text); font: 600 .75rem var(--tx-body); cursor: pointer; white-space: nowrap;
}
.tr-off:hover:not(:disabled) { border-color: var(--tx-accent); }
.tr-off:disabled { opacity: .55; cursor: default; }
.tr-hubhead { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.txg-coin-amt { display: inline-flex; align-items: center; gap: .35rem; font-weight: 700; font-size: .875rem; font-variant-numeric: tabular-nums; }
.tr-level { margin: 0; font: 700 1.5rem/1 var(--tx-cond); display: flex; align-items: baseline; gap: .5rem; }
.tr-level span { font: 500 .8125rem var(--tx-body); color: var(--tx-muted); }
.tr-build { width: 100%; }
.tr-maxed { margin: 0; font-weight: 600; color: var(--tx-good); font-size: .9375rem; }
.tr-short { margin: 0; font-size: .8125rem; color: var(--tx-low); }
.tr-foot { margin: 0; padding: 0 .25rem; font-size: .75rem; line-height: 1.45; color: var(--tx-muted); }

/* A phone held sideways: shorter filter labels, and the band takes the room. */
@media (max-width: 1000px) {
  .tr-wide { display: none; }
  .tr-narrow { display: inline; }
  .tr-row { grid-template-columns: minmax(0, 1fr) 2.25rem 1.75rem 6.5rem minmax(0, 1.3fr) 6.25rem; }
}

/* A desktop window narrower than a phone held sideways: one column. */
@media (max-width: 720px) {
  main.tr { height: auto; min-height: 100dvh; }
  main.tr .txg-head { flex-wrap: wrap; }
  .tr-body { grid-template-columns: minmax(0, 1fr); }
  .tr-side { overflow: visible; order: -1; }
  .tr-list { overflow: visible; }
  .tr-th { display: none; }
  .tr-row { grid-template-columns: minmax(0, 1fr) auto auto; }
  .tr-age, .tr-pos { display: none; }
  .tr-band { grid-column: 1 / -1; }
}
`
