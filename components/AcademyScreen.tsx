'use client'

/**
 * Tactix FM — the Academy screen.
 *
 * Everything visible at /academy, with no session and no fetching in it, so
 * the same markup can be shown filled with invented boys at /dev/academy.
 * app/academy/page.tsx is the half that can reach the database. Same split as
 * TrainingScreen, and for the same reason: Preview and local both talk to the
 * PRODUCTION Supabase, and real managers' squads are in it.
 *
 * WHAT A MANAGER HAS TO BE ABLE TO SEE HERE, and nothing more in this first
 * version: who is in there, how old, where he plays, what he is now and what
 * he might become, whether he is on a training place, and which boy is in his
 * last season. Two actions: promote, release.
 *
 * RELEASE ASKS TWICE. It deletes a player and cannot be undone, and it sits
 * on the same row as the button that promotes him. One tap arms it, the next
 * does it, and anything else disarms it.
 *
 * THE TWO WARNINGS ARE DIFFERENT THINGS and are kept apart:
 *   - "Last season here" is about the BOY: he ages out at the next rollover.
 *   - "Your senior squad is full" is about the CLUB: promotion is refused by
 *     the database at 28, so the button says so before it is pressed rather
 *     than after.
 */

import { useState } from 'react'
import { ACADEMY_CAP, FINAL_SEASON_AGE, INTAKE, LEAVE_AT_AGE, inFinalSeason } from '../lib/academy'

/**
 * The season's end, in Nigerian time, as the rest of the game says dates.
 * It answers one question for a manager who has just joined and found an
 * empty page: is this broken, or is it not my turn yet?
 */
function whenIntake(iso: string): string {
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return 'at the next rollover'
  return `at the rollover on ${t.toLocaleString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  })} WAT`
}

export interface Prospect {
  id: string
  name: string
  age: number | null
  position: string
  overall_rating: number
  potential_rating: number | null
  profile: string | null
  training_focus: boolean | null
}

export interface AcademyScreenProps {
  clubName: string
  /** clubs.training_facilities_level: the club's focus places, shared with the seniors */
  slots: number
  focusUsed: number
  /** how many men are in the SENIOR squad, and the cap promotion is refused at */
  squad: number
  squadCap: number
  /** seasons.end_date for the running season: when the next intake arrives */
  nextIntakeAt?: string | null
  prospects: Prospect[]
  /**
   * A line above the list saying what these rows ARE. The fixtures page uses
   * it to say, in the page itself rather than in a comment nobody opens,
   * whether a reader is looking at hand-written illustrations or at real
   * generateProspect output. The live page passes nothing and shows nothing.
   */
  banner?: string
  loading: boolean
  error: string | null
  flash: string | null
  /** the one boy whose row has something in flight */
  busyId: string | null
  /** the club's own senior players who could make way for a prospect (113) */
  outgoing?: { id: string; name: string; position: string; overall_rating: number }[]
  onPromote: (id: string) => void
  /** one out, one in, one transaction — the approved atomic replacement */
  onReplace?: (prospectId: string, outgoingId: string) => void
  onRelease: (id: string) => void
  onFocus: (id: string, on: boolean) => void
}

export default function AcademyScreen({
  clubName,
  slots,
  focusUsed,
  squad,
  squadCap,
  nextIntakeAt,
  prospects,
  banner,
  loading,
  error,
  flash,
  busyId,
  outgoing = [],
  onPromote,
  onReplace,
  onRelease,
  onFocus,
}: AcademyScreenProps) {
  const [armedRelease, setArmedRelease] = useState<string | null>(null)
  /** which senior player each prospect would replace, kept per row (113) */
  const [swapFor, setSwapFor] = useState<Record<string, string>>({})

  const squadFull = squad >= squadCap
  const focusFull = focusUsed >= slots
  const busy = busyId !== null

  /** which boy's swap drawer is open (113): one at a time, under his row */
  const [swapOpen, setSwapOpen] = useState<string | null>(null)

  return (
    <main className="txg ac">
      <style>{css}</style>

      <header className="txg-head">
        <div className="ac-headtext">
          <h1 className="txg-title">Academy</h1>
          <p className="txg-sub">{clubName} &middot; Your boys: who they are now and what they might become.</p>
        </div>
        <div className="txg-headside ac-stats">
          <span className="txg-pill">
            <span><b>{prospects.length}</b> / {ACADEMY_CAP} places</span>
          </span>
          <span className="txg-pill">
            <span>Focus <b>{focusUsed}</b> / {slots}</span>
          </span>
          <span className={`txg-pill${squadFull ? ' warn' : ''}`}>
            <span>Senior squad <b>{squad}</b> / {squadCap}</span>
          </span>
        </div>
      </header>

      <section className={`txg-card ac-card${outgoing.length > 0 ? ' swaps' : ''}`} aria-label="Academy players">
        {banner && <p className="ac-banner">{banner}</p>}
        {error && <p className="ac-err" role="alert">{error}</p>}
        {flash && <p className="ac-flash" role="status">{flash}</p>}

        {loading ? (
          <p className="ac-empty">Reading your academy…</p>
        ) : prospects.length === 0 ? (
          <div className="ac-none">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 2 9l10 5 10-5-10-5ZM6 11v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5" /></svg>
            <p className="ac-empty">
              Nobody is in your academy yet. {INTAKE} prospects arrive at every rollover, while
              there is room for them{nextIntakeAt ? `, so yours are due ${whenIntake(nextIntakeAt)}` : ''}.
            </p>
          </div>
        ) : (
          <>
            <div className="ac-row ac-th" aria-hidden="true">
              <span>Player</span><span>Pos</span><span>Age</span><span>Now &rarr; potential</span><span>Training place</span><span />
            </div>
            <ul className="ac-list">
              {prospects.map((p) => {
                const last = inFinalSeason(p.age)
                const on = Boolean(p.training_focus)
                const thisBusy = busyId === p.id
                const armed = armedRelease === p.id
                const open = swapOpen === p.id
                const pot = p.potential_rating ?? p.overall_rating
                // the bar runs from the engine's floor of 40 to his ceiling
                const nowW = pot > 40 ? Math.max(4, Math.min(100, ((p.overall_rating - 40) / (pot - 40)) * 100)) : 100
                return (
                  <li key={p.id} className={`ac-item${on ? ' on' : ''}${armed ? ' armed' : ''}`}>
                    <div className="ac-row">
                      <span className="ac-who">
                        <span className="ac-nm">
                          <span className="ac-name">{p.name}</span>
                          {/* about the BOY: he ages out at the next rollover */}
                          {last && <span className="ac-last">Last season here</span>}
                        </span>
                        <small>
                          {last
                            ? `He leaves at ${LEAVE_AT_AGE} unless you promote him.`
                            : p.profile ?? 'Prospect'}
                        </small>
                      </span>
                      <span className="ac-pos">{p.position}</span>
                      <span className="ac-age">{p.age ?? '—'}</span>
                      <span className="ac-rate" aria-label={`${p.overall_rating} now, potential ${pot}`}>
                        <b>{p.overall_rating}</b>
                        <span className="ac-bar"><i style={{ width: `${nowW.toFixed(0)}%` }} /></span>
                        <span className="ac-pot">{pot}</span>
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        aria-label={`Training focus for ${p.name}`}
                        className={`ac-fb${on ? ' on' : ''}${thisBusy ? ' saving' : ''}`}
                        disabled={busy || (!on && focusFull)}
                        onClick={() => {
                          setArmedRelease(null)
                          onFocus(p.id, !on)
                        }}
                      >
                        {on ? 'On a focus place' : focusFull ? 'No place free' : 'Put on focus'}
                      </button>
                      <span className="ac-acts">
                        <button
                          type="button"
                          className="ac-btn up"
                          disabled={busy || squadFull}
                          onClick={() => {
                            setArmedRelease(null)
                            onPromote(p.id)
                          }}
                        >
                          {thisBusy ? 'Working…' : squadFull ? 'Squad full' : 'Promote'}
                        </button>
                        {/* RELEASE ASKS TWICE: one tap arms it, the next does it */}
                        <button
                          type="button"
                          className={`ac-btn out${armed ? ' armed' : ''}`}
                          disabled={busy}
                          onClick={() => {
                            if (armed) {
                              setArmedRelease(null)
                              onRelease(p.id)
                            } else {
                              setArmedRelease(p.id)
                            }
                          }}
                        >
                          {armed ? 'Release him?' : 'Release'}
                        </button>
                        {outgoing.length > 0 && (
                          <button
                            type="button"
                            className={`ac-btn more${open ? ' on' : ''}`}
                            aria-expanded={open}
                            aria-controls={`swapbox-${p.id}`}
                            aria-label={`Swap ${p.name} in for a senior player`}
                            title="Swap him in for a senior player"
                            disabled={busy}
                            onClick={() => {
                              setArmedRelease(null)
                              setSwapOpen(open ? null : p.id)
                            }}
                          >
                            &#8644;
                          </button>
                        )}
                      </span>
                    </div>

                    {/**
                      * SWAP HIM IN FOR SOMEBODY (113).
                      *
                      * One out, one in, one transaction. Promote asks "is there
                      * room?", and at 18 players or at 28 there is not -- but a
                      * SWAP keeps the number exactly where it is, which is why a
                      * club at the floor can do this and cannot sell first and
                      * promote after. It opens under the row it belongs to.
                      */}
                    {outgoing.length > 0 && open && (
                      <div className="ac-swap" id={`swapbox-${p.id}`}>
                        <label htmlFor={`swap-${p.id}`}>Or swap him in for</label>
                        <select
                          id={`swap-${p.id}`}
                          className="ac-sel"
                          disabled={busy}
                          value={swapFor[p.id] ?? ''}
                          onChange={(e) => setSwapFor({ ...swapFor, [p.id]: e.target.value })}
                        >
                          <option value="">choose a player…</option>
                          {outgoing.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name} · {o.position} · {o.overall_rating}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="ac-btn swap"
                          disabled={busy || !swapFor[p.id]}
                          onClick={() => {
                            const out = swapFor[p.id]
                            if (!out) return
                            setArmedRelease(null)
                            onReplace?.(p.id, out)
                          }}
                        >
                          Swap
                        </button>
                        <p className="ac-swapnote">
                          The player you choose goes to the market for his value, and {p.name} takes
                          his place. Your squad stays the same size.
                        </p>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}

        <div className="ac-footer">
          {nextIntakeAt && prospects.length > 0 && (
            <p className="ac-next">
              Your next {INTAKE} arrive {whenIntake(nextIntakeAt)}
              {prospects.length >= ACADEMY_CAP
                ? ' — but your academy is full, so none of them will join unless you make room.'
                : prospects.length + INTAKE > ACADEMY_CAP
                  ? ` — and only ${ACADEMY_CAP - prospects.length} of them will fit.`
                  : '.'}
            </p>
          )}
          <p className="ac-foot">
            Release asks twice: it removes the boy for good. Promotion is refused once the senior
            squad has {squadCap}. A promoted player joins your senior squad as a reserve and is worth
            nothing to sell until he has played and seen out a full season with you. A boy who is not
            promoted leaves at {LEAVE_AT_AGE}; his last season here is the one at {FINAL_SEASON_AGE}.
            Prospects share your club&rsquo;s training-focus places with the first team.
          </p>
        </div>
      </section>
    </main>
  )
}

const css = `
/* ==========================================================================
   Academy, Night, landscape (December 2026). One card: the boys in a table,
   now against potential, their training place, and promote or release on
   the row. A swap opens under the row it belongs to.
   ========================================================================== */
main.ac { height: 100dvh; display: flex; flex-direction: column; gap: .75rem; }
main.ac .txg-head { margin-bottom: 0; flex: none; }
.ac-headtext { min-width: 0; }
.ac-headtext .txg-sub { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ac-stats { flex: none; flex-wrap: nowrap; }
.ac-stats .txg-pill { white-space: nowrap; }
.ac-stats .txg-pill b { font-weight: 700; }
.ac-stats .txg-pill.warn { color: var(--tx-low); border-color: rgba(251, 146, 60, .5); }

.ac-card { --ac-acts: 14rem; }
.ac-card.swaps { --ac-acts: 17rem; }
.ac-card { flex: 1; min-height: 14rem; display: flex; flex-direction: column; padding: .625rem .625rem .5rem; }
.ac-banner, .ac-err, .ac-flash { flex: none; margin: 0 .25rem .5rem; padding: .45rem .75rem; border-radius: .625rem; font-size: .8125rem; line-height: 1.4; }
.ac-banner { background: rgba(250, 204, 21, .08); border-left: 3px solid var(--tx-coin); color: #FDE68A; }
.ac-err { background: rgba(225, 29, 72, .14); border-left: 3px solid var(--tx-danger); color: #FECDD3; }
.ac-flash { background: rgba(124, 196, 250, .12); border-left: 3px solid var(--tx-good); color: #D6ECFD; }
.ac-empty { margin: .5rem; color: var(--tx-muted); font-size: .9375rem; line-height: 1.45; }
.ac-none { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; max-width: 30rem; margin: 0 auto; }
.ac-none svg { width: 2.75rem; height: 2.75rem; fill: none; stroke: var(--tx-accent); stroke-width: 1.5; stroke-linejoin: round; }

.ac-row {
  display: grid; grid-template-columns: minmax(0, 1fr) 2.75rem 2.25rem 9rem 8.5rem var(--ac-acts);
  gap: .75rem; align-items: center; padding: .55rem .75rem; font-size: .9375rem;
}
.ac-th { flex: none; padding-top: .2rem; padding-bottom: .25rem; font-size: .75rem; font-weight: 600; color: var(--tx-muted); }
.ac-list { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .25rem; }
.ac-item { border-radius: .75rem; }
.ac-item:nth-child(odd) { background: var(--tx-panel2); }
.ac-item.on { background: #2E2452; }
.ac-item.armed { background: #3A1424; }
.ac-who { min-width: 0; display: flex; flex-direction: column; gap: .1rem; }
.ac-nm { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.ac-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-who small { font-size: .75rem; color: var(--tx-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-last {
  flex: none; font: 700 .6875rem/1 var(--tx-cond); letter-spacing: .05em; text-transform: uppercase;
  padding: .25rem .375rem; border-radius: .25rem; background: var(--tx-low); color: #1A0E04;
}
.ac-pos, .ac-age { font-size: .875rem; color: var(--tx-muted); }
.ac-rate { display: flex; align-items: center; gap: .5rem; }
.ac-rate b { font-weight: 700; font-variant-numeric: tabular-nums; }
.ac-bar { flex: 1; height: .375rem; border-radius: .2rem; background: var(--tx-sunk); overflow: hidden; }
.ac-bar i { display: block; height: 100%; background: var(--tx-accent); border-radius: .2rem; }
.ac-pot { color: var(--tx-good); font-weight: 600; font-variant-numeric: tabular-nums; }
.ac-fb {
  justify-self: start; min-height: 2.25rem; padding: 0 .75rem; border-radius: 999px; border: 1px solid #4A4870;
  background: transparent; color: var(--tx-text); font: 700 .8125rem var(--tx-body); cursor: pointer; white-space: nowrap;
}
.ac-fb:hover:not(:disabled) { border-color: var(--tx-accent); }
.ac-fb.on { background: rgba(124, 196, 250, .14); border-color: rgba(124, 196, 250, .55); color: var(--tx-good); }
.ac-fb:disabled { color: var(--tx-muted); cursor: default; }
.ac-fb.on:disabled { color: var(--tx-good); opacity: .7; }
.ac-fb.saving { opacity: .6; }

.ac-acts { display: flex; gap: .5rem; justify-content: flex-end; }
.ac-btn {
  min-height: 2.375rem; padding: 0 .875rem; border-radius: .625rem; border: 1px solid transparent;
  font: 700 .875rem var(--tx-body); cursor: pointer; white-space: nowrap;
}
.ac-btn.up { background: var(--tx-hi); color: #FFFFFF; }
.ac-btn.up:disabled { background: var(--tx-sunk); color: var(--tx-muted); cursor: default; }
.ac-btn.out { background: transparent; color: var(--tx-text); border-color: #4A4870; }
.ac-btn.out:hover:not(:disabled) { border-color: var(--tx-danger); }
.ac-btn.out.armed { background: var(--tx-danger); border-color: var(--tx-danger); color: #FFFFFF; }
.ac-btn.more { width: 2.375rem; padding: 0; background: transparent; color: var(--tx-text); border-color: #4A4870; font-size: 1.05rem; }
.ac-btn.more.on { background: var(--tx-on); border-color: var(--tx-accent); color: var(--tx-accent); }
.ac-btn.swap { background: var(--tx-hi); color: #FFFFFF; }
.ac-btn:disabled { opacity: .55; cursor: default; }
.ac-btn.up:disabled { opacity: 1; }

.ac-swap {
  display: grid; grid-template-columns: auto minmax(0, 16rem) auto minmax(0, 1fr); gap: .5rem .75rem; align-items: center;
  justify-content: start; margin: 0 .75rem .6rem; padding: .55rem .75rem; border-radius: .625rem; background: var(--tx-sunk);
}
.ac-swap label { font-size: .8125rem; font-weight: 600; color: var(--tx-text); }
.ac-sel {
  min-height: 2.375rem; padding: 0 .6rem; border-radius: .5rem; border: 1px solid var(--tx-rule);
  background: var(--tx-panel); color: var(--tx-text); font: 600 .8125rem var(--tx-body);
}
.ac-swapnote { margin: 0; font-size: .75rem; line-height: 1.4; color: var(--tx-muted); }

.ac-footer { flex: none; padding: .5rem .75rem 0; display: flex; flex-direction: column; gap: .25rem; }
.ac-next { margin: 0; font-size: .8125rem; font-weight: 600; color: var(--tx-accent); }
.ac-foot { margin: 0; font-size: .75rem; line-height: 1.45; color: var(--tx-muted); }

/* A phone held sideways: the narrow columns give up a little. */
@media (max-width: 1000px) {
  .ac-row { grid-template-columns: minmax(0, 1fr) 2.25rem 1.75rem 7.5rem 7.75rem var(--ac-acts); gap: .6rem; }
  .ac-swap { grid-template-columns: auto minmax(0, 14rem) auto; }
  .ac-swapnote { grid-column: 1 / -1; }
  .ac-headtext .txg-sub { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
}

/* A desktop window narrower than a phone held sideways: rows stack. */
@media (max-width: 720px) {
  main.ac { height: auto; min-height: 100dvh; }
  main.ac .txg-head { flex-wrap: wrap; }
  .ac-stats { flex-wrap: wrap; }
  .ac-list { overflow: visible; }
  .ac-th { display: none; }
  .ac-row { grid-template-columns: minmax(0, 1fr) auto; }
  .ac-pos, .ac-age { display: none; }
  .ac-acts { grid-column: 1 / -1; justify-content: flex-start; }
  .ac-swap { grid-template-columns: minmax(0, 1fr); }
}
`
