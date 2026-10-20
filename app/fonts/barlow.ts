/**
 * Tactix FM — the game's two faces, bundled.
 *
 * WHAT WAS ACTUALLY HAPPENING (chat 46). Every screen in the game carried
 * this line at the top of its inline stylesheet:
 *
 *   @import url('https://fonts.googleapis.com/css2?family=Barlow:wght@400;500
 *                &family=Barlow+Semi+Condensed:wght@500;600;700&display=swap')
 *
 * Twenty pages, each fetching the same two families from Google at runtime,
 * in the browser, on every visit -- and the @import sits inside a <style>
 * React injects, so the request cannot even begin until that script has run.
 * The type did arrive; it arrived late, over someone else's network, and a
 * player on a slow connection in Lagos read the page in system-ui until it
 * did.
 *
 * BUNDLED, NOT FETCHED (Ola's instruction). The six .woff2 files beside this
 * one ship inside the repository, so a deployment never depends on
 * fonts.googleapis.com being reachable and no player's browser ever talks to
 * Google. They are the genuine Google Fonts builds -- Barlow v13 and Barlow
 * Semi Condensed v16, latin subset -- under the SIL Open Font License 1.1.
 * OFL.txt sits in this directory because the licence requires the notice to
 * travel with the files.
 *
 * THE FAMILIES KEEP THEIR REAL NAMES. next/font normally invents an
 * unguessable family name. That would be fine for CSS -- we would point the
 * pages at the CSS variable -- but the live match renderer writes names and
 * scores onto a canvas, and a canvas font string cannot contain var().
 * Passing font-family in `declarations` makes the loader use the real name,
 * so all 191 CSS declarations and all 9 canvas fonts in PitchStage.tsx
 * resolve exactly as they are already written, and no page needs its styles
 * rewritten to get the font.
 *
 * THE WEIGHTS ARE THE ONES THE @IMPORT ASKED FOR, so nothing changes shape:
 * Semi Condensed at 400/500/600/700, plain Barlow at 400/500. Anything
 * heavier than 500 set in plain Barlow was being synthesised by the browser
 * before and still is. There are no italics anywhere in the game, so none
 * are shipped.
 */

import localFont from 'next/font/local'

/** The game's display face: headings, numbers, the match canvas, everything. */
export const barlowSemiCondensed = localFont({
  src: [
    { path: './BarlowSemiCondensed-400.woff2', weight: '400', style: 'normal' },
    { path: './BarlowSemiCondensed-500.woff2', weight: '500', style: 'normal' },
    { path: './BarlowSemiCondensed-600.woff2', weight: '600', style: 'normal' },
    { path: './BarlowSemiCondensed-700.woff2', weight: '700', style: 'normal' },
  ],
  // the one line that keeps the name the rest of the game already uses
  declarations: [{ prop: 'font-family', value: "'Barlow Semi Condensed'" }],
  display: 'swap',
  fallback: ['system-ui', 'sans-serif'],
  variable: '--font-barlow',
})

/** The wider cut, used for body copy on a handful of screens. */
export const barlow = localFont({
  src: [
    { path: './Barlow-400.woff2', weight: '400', style: 'normal' },
    { path: './Barlow-500.woff2', weight: '500', style: 'normal' },
  ],
  declarations: [{ prop: 'font-family', value: "'Barlow'" }],
  display: 'swap',
  fallback: ['system-ui', 'sans-serif'],
  variable: '--font-barlow-wide',
})
