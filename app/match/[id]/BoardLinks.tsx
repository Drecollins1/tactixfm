'use client'

/**
 * Tactix FM — the clickable layer over the advertising boards
 *
 * The boards are painted on a canvas, and a canvas has no links in it and
 * nothing a screen reader can read. So the same geometry that drew them is
 * used again here to lay a real anchor over each one.
 *
 * WHY PERCENTAGES AND NOT MEASUREMENTS. The canvas is STAGE_W by STAGE_H and
 * is shown at width:100%, height:auto, so its aspect never changes and a point
 * in stage units is always the same fraction of it. This layer is given the
 * same aspect with `aspect-ratio`, pinned to the top of the stage where the
 * canvas starts, so it sits exactly on the picture. That means no
 * ResizeObserver, no layout reads, and the links cannot drift out of step with
 * the boards on a phone, on a rotate, or while the page is still settling.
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
 *  - A vacant board gets no anchor at all: no href, no tab stop, nothing to
 *    click. An empty space must not carry anybody off to an invented page.
 *  - Nothing here pauses, seeks or touches playback. The anchors open in a
 *    new tab, so the match carries on in this one exactly as it was.
 */

import { boardsFor, linkOf, labelOf, type Advert } from '../../../lib/pitchAds'
import { STAGE_W, STAGE_H } from '../../../lib/pitchView'

const CSS = `
.ce-stage { position: relative; }
.ce-boards {
  position: absolute;
  left: 0; top: 0; width: 100%;
  aspect-ratio: ${STAGE_W} / ${STAGE_H};
  pointer-events: none;
}
.ce-board { position: absolute; display: block; border-radius: 2px; }
.ce-board.ad { pointer-events: auto; -webkit-tap-highlight-color: rgba(233,161,59,0.35); }
.ce-board.ad:hover { outline: 2px solid rgba(233,161,59,0.85); outline-offset: 1px; }
.ce-board.ad:focus-visible {
  outline: 3px solid #E9A13B;
  outline-offset: 2px;
  background: rgba(233,161,59,0.14);
}
.ce-board.vacant { pointer-events: none; }
.ce-sr {
  position: absolute; width: 1px; height: 1px;
  padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
`

export default function BoardLinks({ adverts }: { adverts: Advert[] | undefined }) {
  const boards = boardsFor(adverts)
  return (
    <>
      <style>{CSS}</style>
      <div className="ce-boards" aria-label="Advertising boards">
        {boards.map((b) => {
          const href = linkOf(b.ad)
          const style = {
            left: `${(b.box.x / STAGE_W) * 100}%`,
            top: `${(b.box.y / STAGE_H) * 100}%`,
            width: `${(b.box.w / STAGE_W) * 100}%`,
            height: `${(b.box.h / STAGE_H) * 100}%`,
          }
          if (!href) {
            /*
              Still announced, so somebody on a screen reader knows the board
              is there and that it is empty -- but not focusable, not
              clickable, and no destination to invent.
            */
            return (
              <span
                key={b.slot}
                className="ce-board vacant"
                style={style}
                role="img"
                aria-label={labelOf(b.ad)}
              />
            )
          }
          return (
            <a
              key={b.slot}
              className="ce-board ad"
              style={style}
              href={href}
              target="_blank"
              rel="noopener noreferrer sponsored"
            >
              <span className="ce-sr">{labelOf(b.ad)}</span>
            </a>
          )
        })}
      </div>
    </>
  )
}
