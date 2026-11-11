'use client'

/**
 * Tactix FM — the card beside his name.
 *
 * Ola, 11 November: "Show the card beside his name wherever I select
 * players during a live match." One component, used by every surface that
 * lists a man, so a booking looks the same on the pitch, on the bench and
 * in the instructions panel.
 *
 * WHY A DRAWN RECTANGLE AND NOT AN EMOJI. 🟨 renders as a plain yellow
 * square on most Android browsers and as nothing at all on some, which is
 * no use as the one marker a manager has to spot at a glance on a phone.
 * This is an inline SVG with the tilt a referee's card has.
 *
 * THE LABEL IS NOT DECORATION. The glyph carries `role="img"` and a label
 * saying what it means in words -- "Booked, one yellow card" -- because a
 * manager using a screen reader has exactly the same problem Ola described
 * and a coloured rectangle solves none of it.
 */

export interface CardMarkProps {
  yellows: number
  sentOff: boolean
  /** show the words beside the glyph, for lists with room for them */
  withWords?: boolean
}

export function CardMark({ yellows, sentOff, withWords = false }: CardMarkProps) {
  if (!sentOff && yellows < 1) return null

  const label = sentOff
    ? 'Sent off'
    : yellows === 1
      ? 'Booked, one yellow card'
      : `Booked, ${yellows} yellow cards`

  return (
    <span className={`ce-cardmark${sentOff ? ' ce-cardmark-off' : ''}`}>
      {/* A booked man who is then sent off shows both: the yellow he is
          carrying, and the red that ended his match. */}
      {yellows > 0 && (
        <Card tone="yellow" count={yellows} label={sentOff ? `${yellows} yellow` : label} />
      )}
      {sentOff && <Card tone="red" count={0} label="Sent off" />}
      {withWords && (
        <span className="ce-cardword">{sentOff ? 'Sent off' : yellows > 1 ? `${yellows} yellows` : 'Booked'}</span>
      )}
    </span>
  )
}

function Card({ tone, count, label }: { tone: 'yellow' | 'red'; count: number; label: string }) {
  return (
    <span className={`ce-card ce-card-${tone}`} role="img" aria-label={label}>
      <svg viewBox="0 0 10 14" aria-hidden="true" focusable="false">
        <rect x="0.6" y="0.6" width="8.8" height="12.8" rx="1.4" />
      </svg>
      {/* A second yellow is worth saying in a numeral; one is not. */}
      {count > 1 && <span className="ce-cardcount" aria-hidden="true">{count}</span>}
    </span>
  )
}

export default CardMark
