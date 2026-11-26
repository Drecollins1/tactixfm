/**
 * Tactix FM — THE ONE ANNOUNCEMENT.
 *
 * A word from the game itself: a new rule, or an apology. There is exactly
 * ONE of these at a time, and this file is it.
 *
 * WHY IT LIVES HERE RATHER THAN IN THE TICKER. It began as four constants
 * inside components/TransferWindow.tsx, which was the right place while the
 * ticker was the only thing that said it. Ola then asked for it in Club
 * updates as well (26 November 2026), and the moment two places say the same
 * sentence, a second copy of the words is a second announcement waiting to
 * drift from the first. So the words, the link and the date are written down
 * once, and both readers import them:
 *
 *   components/TransferWindow.tsx   the ticker's own turn: teal, tagged NEW,
 *                                   the whole bar a link
 *   app/api/dashboard/route.ts      a 'notice' item at the head of the club
 *                                   page's news
 *
 * TO SAY SOMETHING NEW, REPLACE WHAT IS BELOW. Never add a second set of
 * constants and never add a second slot: one announcement, one id, and the
 * ticker and the card are two views of it rather than two of them.
 *
 * THE TICKER MUST NOT SHOW IT TWICE. The bar already has a purple NOTICE
 * turn that carries every `notice-` item the server sends, so without care
 * this announcement would cross the bar twice each rotation -- once as the
 * linked NEW line and once as an unlinked notice. TransferWindow filters
 * ANNOUNCE_ID out of both the notice turn and the LATEST line for exactly
 * that reason. If this id ever changes, that filter follows it, which is why
 * the id is a constant here and not a string typed in two files.
 *
 * IT GOES AT THE CUTOFF, on its own, in both places: the ticker arms a
 * one-shot timer for it, and the server simply stops sending the item.
 */

/** the id the server sends and the ticker filters on. One announcement, one id. */
export const ANNOUNCE_ID = 'notice-every-place-pays'

/**
 * Monday 14 December 2026, 09:00 WAT.
 *
 * Chosen to outlast the first rollover under the new prize table and the
 * week after it, so the line is still there on the day the coins land. Ola
 * set no duration; this is the choice, and it is one line to change.
 */
export const ANNOUNCE_UNTIL = Date.parse('2026-12-14T08:00:00Z')

/** Ola's words, 26 November 2026, verbatim. The ticker upper-cases them. */
export const ANNOUNCE_TEXT =
  'Every place pays! Managed clubs now earn season prizes from 1st to 20th. '
  + 'Part-season managers receive a proportional share.'

/** the prize section of the guide, not the top of it */
export const ANNOUNCE_HREF = '/guide#prizes'

/** the words crawl and are upper-cased; a screen reader is given this instead */
export const ANNOUNCE_LABEL = `${ANNOUNCE_TEXT} Read how prizes work.`

/** true while it is still being said, in the ticker and on the club page alike */
export function announcementLive(now: number = Date.now()): boolean {
  return now < ANNOUNCE_UNTIL
}
