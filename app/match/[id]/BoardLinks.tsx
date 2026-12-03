'use client'

/**
 * Tactix FM — the tappable layer over the advertising boards
 *
 * The boards are painted on a canvas, and a canvas has no buttons in it and
 * nothing a screen reader can read. So the same geometry that drew them is
 * used again here to lay a real control over each one.
 *
 * WHAT A TAP DOES NOW. It opens the advert, in a panel, in the game. It used
 * to open the advertiser's website, and on a fifty-pixel target that was a
 * bad deal all round: a mis-tap threw the manager out of a match he was
 * watching, and the advertiser paid for a visit nobody meant to make. Now the
 * panel shows the artwork at a size worth looking at and offers one button
 * that leaves. See AdvertPanel.tsx.
 *
 * THE EXACT ADVERT THAT WAS TAPPED. A face holds a playlist that takes turns,
 * so "which advert" is a question about a moment. The handler reads
 * `showing(...)` from the advert clock at the instant of the tap -- the same
 * function, from the same clock, that the canvas used to paint the face -- and
 * hands that advert to the panel as a value. The board carries on turning
 * behind the panel; what was read stays what was tapped.
 *
 * WHY PERCENTAGES AND NOT MEASUREMENTS. The canvas is STAGE_W by STAGE_H and
 * is shown at width:100%, height:auto, so its aspect never changes and a point
 * in stage units is always the same fraction of it. This layer is given the
 * same aspect with `aspect-ratio`, pinned to the top of the stage where the
 * canvas starts, so it sits exactly on the picture. That means no
 * ResizeObserver, no layout reads, and the controls cannot drift out of step
 * with the boards on a phone, on a rotate, or while the page is still
 * settling.
 *
 * It is NOT `inset: 0`. The stage is taller than the canvas wherever anything
 * else sits under it, and an inset layer would stretch to that and slide every
 * board down the picture.
 *
 * WHY THE CSS IS IN HERE. The layer is used on the live match page, on the
 * replay below it and on the development pitch, and only the first of those
 * loads the match stylesheet. A component that carries its own rules cannot be
 * dropped somewhere that forgot to style it.
 *
 * WHAT IT WILL NOT DO
 *
 *  - A vacant board gets no control at all: no tab stop, nothing to tap. An
 *    empty space must not open a panel about nothing.
 *  - Neither does a board whose advert is only words and colours with nowhere
 *    to go -- there would be nothing in the panel the board had not already
 *    said. It is still announced; it simply is not a button.
 *  - Nothing here pauses, seeks, rewinds or re-mounts anything. This component
 *    holds no match state and is a sibling of the canvas, so opening and
 *    closing the panel leaves the simulation running exactly as it was, at
 *    whatever speed it was running at.
 */

import { useEffect, useState } from 'react'
import {
  boardsFor, labelOf, openable, placeOf, type Advert, type SlotId,
} from '../../../lib/pitchAds'
import { elapsed, showing, subscribe } from '../../../lib/adRotation'
import { STAGE_W, STAGE_H } from '../../../lib/pitchView'
import AdvertPanel from './AdvertPanel'

const CSS = `
.ce-stage { position: relative; }
.ce-boards {
  position: absolute;
  left: 0; top: 0; width: 100%;
  aspect-ratio: ${STAGE_W} / ${STAGE_H};
  pointer-events: none;
}
.ce-board { position: absolute; display: block; border-radius: 2px; }
.ce-board.ad {
  pointer-events: auto;
  padding: 0; border: 0; background: transparent;
  cursor: pointer;
  -webkit-tap-highlight-color: rgba(167,139,250,0.35);
}
.ce-board.ad:hover { outline: 2px solid rgba(167,139,250,0.85); outline-offset: 1px; }
.ce-board.ad:focus-visible {
  outline: 3px solid #A78BFA;
  outline-offset: 2px;
  background: rgba(167,139,250,0.14);
}
.ce-board.vacant { pointer-events: none; }
.ce-sr {
  position: absolute; width: 1px; height: 1px;
  padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
`

export default function BoardLinks({
  adverts, playlists,
}: {
  adverts: Advert[] | undefined
  /** sample configuration, from the development pitch only */
  playlists?: Partial<Record<SlotId, Advert[]>>
}) {
  const boards = boardsFor(adverts, playlists)

  /*
    Re-rendered when the boards turn, so a control's label and the advert it
    would open stay in step with the face underneath it. `subscribe` fires on
    each fifteen-second boundary and whenever the page is shown or hidden; it
    does not tick, and it does not run while the page is hidden, because the
    advert clock is not running then either.
  */
  const [, bump] = useState(0)
  useEffect(() => subscribe(() => bump((n) => n + 1)), [])

  /** the advert that was tapped, captured as a value. Not a board, not an index. */
  const [open, setOpen] = useState<
    { ad: Advert; count: number; index: number; where: string } | null
  >(null)

  return (
    <>
      <style>{CSS}</style>
      <div className="ce-boards" aria-label="Advertising boards">
        {boards.map((b) => {
          const s = showing(b.ads, elapsed())
          /*
            `hit`, not `box`. On a board the two are the same rectangle. On a
            freestanding structure the face is about seventeen CSS pixels
            across on a phone, so the control covers the WHOLE structure --
            body, side and legs -- and a thumb aimed at the tower gets the
            tower.
          */
          const style = {
            left: `${(b.hit.x / STAGE_W) * 100}%`,
            top: `${(b.hit.y / STAGE_H) * 100}%`,
            width: `${(b.hit.w / STAGE_W) * 100}%`,
            height: `${(b.hit.h / STAGE_H) * 100}%`,
          }

          if (!openable(s.ad)) {
            /*
              Still announced, so somebody on a screen reader knows the board
              is there and what is on it -- but not focusable, not tappable,
              and no panel to open about nothing.
            */
            return (
              <span
                key={b.slot}
                className="ce-board vacant"
                style={style}
                role="img"
                aria-label={labelOf(s.ad, s.count, s.index, b.slot)}
              />
            )
          }

          return (
            <button
              key={b.slot}
              type="button"
              className="ce-board ad"
              style={style}
              onClick={() => {
                /*
                  READ THE CLOCK NOW. Not the render's value -- a turn could
                  have come round between the paint and the thumb, and the
                  advert that was on the face at the moment of the tap is the
                  one that gets the credit for it.
                */
                const at = showing(b.ads, elapsed())
                if (at.ad) {
                  setOpen({
                    ad: at.ad, count: at.count, index: at.index, where: placeOf(b.slot),
                  })
                }
              }}
            >
              {/*
                THE ONLY THING INSIDE THE BUTTON, and it is for screen
                readers. The board says it opens the advert by being lit, and
                the light is on the canvas; nothing is written over the
                picture. `labelOf` is read from `showing` on the same advert
                clock the handler reads and the canvas painted from, so the
                board a reader is told about is the one a tap would open.
              */}
              <span className="ce-sr">{labelOf(s.ad, s.count, s.index, b.slot)}</span>
            </button>
          )
        })}
      </div>

      {open ? (
        <AdvertPanel
          ad={open.ad}
          count={open.count}
          index={open.index}
          where={open.where}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  )
}
