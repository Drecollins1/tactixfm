/**
 * install-loading-screens.js  —  Tactix FM
 *
 * SUPERSEDED. THIS SCRIPT NO LONGER WRITES ANYTHING. Running it does nothing
 * but print this explanation and stop.
 *
 * WHAT IT USED TO DO
 *
 * Dare, chat 41: "loading state to be added to all pages, instead of rendering
 * all pages on each toggle." It added components/PageLoading.tsx and a
 * loading.tsx for eight routes -- dashboard, squad, squad/select, fixtures,
 * table, market, match/[id], account -- so that tapping a tab showed the
 * wordmark and a few bars straight away instead of leaving the old page on
 * screen.
 *
 * WHY IT WAS TAKEN OUT
 *
 * Those eight loading.tsx files were the cause of a hang Ola caught in his own
 * gameplay recording: opening a match URL directly -- a bookmark, a refresh, a
 * link from outside the app -- stopped on the wordmark-and-bars screen and
 * stayed there. Reaching the same page from inside the app was fine.
 *
 * A loading.tsx wraps its page in a Suspense boundary. On five of the eight
 * routes React answered that by sending a PENDING boundary (<!--$?-->): the
 * loading screen visible, the real page parked in a hidden container, and an
 * $RC() call to swap them over. When that call did not fire the manager was
 * left looking at the loading screen for good. Measured on a production build,
 * the five routes whose HTML carried an $RC call -- dashboard, fixtures, squad,
 * table, match/[id] -- were exactly the five that hung, and the four without it
 * -- login, account, market, squad/select -- were exactly the four that did not.
 *
 * Every one of those pages already draws its own loading state off
 * `authLoading || loading`, so with no loading.tsx above it that state lands
 * directly in the body and there is no reveal left to wait on.
 *
 * The payload is gone from this file deliberately: restoring those files would
 * put the hang back. If the instant-tab-feedback idea is ever wanted again it
 * has to be built some other way -- not with a route-level loading.tsx.
 *
 * See commit "A loading screen a manager cannot leave" and
 * components/PageLoading.tsx, which is kept but is no longer referenced.
 */

console.log('install-loading-screens: SUPERSEDED. Nothing was written.')
console.log()
console.log('The eight loading.tsx files this script used to add were removed on')
console.log('purpose: they hung /dashboard, /fixtures, /squad, /table and')
console.log('/match/[id] on direct navigation. Putting them back would put the')
console.log('hang back. Read the comment at the top of this file.')
process.exit(1)
