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

  if (loading) {
    return (
      <main className="tr">
        <style>{css}</style>
        <p className="tr-quiet">Loading your training hub.</p>
      </main>
    )
  }

  return (
    <main className="tr">
      <style>{css}</style>

      <header className="tr-head">
        <a href="/dashboard" className="tr-back" aria-label="Back to your club">&#8592;</a>
        <h1>Training</h1>
        <span className="tr-club">{clubName}</span>
      </header>

      {/*
        THE BUDGET, NEVER A MYSTERY. The old page showed "(2/3)" on the
        button of whoever happened to be tapped, so the only way to learn
        how many slots were left was to tap somebody. It sits at the top
        now and is the first thing on the screen.
      */}
      <section className={`tr-hub${full ? ' full' : ''}`} aria-label="Training hub">
        <div className="tr-hubtext">
          <span className="tr-lbl">
            TRAINING HUB &middot; LEVEL {hubLevel}
            {maxed ? ' · FULLY UPGRADED' : full ? ' · FULL' : ''}
          </span>
          <strong>
            <span className="tr-used">{used}</span> of {slots} slot{slots === 1 ? '' : 's'} used
          </strong>
          <span className="tr-pips" aria-hidden="true">
            {Array.from({ length: slots }, (_, i) => (
              <i key={i} className={i < used ? (full ? 'gold' : 'on') : ''} />
            ))}
          </span>
        </div>

        {/*
          AT LEVEL 5 THERE IS NOTHING TO SELL (Ola, point 7). training_cost()
          returns NULL above 5 and upgrade_training() raises CAPPED, so a
          button here could only ever fail. It says the hub is finished.
        */}
        {maxed ? (
          <span className="tr-maxed">Fully<br />upgraded</span>
        ) : (
          <button
            type="button"
            className="tr-build"
            onClick={onUpgrade}
            disabled={upgrading || !affordable}
            title={affordable ? undefined : `You need ${fmt(hubNextCost ?? 0)} coins`}
          >
            {upgrading ? 'Building…' : 'Build up'}
            <small>{fmt(hubNextCost ?? 0)}</small>
          </button>
        )}
      </section>

      {/*
        SAID ONCE, HERE (Ola, 28 October: "avoid repeating 'Hub full --
        take someone off first' underneath every player. Show that
        explanation once prominently near the Training Hub").

        It was on every unfocused row, which is up to twenty-four
        copies of one sentence, and it had pushed out the line saying
        what focus would actually buy that player -- the thing he needs
        in order to choose who to take off.
      */}
      {full ? (
        <p className="tr-hubfull" role="status">
          <b>Your hub is full.</b> Take someone off focus to make room
          {maxed ? '' : ', or build the hub up'}.
        </p>
      ) : null}

      <p className="tr-coins">
        <span className="tr-lbl">COINS</span> <strong>{fmt(coins)}</strong>
        {!maxed && !affordable ? (
          <span className="tr-short">
            {fmt((hubNextCost ?? 0) - coins)} short of the next level
          </span>
        ) : null}
      </p>

      {error ? <p className="tr-error" role="alert">{error}</p> : null}
      {flash ? <p className="tr-flash" role="status">{flash}</p> : null}

      {/* who is on focus, answerable at a glance */}
      <div className="tr-sechead">
        <span className="tr-lbl">ON FOCUS NOW</span>
        <span className={full ? 'tr-gold' : 'tr-green'}>
          {used === 0 ? 'nobody yet' : `${used} of ${slots}${full ? ' · full' : ''}`}
        </span>
      </div>

      {used === 0 ? (
        <p className="tr-empty">
          Nobody is on training focus. You have {slots} slot{slots === 1 ? '' : 's'} going unused —
          turn one on below and he develops faster at the end of the season.
        </p>
      ) : (
        <ul className="tr-focused">
          {onFocusNow.map((p) => {
            const band = trainingBand(p)
            return (
              <li key={p.id} className={`tr-card${band.worth ? '' : ' waste'}`}>
                <span className={`tr-pos${band.worth ? ' on' : ' warn'}`}>{p.position}</span>
                <span className="tr-who">
                  <span className="tr-nm">
                    {p.name}
                    {band.worth ? null : (
                      <em className="tr-tag">
                        {p.overall_rating} of {p.potential_rating ?? p.overall_rating}
                      </em>
                    )}
                  </span>
                  <small className={band.worth ? 'good' : 'warn'}>{band.says}</small>
                </span>
                <button
                  type="button"
                  className="tr-off"
                  onClick={() => onFocus(p.id, false)}
                  disabled={saving}
                >
                  {savingId === p.id ? 'Saving…' : 'Take off'}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {/* find anybody, by name or by line */}
      <div className="tr-find">
        <label htmlFor="tr-search" className="tr-sr">Search your squad by name</label>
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

      <div className="tr-chips" role="group" aria-label="Filter by position">
        <button
          type="button"
          className={group === null ? 'on' : ''}
          aria-pressed={group === null}
          onClick={() => setGroup(null)}
        >
          All {players.length}
        </button>
        {POS_GROUPS.map((g) => (
          <button
            key={g}
            type="button"
            className={group === g ? 'on' : ''}
            aria-pressed={group === g}
            onClick={() => setGroup(group === g ? null : g)}
          >
            {g} {counts[g] ?? 0}
          </button>
        ))}
      </div>

      <div className="tr-sechead">
        <span className="tr-lbl">YOUR SQUAD</span>
        <span className="tr-dim">
          {shown.length === players.length
            ? `${players.length}`
            : `${shown.length} of ${players.length}`}
        </span>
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
            return (
              // The ROW is never dimmed. Only the switch is: a man who
              // cannot be focused right now is still a man whose name,
              // rating and ceiling the manager is reading in order to
              // decide who to take off (Ola, 28 October).
              <li key={p.id} className={`tr-row${on ? ' on' : ''}`}>
                <div className="tr-rowtop">
                  <span className={`tr-pos${on ? ' on' : ''}`}>{p.position}</span>
                  <span className="tr-who">
                    <span className="tr-nm">{p.name}</span>
                    <small className="tr-sub">
                      {p.age ?? '—'} yrs &middot; {p.squad_role ?? 'Reserve'}
                    </small>
                  </span>
                  {/*
                    TWO NUMBERS THAT SAY WHICH IS WHICH (Ola, 28 October:
                    "74 OVR · 86 POT, rather than two unexplained
                    numbers"). They were a big figure and a small one,
                    which only reads as rating-and-potential if you
                    already know that it does.

                    Stacked rather than written along the row: "74 OVR ·
                    86 POT" on one line measures far wider than the two
                    bare numbers did, and at 360px that width comes
                    straight out of the player's name.
                  */}
                  <span className="tr-rate">
                    <b>{p.overall_rating}<i>OVR</i></b>
                    <b className="pot">{p.potential_rating ?? p.overall_rating}<i>POT</i></b>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={`Training focus for ${p.name}`}
                    className={`tr-sw${on ? ' on' : ''}${savingThis ? ' saving' : ''}`}
                    disabled={saving || blocked}
                    onClick={() => onFocus(p.id, !on)}
                  >
                    <i />
                  </button>
                </div>
                <p className={`tr-band ${band.worth ? (on ? 'good' : '') : 'warn'}`}>
                  {savingThis ? 'Saving…' : band.says}
                  {!savingThis && growsWithoutPlaying(band, p.squad_role)
                    ? ' · even without playing'
                    : ''}
                </p>
              </li>
            )
          })}
        </ul>
      )}

      <p className="tr-foot">
        A focused player develops at the end of the season. Nothing here is guaranteed — focus
        changes what the rollover adds, and no player ever grows past his ceiling.
      </p>
    </main>
  )
}

const css = `
.tr{--bg:#050A08;--card:#0B1411;--line:rgba(255,255,255,.075);--line2:rgba(255,255,255,.14);
  --bright:#4BD07A;--lime:#7BE39F;--gold:#E9B44C;--amber:#F2CB85;--text:#EAF2EC;--dim:#87A296;
  max-width:560px;margin:0 auto;padding:12px 14px 40px;background:var(--bg);color:var(--text);
  font-family:'Barlow Semi Condensed',system-ui,Arial,sans-serif;min-height:100vh}

.tr-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.tr-lbl{font-size:11.5px;font-weight:700;letter-spacing:.1em;color:var(--dim)}
.tr-quiet{color:var(--dim);padding:24px 2px;font-size:15px}
.tr-dim{font-size:12.5px;color:var(--dim);font-weight:600}
.tr-green{font-size:12.5px;color:var(--bright);font-weight:600}
.tr-gold{font-size:12.5px;color:var(--gold);font-weight:600}

.tr-head{display:flex;align-items:center;gap:10px;padding:2px 2px 12px}
.tr-head h1{margin:0;font-size:25px;font-weight:700;flex-grow:1;line-height:1.1}
/* 44px, which is the smallest a thumb reliably hits */
.tr-back{width:44px;height:44px;flex:none;display:flex;align-items:center;justify-content:center;
  border:1px solid var(--line2);border-radius:10px;text-decoration:none;color:var(--dim);font-size:18px}
.tr-back:hover{color:var(--text)}
.tr-club{font-size:12px;font-weight:600;letter-spacing:.09em;color:var(--dim);text-align:right}

.tr-hub{display:flex;align-items:center;gap:12px;padding:12px 14px;background:var(--card);
  border:1px solid var(--line);border-radius:13px}
.tr-hub.full{border-color:rgba(233,180,76,.42)}
.tr-hub.full .tr-lbl{color:var(--gold)}
.tr-hubtext{flex-grow:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.tr-hubtext strong{font-size:19px;font-weight:700}
.tr-used{color:var(--bright)}
.tr-hub.full .tr-used{color:var(--gold)}
.tr-pips{display:flex;gap:5px;margin-top:4px;flex-wrap:wrap}
.tr-pips i{width:30px;height:5px;border-radius:3px;background:var(--line2)}
.tr-pips i.on{background:var(--bright)}
.tr-pips i.gold{background:var(--gold)}

.tr-build{flex:none;min-height:44px;padding:9px 13px;background:transparent;border:1px solid var(--line2);
  border-radius:10px;color:var(--gold);font-family:inherit;font-size:13.5px;font-weight:700;
  line-height:1.25;cursor:pointer;display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:1px}
.tr-build small{font-size:11.5px;font-weight:600;color:var(--dim)}
.tr-build:disabled{opacity:.45;cursor:not-allowed}
.tr-maxed{flex:none;padding:9px 13px;border:1px solid rgba(75,208,122,.4);border-radius:10px;
  color:var(--lime);font-size:13px;font-weight:700;text-align:center;line-height:1.25}

/* the hub-full explanation, said once, directly under the hub card */
.tr-hubfull{margin:9px 0 0;padding:10px 13px;background:rgba(233,180,76,.09);
  border:1px solid rgba(233,180,76,.34);border-radius:11px;font-size:13.5px;
  line-height:1.45;color:#F2CB85}
.tr-hubfull b{color:var(--gold);font-weight:700}

.tr-coins{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:9px 2px 0}
.tr-coins strong{font-size:16px;font-weight:700;color:var(--amber)}
.tr-short{font-size:12.5px;color:var(--dim)}

.tr-error,.tr-flash{margin:11px 0 0;padding:10px 12px;border-radius:11px;font-size:14px;font-weight:600}
.tr-error{background:rgba(214,88,70,.12);border:1px solid rgba(214,88,70,.42);color:#E79585}
.tr-flash{background:rgba(75,208,122,.1);border:1px solid rgba(75,208,122,.36);color:var(--lime)}

.tr-sechead{display:flex;align-items:baseline;justify-content:space-between;gap:10px;padding:17px 2px 7px}

.tr-empty{margin:0;padding:13px;background:var(--card);border:1px dashed var(--line2);
  border-radius:12px;font-size:13.5px;line-height:1.5;color:var(--dim)}

.tr-focused{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:7px}
.tr-card{display:flex;align-items:center;gap:10px;padding:10px 12px;background:#0A1A13;
  border:1px solid rgba(75,208,122,.38);border-radius:12px}
.tr-card.waste{border-color:rgba(233,180,76,.46)}
.tr-off{flex:none;min-height:44px;padding:7px 11px;background:transparent;border:1px solid var(--line2);
  border-radius:9px;color:var(--dim);font-family:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
.tr-card.waste .tr-off{background:rgba(233,180,76,.14);border-color:rgba(233,180,76,.46);color:var(--amber);font-weight:700}
.tr-off:disabled{opacity:.6;cursor:progress}

.tr-pos{flex:none;width:38px;text-align:center;font-size:11.5px;font-weight:700;color:#9FBCAD;
  background:rgba(255,255,255,.06);border-radius:7px;padding:5px 0}
.tr-pos.on{color:var(--lime);background:rgba(75,208,122,.13)}
.tr-pos.warn{color:var(--amber);background:rgba(233,180,76,.14)}

.tr-who{flex-grow:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.tr-nm{font-size:15.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tr-who small{font-size:12px;line-height:1.35}
.tr-who small.good{color:var(--lime)}
.tr-who small.warn{color:var(--amber)}
.tr-sub{color:var(--dim)}
.tr-tag{font-style:normal;font-size:11px;font-weight:700;color:var(--amber);
  border:1px solid rgba(233,180,76,.46);border-radius:5px;padding:1px 4px;margin-left:5px;white-space:nowrap}

.tr-find{position:relative;margin-top:15px}
.tr-find input{width:100%;box-sizing:border-box;padding:12px 44px 12px 13px;background:var(--card);
  border:1px solid var(--line2);border-radius:11px;color:var(--text);font-family:inherit;font-size:15px}
.tr-find input:focus{outline:none;border-color:var(--bright)}
.tr-find input::placeholder{color:var(--dim)}
/* the circle is drawn at 24px but the button it sits in is 44, so the
   clear is as easy to hit as everything else on the page */
.tr-clear{position:absolute;right:0;top:50%;transform:translateY(-50%);width:44px;height:44px;
  padding:0;background:transparent;border:0;color:#9FBCAD;font-family:inherit;font-size:14px;
  cursor:pointer;display:flex;align-items:center;justify-content:center}
.tr-clear::before{content:'';position:absolute;width:24px;height:24px;border-radius:50%;
  background:rgba(255,255,255,.1)}
.tr-clear > span{position:relative}

.tr-chips{display:flex;gap:6px;margin-top:10px;overflow-x:auto;padding-bottom:2px;
  -webkit-overflow-scrolling:touch}
/* min-height 44 is the house figure, set on .sq-chip in the squad page */
.tr-chips button{flex:none;padding:8px 14px;background:transparent;border:1px solid var(--line2);
  border-radius:999px;color:#9FBCAD;font-family:inherit;font-size:13.5px;font-weight:600;cursor:pointer;
  min-height:44px}
.tr-chips button.on{background:var(--bright);border-color:var(--bright);color:#04140B;font-weight:700}

.tr-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
/* NO ROW DIMMING. A blocked row used to carry opacity:.58, which faded
   the name, the rating and the ceiling along with the switch -- exactly
   the three things a manager reads to decide who to drop. The switch
   alone says it is unavailable; see .tr-sw:disabled below. */
.tr-row{padding:9px 12px;background:var(--card);border:1px solid var(--line);border-radius:12px}
.tr-row.on{background:#0A1A13;border-color:rgba(75,208,122,.3)}
.tr-rowtop{display:flex;align-items:center;gap:10px}
/* rating and potential, each under its own label, so neither is a guess */
.tr-rate{flex:none;display:flex;gap:8px;align-items:flex-start}
.tr-rate b{display:flex;flex-direction:column;align-items:center;line-height:1;
  font-size:16px;font-weight:700;color:var(--text)}
.tr-rate b.pot{color:#9FBCAD}
.tr-rate i{font-style:normal;font-size:8.5px;font-weight:700;letter-spacing:.08em;
  color:var(--dim);margin-top:3px}

.tr-band{margin:6px 0 0;font-size:12.5px;line-height:1.4;color:#9FBCAD}
.tr-band.good{color:var(--lime)}
.tr-band.warn{color:var(--amber)}

/* 44px of reachable switch, even though the track is drawn smaller */
.tr-sw{flex:none;position:relative;width:48px;height:44px;padding:0;background:transparent;
  border:0;cursor:pointer}
.tr-sw::before{content:'';position:absolute;left:0;top:8px;width:48px;height:28px;border-radius:999px;
  background:rgba(255,255,255,.1);border:1px solid var(--line2);box-sizing:border-box;transition:background .15s}
.tr-sw.on::before{background:var(--bright);border-color:var(--bright)}
.tr-sw i{position:absolute;top:13px;left:5px;width:18px;height:18px;border-radius:50%;
  background:#6E7A64;transition:transform .15s,background .15s}
.tr-sw.on i{transform:translateX(20px);background:#04140B}
/* the ONLY thing that looks unavailable: a flatter track and a dimmer
   knob, on the switch itself. :not(.on) so a focused man's switch stays
   green while a save elsewhere has every switch briefly disabled. */
.tr-sw:disabled{cursor:not-allowed}
.tr-sw:disabled:not(.on)::before{background:rgba(255,255,255,.035);border-color:rgba(255,255,255,.08)}
.tr-sw:disabled:not(.on) i{background:#39433F}
.tr-sw.saving{cursor:progress}
.tr-sw.saving i{animation:tr-pulse .8s ease-in-out infinite}
@keyframes tr-pulse{0%,100%{opacity:1}50%{opacity:.35}}
@media (prefers-reduced-motion: reduce){
  .tr-sw::before,.tr-sw i{transition:none}
  .tr-sw.saving i{animation:none}
}

.tr-foot{margin:18px 2px 0;font-size:12.5px;line-height:1.5;color:var(--dim)}

/* 360px: the narrowest phone the game sees */
@media (max-width:370px){
  .tr{padding:12px 11px 40px}
  .tr-pos{width:34px}
  .tr-nm{font-size:15px}
  .tr-hubtext strong{font-size:18px}
  .tr-pips i{width:24px}
}
`
