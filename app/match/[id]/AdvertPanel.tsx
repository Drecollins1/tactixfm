'use client'

/**
 * Tactix FM — the advert panel
 *
 * A hoarding on a phone is about fifty pixels across. Tapping one used to
 * carry the manager straight off to the advertiser's website, which is both
 * the worst thing that could happen to a match he is watching and a poor
 * deal for the advertiser: a tap on a fifty-pixel target is as likely to be
 * a mis-tap as an interest. So a tap opens this instead -- the artwork at a
 * size somebody can actually see, and one button that leaves.
 *
 * THE ADVERT IN HERE DOES NOT CHANGE. It is handed in as a value, captured
 * at the moment of the tap. The board behind the panel goes on turning on
 * its own clock, and when the panel closes it may well be showing somebody
 * else -- but what was tapped is what is read, which is the only honest
 * answer for both the manager and the advertiser whose turn it was.
 *
 * EXACTLY ONE THING HERE LEAVES THE GAME, and it is the button that says so.
 * Not the artwork, not the backdrop, not the advertiser's name, not a stray
 * tap. An advert with no destination configured gets no button at all and
 * says as much, because inventing somewhere to send a manager would be worse
 * than an advert that goes nowhere.
 *
 * AND NOTHING HERE TOUCHES PLAYBACK. The panel is a sibling of the canvas,
 * it holds no match state and it never unmounts the stage, so the simulation
 * carries on underneath it at whatever speed it was already running. The
 * button opens a new tab, so even taking the destination leaves the match
 * where it was.
 */

import { useEffect, useRef } from 'react'
import { linkOf, nameOf, type Advert } from '../../../lib/pitchAds'

const CSS = `
.ce-adp {
  position: fixed; inset: 0; z-index: 70;
  display: flex; align-items: center; justify-content: center;
  padding: 1rem;
  background: rgba(4,10,8,0.72);
  -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px);
}
/*
  THREE PARTS, AND ONLY THE MIDDLE ONE SCROLLS.

  The first version of this was one box with overflow:auto and the close
  button positioned inside it -- so on a short screen, or with artwork taller
  than the room, the button scrolled off the top and the Visit link scrolled
  off the bottom, and the way out of the panel was a guess. Now the card is a
  flex column: the head holds the close button and cannot scroll, the foot
  holds the one link that leaves and cannot scroll, and the artwork in between
  is what moves if anything has to. min-height:0 on the middle is what
  actually lets it shrink -- a flex item defaults to its content's size and
  would otherwise push the foot off the bottom of the card.
*/
.ce-adp-card {
  box-sizing: border-box;
  display: flex; flex-direction: column;
  width: 100%; max-width: 21rem;
  max-height: calc(100dvh - 2rem);
  overflow: hidden;
  background: #132019;
  border: 1px solid #26372D;
  border-top: 3px solid #E9A13B;
  border-radius: 10px;
  box-shadow: 0 18px 50px rgba(0,0,0,0.55);
  color: #EDE7D9;
  font-family: 'Barlow', system-ui, sans-serif;
}
.ce-adp-head {
  position: relative;
  flex: 0 0 auto;
  padding: 0.9rem 2.9rem 0.75rem 1rem;
}
.ce-adp-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
.ce-adp-foot { flex: 0 0 auto; padding: 0.85rem 1rem 1rem; }
.ce-adp-badge {
  display: inline-block;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 0.6rem; font-weight: 700; letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #0B1712; background: #E9A13B;
  border-radius: 3px; padding: 0.1rem 0.35rem;
}
.ce-adp-name {
  margin: 0.4rem 0 0.15rem;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1.3rem; font-weight: 700; line-height: 1.1;
}
.ce-adp-where { margin: 0; font-size: 0.72rem; color: #869A8D; }
/*
  THE WHOLE ADVERT, NOT A CROP OF IT. The board crops artwork to fit a
  hoarding; in here there is room to show all of it, which is most of the
  reason for opening it. contain is what keeps that true for a tall totem
  from one of the structures as well as a squarer hoarding advert -- and the
  height cap is what stops a tall one from pushing everything else out of a
  short phone's screen.
*/
.ce-adp-art {
  display: block; width: 100%; height: auto;
  max-height: 46dvh; object-fit: contain;
  background: #0B1712;
  border-top: 1px solid #26372D; border-bottom: 1px solid #26372D;
}
.ce-adp-flat {
  display: flex; align-items: center; justify-content: center;
  min-height: 7.5rem; padding: 1.2rem 1rem; text-align: center;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1.15rem; font-weight: 700; line-height: 1.2;
  border-top: 1px solid #26372D; border-bottom: 1px solid #26372D;
}
.ce-adp-words { margin: 0; padding: 0.85rem 1rem 0; font-size: 0.85rem; color: #C9CFC6; }
.ce-adp-go {
  display: block; width: 100%;
  box-sizing: border-box;
  text-align: center; text-decoration: none;
  font-family: 'Barlow Semi Condensed', system-ui, sans-serif;
  font-size: 1rem; font-weight: 700; letter-spacing: 0.02em;
  color: #0B1712; background: #E9A13B;
  border: 0; border-radius: 6px;
  padding: 0.7rem 0.9rem;
}
.ce-adp-go:hover { background: #F2B458; }
.ce-adp-go:focus-visible { outline: 3px solid #EDE7D9; outline-offset: 2px; }
.ce-adp-note { margin: 0.6rem 0 0; font-size: 0.68rem; color: #869A8D; }
.ce-adp-x {
  position: absolute; top: 0.45rem; right: 0.45rem;
  width: 2rem; height: 2rem;
  display: flex; align-items: center; justify-content: center;
  font-size: 1.15rem; line-height: 1;
  color: #EDE7D9; background: rgba(11,23,18,0.8);
  border: 1px solid #26372D; border-radius: 999px;
  cursor: pointer;
}
.ce-adp-x:hover { border-color: #E9A13B; color: #E9A13B; }
.ce-adp-x:focus-visible { outline: 3px solid #E9A13B; outline-offset: 2px; }
@media (prefers-reduced-motion: no-preference) {
  .ce-adp { animation: ce-adp-in 140ms ease-out; }
}
@keyframes ce-adp-in { from { opacity: 0 } to { opacity: 1 } }
`

/** the host, for a button that says where it is actually going */
function hostOf(href: string): string {
  try {
    return new URL(href).host.replace(/^www\./, '')
  } catch {
    return 'the advertiser'
  }
}

export default function AdvertPanel({
  ad, count, index, where, onClose,
}: {
  /** the advert that was showing when the board was tapped. It does not change. */
  ad: Advert
  /** how many take turns on that face, and which one this was */
  count: number
  index: number
  /** which face in the ground it was on, in words */
  where: string
  onClose: () => void
}) {
  const href = linkOf(ad)
  const closer = useRef<HTMLButtonElement | null>(null)

  /*
    Escape closes it, and the close button takes focus on open so a keyboard
    starts inside the panel rather than wherever it was on the page behind.
  */
  useEffect(() => {
    closer.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])

  const turns = count > 1 ? `${index + 1} of ${count} taking turns` : 'the only advert on this face'

  return (
    <>
      <style>{CSS}</style>
      <div
        className="ce-adp"
        /* the backdrop closes it; the card swallows the click so the inside does not */
        onClick={onClose}
      >
        <div
          className="ce-adp-card"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ce-adp-name"
          onClick={(e) => e.stopPropagation()}
        >
          {/*
            THE CLOSE BUTTON LIVES IN THE HEAD, and the head is the part of
            the card that cannot scroll. Anywhere else and the way out of the
            panel is a thing that can move off the screen.
          */}
          <div className="ce-adp-head">
            <button
              ref={closer}
              type="button"
              className="ce-adp-x"
              onClick={onClose}
              aria-label="Close advert and go back to the match"
            >
              ×
            </button>
            <span className="ce-adp-badge">Advertisement</span>
            <h2 className="ce-adp-name" id="ce-adp-name">{nameOf(ad)}</h2>
            <p className="ce-adp-where">{where} · {turns}</p>
          </div>

          <div className="ce-adp-scroll">
            {ad.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="ce-adp-art" src={ad.image} alt={`Advert for ${nameOf(ad)}`} />
            ) : (
              <div
                className="ce-adp-flat"
                style={{ background: ad.bg || '#0B1712', color: ad.fg || '#EDE7D9' }}
              >
                {ad.body || nameOf(ad)}
              </div>
            )}
            {ad.image && ad.body ? <p className="ce-adp-words">{ad.body}</p> : null}
          </div>

          <div className="ce-adp-foot">
            {href ? (
              <>
                <a
                  className="ce-adp-go"
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                >
                  {(ad.cta || 'Visit').trim()} {hostOf(href)}
                </a>
                <p className="ce-adp-note">
                  Opens in a new tab. The match keeps playing in this one.
                </p>
              </>
            ) : (
              <p className="ce-adp-note">
                This advertiser has no website configured, so there is nothing
                here to open.
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
