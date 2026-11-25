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

  return (
    <main className="ac">
      <style>{css}</style>
      <p className="ac-top">
        <a href="/dashboard">&larr; Back to your club</a>
      </p>

      <h1 className="ac-title">Academy</h1>
      <p className="ac-sub">{clubName}</p>

      <div className="ac-stats">
        <span>
          <b>
            {prospects.length}
            <i>/{ACADEMY_CAP}</i>
          </b>
          <small>places</small>
        </span>
        <span>
          <b>
            {focusUsed}
            <i>/{slots}</i>
          </b>
          <small>focus</small>
        </span>
        <span className={squadFull ? 'warn' : ''}>
          <b>
            {squad}
            <i>/{squadCap}</i>
          </b>
          <small>senior squad</small>
        </span>
      </div>

      {banner && <p className="ac-banner">{banner}</p>}
      {error && <p className="ac-err">{error}</p>}
      {flash && <p className="ac-flash">{flash}</p>}

      {loading ? (
        <p className="ac-empty">Reading your academy…</p>
      ) : prospects.length === 0 ? (
        <p className="ac-empty">
          Nobody is in your academy yet. {INTAKE} prospects arrive at every rollover, while
          there is room for them{nextIntakeAt ? `, so yours are due ${whenIntake(nextIntakeAt)}` : ''}.
        </p>
      ) : (
        <ul className="ac-list">
          {prospects.map((p) => {
            const last = inFinalSeason(p.age)
            const on = Boolean(p.training_focus)
            const thisBusy = busyId === p.id
            const armed = armedRelease === p.id
            return (
              <li key={p.id} className={`ac-row${on ? ' on' : ''}`}>
                <div className="ac-rowtop">
                  <span className={`ac-pos${on ? ' on' : ''}`}>{p.position}</span>
                  <span className="ac-who">
                    <span className="ac-nm">{p.name}</span>
                    <small className="ac-dim">
                      {p.age ?? '—'} yrs{p.profile ? ` · ${p.profile}` : ''}
                    </small>
                  </span>
                  <span className="ac-rate">
                    <b>
                      {p.overall_rating}
                      <i>OVR</i>
                    </b>
                    <b className="pot">
                      {p.potential_rating ?? p.overall_rating}
                      <i>POT</i>
                    </b>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={`Training focus for ${p.name}`}
                    className={`ac-sw${on ? ' on' : ''}${thisBusy ? ' saving' : ''}`}
                    disabled={busy || (!on && focusFull)}
                    onClick={() => {
                      setArmedRelease(null)
                      onFocus(p.id, !on)
                    }}
                  >
                    <i />
                  </button>
                </div>

                {last && (
                  <p className="ac-warn">
                    Last season here. He leaves at {LEAVE_AT_AGE} unless you promote him.
                  </p>
                )}

                <div className="ac-acts">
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
                </div>

                {/**
                  * SWAP HIM IN FOR SOMEBODY (113).
                  *
                  * One out, one in, one transaction. It is here rather than
                  * beside Promote because it is the answer to a different
                  * question: Promote asks "is there room?", and at 18
                  * players or at 28 there is not — but a SWAP keeps the
                  * number exactly where it is, which is why a club at the
                  * floor can do this and cannot sell first and promote
                  * after.
                  */}
                {outgoing.length > 0 && (
                  <div className="ac-swap">
                    <label htmlFor={`swap-${p.id}`}>Or swap him in for</label>
                    <div className="ac-swaprow">
                      <select
                        id={`swap-${p.id}`}
                        className="ac-sel"
                        disabled={busy}
                        value={swapFor[p.id] ?? ''}
                        onChange={(e) =>
                          setSwapFor({ ...swapFor, [p.id]: e.target.value })}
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
                    </div>
                    <p className="ac-swapnote">
                      The player you choose goes to the market for his value,
                      and {p.name} takes his place. Your squad stays the same
                      size.
                    </p>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {nextIntakeAt && prospects.length > 0 && (
        <p className="ac-next">
          Your next {INTAKE} arrive {whenIntake(nextIntakeAt)}
          {prospects.length >= ACADEMY_CAP
            ? ' \u2014 but your academy is full, so none of them will join unless you make room.'
            : prospects.length + INTAKE > ACADEMY_CAP
              ? ` \u2014 and only ${ACADEMY_CAP - prospects.length} of them will fit.`
              : '.'}
        </p>
      )}

      <p className="ac-foot">
        A promoted player joins your senior squad as a reserve and is worth nothing to sell until
        he has played and seen out a full season with you. A boy who is not promoted leaves at{' '}
        {LEAVE_AT_AGE}; his last season here is the one at {FINAL_SEASON_AGE}. Prospects share your
        club&rsquo;s training-focus places with the first team.
      </p>
    </main>
  )
}

const css = `
.ac{--bg:#050A08;--card:#0B1411;--line:rgba(255,255,255,.075);--line2:rgba(255,255,255,.14);
  --bright:#4BD07A;--lime:#7BE39F;--gold:#E9B44C;--amber:#F2CB85;--red:#E0714F;
  --text:#EAF2EC;--dim:#87A296;
  max-width:560px;margin:0 auto;padding:12px 14px 40px;background:var(--bg);color:var(--text);
  font-family:'Barlow Semi Condensed',system-ui,Arial,sans-serif;min-height:100vh}

.ac-top{margin:0 0 14px;font-size:14px}
.ac-top a{color:var(--dim);text-decoration:none}

.ac-title{font-size:30px;line-height:1;margin:0 0 2px;font-weight:700;letter-spacing:.01em}
.ac-sub{margin:0 0 14px;color:var(--dim);font-size:14px}

.ac-stats{display:flex;gap:8px;margin:0 0 16px}
.ac-stats span{flex:1;background:var(--card);border:1px solid var(--line);border-radius:10px;
  padding:8px 10px;display:flex;flex-direction:column;gap:2px}
.ac-stats b{font-size:19px;font-weight:700;line-height:1}
.ac-stats b i{font-style:normal;font-size:12px;color:var(--dim);font-weight:600}
.ac-stats small{font-size:11px;color:var(--dim);text-transform:uppercase;letter-spacing:.06em}
.ac-stats .warn b{color:var(--amber)}

.ac-banner{background:rgba(233,180,76,.1);border:1px dashed rgba(233,180,76,.45);
  color:var(--amber);border-radius:8px;padding:8px 10px;font-size:13px;line-height:1.45;
  margin:0 0 12px}

.ac-err{background:rgba(224,113,79,.12);border:1px solid rgba(224,113,79,.4);color:#F3B9A5;
  border-radius:8px;padding:8px 10px;font-size:14px;margin:0 0 12px}
.ac-flash{background:rgba(75,208,122,.1);border:1px solid rgba(75,208,122,.35);color:var(--lime);
  border-radius:8px;padding:8px 10px;font-size:14px;margin:0 0 12px}
.ac-empty{color:var(--dim);font-size:15px;line-height:1.5;margin:18px 0}

.ac-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.ac-row{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 11px}
.ac-row.on{border-color:rgba(75,208,122,.4)}

.ac-rowtop{display:flex;align-items:center;gap:9px}
.ac-pos{flex:0 0 38px;text-align:center;font-size:12px;font-weight:700;letter-spacing:.04em;
  border:1px solid var(--line2);border-radius:6px;padding:3px 0;color:var(--dim)}
.ac-pos.on{color:var(--bright);border-color:rgba(75,208,122,.5)}
.ac-who{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}
.ac-nm{font-size:16px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ac-dim{color:var(--dim);font-size:12px}

.ac-rate{display:flex;flex-direction:column;align-items:flex-end;gap:1px;flex:0 0 auto}
.ac-rate b{font-size:16px;font-weight:700;line-height:1.05}
.ac-rate b i{font-style:normal;font-size:9px;color:var(--dim);margin-left:3px;letter-spacing:.06em}
.ac-rate .pot{color:var(--gold);font-size:13px}

.ac-sw{flex:0 0 auto;width:42px;height:24px;border-radius:999px;border:1px solid var(--line2);
  background:#121C18;position:relative;cursor:pointer;padding:0}
.ac-sw i{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;
  background:var(--dim);transition:left .13s ease,background .13s ease}
.ac-sw.on{border-color:rgba(75,208,122,.6);background:rgba(75,208,122,.18)}
.ac-sw.on i{left:21px;background:var(--bright)}
.ac-sw:disabled{opacity:.45;cursor:default}
.ac-sw.saving i{background:var(--amber)}

.ac-warn{margin:8px 0 0;font-size:13px;color:var(--amber);line-height:1.4}

.ac-acts{display:flex;gap:8px;margin:9px 0 0}
.ac-btn{flex:1;padding:9px 0;border-radius:8px;font-size:14px;font-weight:600;cursor:pointer;
  font-family:inherit;border:1px solid var(--line2);background:#121C18;color:var(--text)}
.ac-btn.up{border-color:rgba(75,208,122,.5);color:var(--lime)}
.ac-btn.out{color:var(--dim)}
.ac-btn.out.armed{border-color:rgba(224,113,79,.65);color:var(--red);background:rgba(224,113,79,.12)}
.ac-btn:disabled{opacity:.45;cursor:default}
.ac-swap{margin-top:9px;padding-top:9px;border-top:1px solid var(--line)}
.ac-swap label{display:block;font-size:12px;color:var(--dim);margin-bottom:5px}
.ac-swaprow{display:flex;gap:7px;align-items:stretch}
.ac-sel{flex:1;min-width:0;min-height:40px;padding:0 8px;border-radius:8px;
  border:1px solid var(--line);background:var(--card);color:inherit;font-size:14px}
.ac-btn.swap{flex:0 0 auto;padding:0 16px;min-height:40px}
.ac-swapnote{margin:6px 0 0;font-size:11.5px;line-height:1.35;color:var(--dim)}

.ac-next{margin:14px 0 0;font-size:13px;line-height:1.5;color:var(--lime)}

.ac-foot{margin:20px 0 0;font-size:13px;line-height:1.5;color:var(--dim)}
`
