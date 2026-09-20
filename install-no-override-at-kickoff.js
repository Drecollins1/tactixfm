/**
 * install-no-override-at-kickoff.js  —  Tactix FM
 *
 * WHY THIS EXISTS -- and this one is mine, so it is written plainly.
 *
 * Yesterday's migration 026 gave four columns a meaning: a shape or tactic
 * changed DURING a match. It added them "if not exists". They already existed,
 * and leagueCreator and apply_rollover had been filling every fixture with
 * '4-4-2' and 'balanced' since the game was built. That was harmless while
 * nothing read them. From the moment the engine did, EVERY match in the game
 * was played 4-4-2 and balanced, whatever the club page said.
 *
 * Ola found it: "3 is not gone, the game uses the last changed formation". He
 * lost and drew matches to it. Rounds 31 to 36 of Season 5 were played that
 * way. The lesson is the one already written on the wall of this project: check
 * what is actually in the database, do not assume a column is new because you
 * just wrote the migration for it.
 *
 * ALREADY DONE by hand in Supabase, before this script:
 *   - every scheduled match had the four columns cleared (39 of them)
 *   - the 028 trigger was created, so nothing can set them at creation again
 *
 * WHAT THIS CHANGES
 *
 * - supabase/migrations/028_no_override_at_kickoff.sql   record of the trigger
 * - lib/leagueCreator.ts   stops writing the four values into new fixtures
 *
 * apply_rollover still has them written into its insert. The trigger makes that
 * dead text; it is left alone because this landed on rollover day. Worth
 * cleaning up later.
 *
 * SAFE TO RUN TWICE.
 */

const fs = require('fs');
const path = require('path');

const TARGET = path.join('lib', 'leagueCreator.ts');
const OLD_MARKER = "home_formation: '4-4-2',";
const NEW_MARKER = 'NO OVERRIDE AT KICKOFF';

const CREATOR_B64 =
    'LyoqCiAqIFRhY3RpeCBGTSDigJQgTGVhZ3VlIEluc3RhbmNlIENyZWF0b3IKICoKICogQnVpbGRzIGEgY29tcGxldGUsIHBsYXlh' +
    'YmxlIGxlYWd1ZSBpbnN0YW5jZSBmcm9tIG5vdGhpbmc6CiAqICAgMjAgQUkgY2x1YnMgLT4gMjUtbWFuIHNxdWFkcyBlYWNoIC0+' +
    'IDM4MCBmaXh0dXJlcyBhY3Jvc3MgMzggcm91bmRzCiAqICAgLT4gc3RhbmRpbmdzIHJvd3MgLT4gYWxsIHdyaXR0ZW4gdG8gU3Vw' +
    'YWJhc2UgaW4gb25lIGdvLgogKgogKiBVc2VkIHdoZW4gYSBtYW5hZ2VyIHNpZ25zIHVwIGFuZCBubyB0aWVyIGluc3RhbmNlIGhh' +
    'cyBhbiBvcGVuIHNsb3QuCiAqLwoKaW1wb3J0IHsgU3VwYWJhc2VDbGllbnQgfSBmcm9tICdAc3VwYWJhc2Uvc3VwYWJhc2UtanMn' +
    'CmltcG9ydCB7IGdlbmVyYXRlU3F1YWQsIFRpZXIsIEdlbmVyYXRlZFBsYXllciB9IGZyb20gJy4vcGxheWVyR2VuZXJhdG9yJwpp' +
    'bXBvcnQgeyBnZW5lcmF0ZVJvdW5kcywgc2NoZWR1bGVGaXh0dXJlcyB9IGZyb20gJy4vZml4dHVyZUdlbmVyYXRvcicKCmV4cG9y' +
    'dCBjb25zdCBDTFVCU19QRVJfSU5TVEFOQ0UgPSAyMAoKLy8gLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLSBjbHViIG5hbWVzCgovKioKICogTmlnZXJpYW4gLyBBZnJpY2FuIGNsdWIgbmFtZXMu' +
    'IE9uZSBpcyBkcmF3biBwZXIgc2xvdCwgc28gdGhpcyBwb29sIG5lZWRzIHRvCiAqIGNvbWZvcnRhYmx5IGV4Y2VlZCBDTFVCU19Q' +
    'RVJfSU5TVEFOQ0UgdG8ga2VlcCBpbnN0YW5jZXMgZmVlbGluZyBkaXN0aW5jdC4KICovCmNvbnN0IENMVUJfUFJFRklYRVMgPSBb' +
    'CiAgJ0xhZ29zJywgJ0FidWphJywgJ0thbm8nLCAnSWJhZGFuJywgJ0VudWd1JywgJ1BvcnQgSGFyY291cnQnLCAnQmVuaW4nLAog' +
    'ICdLYWR1bmEnLCAnSm9zJywgJ0NhbGFiYXInLCAnT3dlcnJpJywgJ1dhcnJpJywgJ09uaXRzaGEnLCAnQWJlb2t1dGEnLAogICdJ' +
    'bG9yaW4nLCAnTWFpZHVndXJpJywgJ1Nva290bycsICdVeW8nLCAnQWJhJywgJ1phcmlhJywgJ09zaG9nYm8nLAogICdBY2NyYScs' +
    'ICdLdW1hc2knLCAnRGFrYXInLCAnQmFtYWtvJywgJ0FiaWRqYW4nLCAnTmFpcm9iaScsICdLYW1wYWxhJywKICAnTHVzYWthJywg' +
    'J0hhcmFyZScsICdEdXJiYW4nLCAnU293ZXRvJywgJ0dhYm9yb25lJywgJ0RvdWFsYScsICdMb21lJywKXQoKY29uc3QgQ0xVQl9T' +
    'VUZGSVhFUyA9IFsKICAnVW5pdGVkJywgJ0ZDJywgJ1JvdmVycycsICdDaXR5JywgJ0F0aGxldGljJywgJ1JhbmdlcnMnLCAnU3Rh' +
    'cnMnLAogICdXYXJyaW9ycycsICdMaW9ucycsICdFYWdsZXMnLCAnUGlsbGFycycsICdTdW5zaGluZScsICdXYW5kZXJlcnMnLAog' +
    'ICdEeW5hbW9zJywgJ0tpbmdzJywgJ0NoaWVmcycsICdTaGFya3MnLCAnRmFsY29ucycsCl0KCmNvbnN0IEJBREdFX0NPTE9SUyA9' +
    'IFsKICAnIzFCNUUyMCcsICcjMEQ0N0ExJywgJyNCNzFDMUMnLCAnIzRBMTQ4QycsICcjRTY1MTAwJywgJyMwMDRENDAnLAogICcj' +
    'ODgwRTRGJywgJyMxQTIzN0UnLCAnIzMzNjkxRScsICcjM0UyNzIzJywgJyMwMDYwNjQnLCAnI0Y1N0YxNycsCiAgJyMzMTFCOTIn' +
    'LCAnI0JGMzYwQycsICcjMDE1NzlCJywgJyM4Mjc3MTcnLCAnIzRFMzQyRScsICcjMjYzMjM4JywKXQoKLyoqIFRoZSBwaXZvdCBj' +
    'bHViLCBmaXhlZCBhdCBsZWFndWVfcG9zaXRpb24gMSBpbiB0aGUgY2lyY2xlIG1ldGhvZC4gKi8KY29uc3QgUElWT1RfQ0xVQl9O' +
    'QU1FID0gJ0FzaGZvcmQgVG93bicKCmZ1bmN0aW9uIHNodWZmbGU8VD4oYXJyOiBUW10pOiBUW10gewogIGNvbnN0IG91dCA9IFsu' +
    'Li5hcnJdCiAgZm9yIChsZXQgaSA9IG91dC5sZW5ndGggLSAxOyBpID4gMDsgaS0tKSB7CiAgICBjb25zdCBqID0gTWF0aC5mbG9v' +
    'cihNYXRoLnJhbmRvbSgpICogKGkgKyAxKSkKICAgIDtbb3V0W2ldLCBvdXRbal1dID0gW291dFtqXSwgb3V0W2ldXQogIH0KICBy' +
    'ZXR1cm4gb3V0Cn0KCi8qKiBVbmlxdWUgY2x1YiBuYW1lcyBmb3Igb25lIGluc3RhbmNlLiBJbmRleCAwIGlzIGFsd2F5cyB0aGUg' +
    'cGl2b3QuICovCmV4cG9ydCBmdW5jdGlvbiBnZW5lcmF0ZUNsdWJOYW1lcyhjb3VudDogbnVtYmVyKTogc3RyaW5nW10gewogIGNv' +
    'bnN0IG5hbWVzID0gbmV3IFNldDxzdHJpbmc+KFtQSVZPVF9DTFVCX05BTUVdKQogIGNvbnN0IHByZWZpeGVzID0gc2h1ZmZsZShD' +
    'TFVCX1BSRUZJWEVTKQoKICBsZXQgaSA9IDAKICB3aGlsZSAobmFtZXMuc2l6ZSA8IGNvdW50KSB7CiAgICBjb25zdCBwcmVmaXgg' +
    'PSBwcmVmaXhlc1tpICUgcHJlZml4ZXMubGVuZ3RoXQogICAgY29uc3Qgc3VmZml4ID0gQ0xVQl9TVUZGSVhFU1tNYXRoLmZsb29y' +
    'KE1hdGgucmFuZG9tKCkgKiBDTFVCX1NVRkZJWEVTLmxlbmd0aCldCiAgICBuYW1lcy5hZGQoYCR7cHJlZml4fSAke3N1ZmZpeH1g' +
    'KQogICAgaSsrCiAgICBpZiAoaSA+IGNvdW50ICogNDApIHRocm93IG5ldyBFcnJvcignQ291bGQgbm90IGdlbmVyYXRlIGVub3Vn' +
    'aCB1bmlxdWUgY2x1YiBuYW1lcycpCiAgfQogIHJldHVybiBbLi4ubmFtZXNdCn0KCi8vIC0tLS0tLS0tLS0tLS0tLS0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0gc3F1YWQgcm9sZXMKCi8qKgogKiBUaGUgZ2VuZXJhdG9y' +
    'IHJldHVybnMgcGxheWVycyBpbiBhIGZpeGVkIHBvc2l0aW9uYWwgb3JkZXIuIEFzc2lnbiBzcXVhZCByb2xlcwogKiBzbyBldmVy' +
    'eSBjbHViIHN0YXJ0cyB3aXRoIGEgbGVnYWwsIHNlbnNpYmxlIFhJIHJhdGhlciB0aGFuIGEgcmFuZG9tIG9uZS4KICoKICogU3Rh' +
    'cnRpbmcgWEk6IGJlc3QtcmF0ZWQgcGxheWVyIGF2YWlsYWJsZSBmb3IgZWFjaCBzbG90IG9mIGEgNC00LTIuCiAqIEJlbmNoOiBu' +
    'ZXh0IDcuIFJlc2VydmVzOiB0aGUgcmVzdC4KICovCmNvbnN0IFNUQVJUSU5HX1hJX1NIQVBFID0gWwogICdHSycsCiAgJ0xCJywg' +
    'J0NCJywgJ0NCJywgJ1JCJywKICAnTE0nLCAnQ00nLCAnQ00nLCAnUk0nLAogICdTVCcsICdTVCcsCl0KCmZ1bmN0aW9uIGFzc2ln' +
    'blNxdWFkUm9sZXMocGxheWVyczogR2VuZXJhdGVkUGxheWVyW10pOiAoR2VuZXJhdGVkUGxheWVyICYgeyBzcXVhZF9yb2xlOiBz' +
    'dHJpbmcgfSlbXSB7CiAgY29uc3QgcG9vbCA9IHBsYXllcnMubWFwKChwKSA9PiAoeyAuLi5wLCBzcXVhZF9yb2xlOiAnUmVzZXJ2' +
    'ZScgfSkpCiAgY29uc3QgdGFrZW4gPSBuZXcgU2V0PG51bWJlcj4oKQoKICAvLyBmaWxsIGVhY2ggWEkgc2xvdCB3aXRoIHRoZSBi' +
    'ZXN0IHVudXNlZCBwbGF5ZXIgZm9yIHRoYXQgcG9zaXRpb24KICBmb3IgKGNvbnN0IHNsb3Qgb2YgU1RBUlRJTkdfWElfU0hBUEUp' +
    'IHsKICAgIGxldCBiZXN0SWR4ID0gLTEKICAgIGxldCBiZXN0UmF0aW5nID0gLTEKICAgIHBvb2wuZm9yRWFjaCgocCwgaWR4KSA9' +
    'PiB7CiAgICAgIGlmICh0YWtlbi5oYXMoaWR4KSB8fCBwLnBvc2l0aW9uICE9PSBzbG90KSByZXR1cm4KICAgICAgaWYgKHAub3Zl' +
    'cmFsbF9yYXRpbmcgPiBiZXN0UmF0aW5nKSB7CiAgICAgICAgYmVzdFJhdGluZyA9IHAub3ZlcmFsbF9yYXRpbmcKICAgICAgICBi' +
    'ZXN0SWR4ID0gaWR4CiAgICAgIH0KICAgIH0pCiAgICAvLyBpZiBubyBleGFjdCBwb3NpdGlvbmFsIG1hdGNoIGlzIGxlZnQsIHRh' +
    'a2UgdGhlIGJlc3QgdW51c2VkIHBsYXllciBhdCBhbGwKICAgIGlmIChiZXN0SWR4ID09PSAtMSkgewogICAgICBwb29sLmZvckVh' +
    'Y2goKHAsIGlkeCkgPT4gewogICAgICAgIGlmICh0YWtlbi5oYXMoaWR4KSkgcmV0dXJuCiAgICAgICAgaWYgKHAub3ZlcmFsbF9y' +
    'YXRpbmcgPiBiZXN0UmF0aW5nKSB7CiAgICAgICAgICBiZXN0UmF0aW5nID0gcC5vdmVyYWxsX3JhdGluZwogICAgICAgICAgYmVz' +
    'dElkeCA9IGlkeAogICAgICAgIH0KICAgICAgfSkKICAgIH0KICAgIGlmIChiZXN0SWR4ICE9PSAtMSkgewogICAgICBwb29sW2Jl' +
    'c3RJZHhdLnNxdWFkX3JvbGUgPSAnU3RhcnRpbmcgWEknCiAgICAgIHRha2VuLmFkZChiZXN0SWR4KQogICAgfQogIH0KCiAgLy8g' +
    'bmV4dCA3IGJlc3QgcmVtYWluaW5nIGdvIHRvIHRoZSBiZW5jaAogIGNvbnN0IHJlbWFpbmluZyA9IHBvb2wKICAgIC5tYXAoKHAs' +
    'IGlkeCkgPT4gKHsgcCwgaWR4IH0pKQogICAgLmZpbHRlcigoeyBpZHggfSkgPT4gIXRha2VuLmhhcyhpZHgpKQogICAgLnNvcnQo' +
    'KGEsIGIpID0+IGIucC5vdmVyYWxsX3JhdGluZyAtIGEucC5vdmVyYWxsX3JhdGluZykKCiAgcmVtYWluaW5nLnNsaWNlKDAsIDcp' +
    'LmZvckVhY2goKHsgaWR4IH0pID0+IHsKICAgIHBvb2xbaWR4XS5zcXVhZF9yb2xlID0gJ0JlbmNoJwogIH0pCgogIHJldHVybiBw' +
    'b29sCn0KCi8vIC0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0g' +
    'c2Vhc29uIGRhdGVzCgovKiogTW9uZGF5IDAwOjAwIFVUQyBvZiB0aGUgd2VlayBjb250YWluaW5nIChvciBmb2xsb3dpbmcpIHRo' +
    'ZSBnaXZlbiBkYXRlLiAqLwpleHBvcnQgZnVuY3Rpb24gbmV4dFNlYXNvblN0YXJ0KGZyb20gPSBuZXcgRGF0ZSgpKTogRGF0ZSB7' +
    'CiAgY29uc3QgZCA9IG5ldyBEYXRlKERhdGUuVVRDKGZyb20uZ2V0VVRDRnVsbFllYXIoKSwgZnJvbS5nZXRVVENNb250aCgpLCBm' +
    'cm9tLmdldFVUQ0RhdGUoKSkpCiAgY29uc3QgZGF5ID0gZC5nZXRVVENEYXkoKSAgICAgICAgICAgICAvLyAwPVN1biAuLiA2PVNh' +
    'dAogIGNvbnN0IGRheXNVbnRpbE1vbmRheSA9IGRheSA9PT0gMSA/IDcgOiAoOCAtIGRheSkgJSA3IHx8IDcKICBkLnNldFVUQ0Rh' +
    'dGUoZC5nZXRVVENEYXRlKCkgKyBkYXlzVW50aWxNb25kYXkpCiAgcmV0dXJuIGQKfQoKaW50ZXJmYWNlIFNlYXNvbldpbmRvd3Mg' +
    'ewogIHN0YXJ0X2RhdGU6IERhdGUKICBlbmRfZGF0ZTogRGF0ZQogIHRyYW5zZmVyX3dpbmRvd18xX29wZW46IERhdGUKICB0cmFu' +
    'c2Zlcl93aW5kb3dfMV9jbG9zZTogRGF0ZQogIHRyYW5zZmVyX3dpbmRvd18yX29wZW46IERhdGUKICB0cmFuc2Zlcl93aW5kb3df' +
    'Ml9jbG9zZTogRGF0ZQp9CgovKiogV2luZG93cyBhcmUgYnkgZGF5OiBXMSBNb24tV2VkLCBXMiBUaHUtRnJpLCBsb2NrZWQgU2F0' +
    'LVN1bi4gKi8KZXhwb3J0IGZ1bmN0aW9uIHNlYXNvbldpbmRvd3Moc3RhcnQ6IERhdGUpOiBTZWFzb25XaW5kb3dzIHsKICBjb25z' +
    'dCBkYXkgPSAobjogbnVtYmVyLCBoID0gMCwgbSA9IDApID0+IHsKICAgIGNvbnN0IGQgPSBuZXcgRGF0ZShzdGFydCkKICAgIGQu' +
    'c2V0VVRDRGF0ZShkLmdldFVUQ0RhdGUoKSArIG4pCiAgICBkLnNldFVUQ0hvdXJzKGgsIG0sIDAsIDApCiAgICByZXR1cm4gZAog' +
    'IH0KICByZXR1cm4gewogICAgc3RhcnRfZGF0ZTogZGF5KDApLAogICAgZW5kX2RhdGU6IGRheSg2LCAyMywgNTkpLAogICAgLy8g' +
    'TW9uZGF5IGFuZCBUdWVzZGF5IChjaGF0IDQwKS4gVGhlc2UgY29sdW1ucyBhcmUgcmVjb3JkZWQgZm9yIHRoZSBzZWFzb24KICAg' +
    'IC8vIGJ1dCBhcmUgbm90IHdoYXQgZ292ZXJucyBidXlpbmcgLS0gdHJhbnNmZXJfd2luZG93X29wZW4oKSBpbiB0aGUKICAgIC8v' +
    'IGRhdGFiYXNlIGlzLiBUaGV5IHVzZWQgdG8gc2F5IE1vbi1XZWQgYW5kIFRodS1GcmksIHdoaWNoIGFncmVlZCB3aXRoCiAgICAv' +
    'LyBub3RoaW5nLgogICAgdHJhbnNmZXJfd2luZG93XzFfb3BlbjogZGF5KDApLAogICAgdHJhbnNmZXJfd2luZG93XzFfY2xvc2U6' +
    'IGRheSgxLCAyMywgNTkpLAogICAgdHJhbnNmZXJfd2luZG93XzJfb3BlbjogZGF5KDApLAogICAgdHJhbnNmZXJfd2luZG93XzJf' +
    'Y2xvc2U6IGRheSgxLCAyMywgNTkpLAogIH0KfQoKLy8gLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0tLSBjcmVhdG9yCgpleHBvcnQgaW50ZXJmYWNlIENyZWF0ZUluc3RhbmNlUmVzdWx0IHsKICBs' +
    'ZWFndWVJZDogc3RyaW5nCiAgc2Vhc29uSWQ6IHN0cmluZwogIGNsdWJJZHM6IHN0cmluZ1tdCiAgcGxheWVyQ291bnQ6IG51bWJl' +
    'cgogIGZpeHR1cmVDb3VudDogbnVtYmVyCn0KCi8qKgogKiBDcmVhdGUgYSBjb21wbGV0ZSBsZWFndWUgaW5zdGFuY2UgZm9yIGEg' +
    'dGllci4KICoKICogUmVxdWlyZXMgYSBTdXBhYmFzZSBjbGllbnQgd2l0aCB3cml0ZSBhY2Nlc3Mg4oCUIGNhbGwgdGhpcyBmcm9t' +
    'IGEgc2VydmVyIHJvdXRlCiAqIHVzaW5nIHRoZSBzZXJ2aWNlIHJvbGUga2V5LCBuZXZlciBmcm9tIHRoZSBicm93c2VyLgogKi8K' +
    'ZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGNyZWF0ZUxlYWd1ZUluc3RhbmNlKAogIGRiOiBTdXBhYmFzZUNsaWVudCwKICB0aWVyOiBU' +
    'aWVyLAogIG9wdHM6IHsgc2Vhc29uSWQ/OiBzdHJpbmc7IHNlYXNvblN0YXJ0PzogRGF0ZTsgaW5zdGFuY2VOdW1iZXI/OiBudW1i' +
    'ZXIgfSA9IHt9LAopOiBQcm9taXNlPENyZWF0ZUluc3RhbmNlUmVzdWx0PiB7CiAgLy8gLS0tLS0tLS0gc2Vhc29uIC0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLQogIGxldCBzZWFzb25JZCA9IG9wdHMuc2Vhc29u' +
    'SWQKICBsZXQgc2Vhc29uU3RhcnQgPSBvcHRzLnNlYXNvblN0YXJ0CgogIGlmICghc2Vhc29uSWQpIHsKICAgIGNvbnN0IHsgZGF0' +
    'YTogYWN0aXZlIH0gPSBhd2FpdCBkYgogICAgICAuZnJvbSgnc2Vhc29ucycpCiAgICAgIC5zZWxlY3QoJ2lkLCBzdGFydF9kYXRl' +
    'JykKICAgICAgLmVxKCdpc19hY3RpdmUnLCB0cnVlKQogICAgICAub3JkZXIoJ3N0YXJ0X2RhdGUnLCB7IGFzY2VuZGluZzogZmFs' +
    'c2UgfSkKICAgICAgLmxpbWl0KDEpCiAgICAgIC5tYXliZVNpbmdsZSgpCgogICAgaWYgKGFjdGl2ZSkgewogICAgICBzZWFzb25J' +
    'ZCA9IGFjdGl2ZS5pZAogICAgICBzZWFzb25TdGFydCA9IG5ldyBEYXRlKGFjdGl2ZS5zdGFydF9kYXRlKQogICAgfSBlbHNlIHsK' +
    'ICAgICAgY29uc3Qgc3RhcnQgPSBvcHRzLnNlYXNvblN0YXJ0ID8/IG5leHRTZWFzb25TdGFydCgpCiAgICAgIGNvbnN0IHcgPSBz' +
    'ZWFzb25XaW5kb3dzKHN0YXJ0KQoKICAgICAgY29uc3QgeyBkYXRhOiBtYXhSb3cgfSA9IGF3YWl0IGRiCiAgICAgICAgLmZyb20o' +
    'J3NlYXNvbnMnKQogICAgICAgIC5zZWxlY3QoJ3NlYXNvbl9udW1iZXInKQogICAgICAgIC5vcmRlcignc2Vhc29uX251bWJlcics' +
    'IHsgYXNjZW5kaW5nOiBmYWxzZSB9KQogICAgICAgIC5saW1pdCgxKQogICAgICAgIC5tYXliZVNpbmdsZSgpCgogICAgICBjb25z' +
    'dCB7IGRhdGE6IGNyZWF0ZWQsIGVycm9yIH0gPSBhd2FpdCBkYgogICAgICAgIC5mcm9tKCdzZWFzb25zJykKICAgICAgICAuaW5z' +
    'ZXJ0KHsKICAgICAgICAgIHNlYXNvbl9udW1iZXI6IChtYXhSb3c/LnNlYXNvbl9udW1iZXIgPz8gMCkgKyAxLAogICAgICAgICAg' +
    'c3RhcnRfZGF0ZTogdy5zdGFydF9kYXRlLnRvSVNPU3RyaW5nKCksCiAgICAgICAgICBlbmRfZGF0ZTogdy5lbmRfZGF0ZS50b0lT' +
    'T1N0cmluZygpLAogICAgICAgICAgdHJhbnNmZXJfd2luZG93XzFfb3Blbjogdy50cmFuc2Zlcl93aW5kb3dfMV9vcGVuLnRvSVNP' +
    'U3RyaW5nKCksCiAgICAgICAgICB0cmFuc2Zlcl93aW5kb3dfMV9jbG9zZTogdy50cmFuc2Zlcl93aW5kb3dfMV9jbG9zZS50b0lT' +
    'T1N0cmluZygpLAogICAgICAgICAgdHJhbnNmZXJfd2luZG93XzJfb3Blbjogdy50cmFuc2Zlcl93aW5kb3dfMl9vcGVuLnRvSVNP' +
    'U3RyaW5nKCksCiAgICAgICAgICB0cmFuc2Zlcl93aW5kb3dfMl9jbG9zZTogdy50cmFuc2Zlcl93aW5kb3dfMl9jbG9zZS50b0lT' +
    'T1N0cmluZygpLAogICAgICAgICAgaXNfYWN0aXZlOiB0cnVlLAogICAgICAgIH0pCiAgICAgICAgLnNlbGVjdCgnaWQsIHN0YXJ0' +
    'X2RhdGUnKQogICAgICAgIC5zaW5nbGUoKQoKICAgICAgaWYgKGVycm9yKSB0aHJvdyBuZXcgRXJyb3IoYEZhaWxlZCB0byBjcmVh' +
    'dGUgc2Vhc29uOiAke2Vycm9yLm1lc3NhZ2V9YCkKICAgICAgc2Vhc29uSWQgPSBjcmVhdGVkLmlkCiAgICAgIHNlYXNvblN0YXJ0' +
    'ID0gbmV3IERhdGUoY3JlYXRlZC5zdGFydF9kYXRlKQogICAgfQogIH0KICBpZiAoIXNlYXNvblN0YXJ0KSBzZWFzb25TdGFydCA9' +
    'IG5leHRTZWFzb25TdGFydCgpCgogIC8vIC0tLS0tLS0tIGxlYWd1ZSAtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0KICBjb25zdCB7IGNvdW50OiBleGlzdGluZyB9ID0gYXdhaXQgZGIKICAgIC5mcm9tKCdsZWFn' +
    'dWVzJykKICAgIC5zZWxlY3QoJ2lkJywgeyBjb3VudDogJ2V4YWN0JywgaGVhZDogdHJ1ZSB9KQogICAgLmVxKCd0aWVyJywgdGll' +
    'cikKCiAgY29uc3QgaW5zdGFuY2VOdW1iZXIgPSBvcHRzLmluc3RhbmNlTnVtYmVyID8/IChleGlzdGluZyA/PyAwKSArIDEKCiAg' +
    'Y29uc3QgeyBkYXRhOiBsZWFndWUsIGVycm9yOiBsZWFndWVFcnIgfSA9IGF3YWl0IGRiCiAgICAuZnJvbSgnbGVhZ3VlcycpCiAg' +
    'ICAuaW5zZXJ0KHsgbmFtZTogYCR7dGllcn0gTGVhZ3VlICR7aW5zdGFuY2VOdW1iZXJ9YCwgdGllciwgc2Vhc29uX2lkOiBzZWFz' +
    'b25JZCB9KQogICAgLnNlbGVjdCgnaWQnKQogICAgLnNpbmdsZSgpCgogIGlmIChsZWFndWVFcnIpIHRocm93IG5ldyBFcnJvcihg' +
    'RmFpbGVkIHRvIGNyZWF0ZSBsZWFndWU6ICR7bGVhZ3VlRXJyLm1lc3NhZ2V9YCkKICBjb25zdCBsZWFndWVJZCA9IGxlYWd1ZS5p' +
    'ZAoKICAvLyAtLS0tLS0tLSBjbHVicyAtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0t' +
    'LS0tCiAgY29uc3QgbmFtZXMgPSBnZW5lcmF0ZUNsdWJOYW1lcyhDTFVCU19QRVJfSU5TVEFOQ0UpCiAgY29uc3QgY29sb3JzID0g' +
    'c2h1ZmZsZShCQURHRV9DT0xPUlMpCgogIGNvbnN0IHsgZGF0YTogY2x1YnMsIGVycm9yOiBjbHViRXJyIH0gPSBhd2FpdCBkYgog' +
    'ICAgLmZyb20oJ2NsdWJzJykKICAgIC5pbnNlcnQoCiAgICAgIG5hbWVzLm1hcCgobmFtZSwgaSkgPT4gKHsKICAgICAgICBuYW1l' +
    'LAogICAgICAgIGxlYWd1ZV90aWVyOiB0aWVyLAogICAgICAgIGJhZGdlX2NvbG9yOiBjb2xvcnNbaSAlIGNvbG9ycy5sZW5ndGhd' +
    'LAogICAgICAgIGhvbWVfa2l0X2NvbG9yOiBjb2xvcnNbaSAlIGNvbG9ycy5sZW5ndGhdLAogICAgICAgIGF3YXlfa2l0X2NvbG9y' +
    'OiAnI0ZGRkZGRicsCiAgICAgICAgc2VsZWN0ZWRfZm9ybWF0aW9uOiAnNC00LTInLAogICAgICAgIHNlbGVjdGVkX3RhY3RpYzog' +
    'J2JhbGFuY2VkJywKICAgICAgICBzdGFkaXVtX2xldmVsOiAxLAogICAgICAgIGNvYWNoaW5nX3N0YWZmX2xldmVsOiAxLAogICAg' +
    'ICAgIHRyYWluaW5nX2ZhY2lsaXRpZXNfbGV2ZWw6IDEsCiAgICAgIH0pKSwKICAgICkKICAgIC5zZWxlY3QoJ2lkLCBuYW1lJykK' +
    'CiAgaWYgKGNsdWJFcnIpIHRocm93IG5ldyBFcnJvcihgRmFpbGVkIHRvIGNyZWF0ZSBjbHViczogJHtjbHViRXJyLm1lc3NhZ2V9' +
    'YCkKCiAgLy8ga2VlcCB0aGUgcGl2b3QgZmlyc3Qgc28gaXQgbGFuZHMgYXQgbGVhZ3VlX3Bvc2l0aW9uIDEgaW4gdGhlIGZpeHR1' +
    'cmUgcm90YXRpb24KICBjb25zdCBvcmRlcmVkID0gWwogICAgY2x1YnMuZmluZCgoYykgPT4gYy5uYW1lID09PSBQSVZPVF9DTFVC' +
    'X05BTUUpISwKICAgIC4uLmNsdWJzLmZpbHRlcigoYykgPT4gYy5uYW1lICE9PSBQSVZPVF9DTFVCX05BTUUpLAogIF0KICBjb25z' +
    'dCBjbHViSWRzID0gb3JkZXJlZC5tYXAoKGMpID0+IGMuaWQpCgogIC8vIC0tLS0tLS0tIHNxdWFkcyAtLS0tLS0tLS0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0KICBjb25zdCBhbGxQbGF5ZXJzID0gb3JkZXJlZC5mbGF0TWFw' +
    'KChjbHViKSA9PgogICAgYXNzaWduU3F1YWRSb2xlcyhnZW5lcmF0ZVNxdWFkKHRpZXIpKS5tYXAoKHApID0+ICh7IC4uLnAsIGNs' +
    'dWJfaWQ6IGNsdWIuaWQgfSkpLAogICkKCiAgY29uc3QgeyBlcnJvcjogcGxheWVyRXJyIH0gPSBhd2FpdCBkYi5mcm9tKCdwbGF5' +
    'ZXJzJykuaW5zZXJ0KGFsbFBsYXllcnMpCiAgaWYgKHBsYXllckVycikgdGhyb3cgbmV3IEVycm9yKGBGYWlsZWQgdG8gY3JlYXRl' +
    'IHBsYXllcnM6ICR7cGxheWVyRXJyLm1lc3NhZ2V9YCkKCiAgLy8gLS0tLS0tLS0gc3RhbmRpbmdzIC0tLS0tLS0tLS0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLQogIGNvbnN0IHsgZXJyb3I6IHN0YW5kaW5nc0VyciB9ID0gYXdhaXQg' +
    'ZGIuZnJvbSgnbGVhZ3VlX2NsdWJzJykuaW5zZXJ0KAogICAgY2x1Yklkcy5tYXAoKGNsdWJfaWQsIGkpID0+ICh7CiAgICAgIGxl' +
    'YWd1ZV9pZDogbGVhZ3VlSWQsCiAgICAgIGNsdWJfaWQsCiAgICAgIHJvdGF0aW9uX3Nsb3Q6IGkgKyAxLAogICAgICBwbGF5ZWQ6' +
    'IDAsIHdvbjogMCwgZHJhd246IDAsIGxvc3Q6IDAsCiAgICAgIGdvYWxzX2ZvcjogMCwgZ29hbHNfYWdhaW5zdDogMCwgcG9pbnRz' +
    'OiAwLAogICAgfSkpLAogICkKICBpZiAoc3RhbmRpbmdzRXJyKSB0aHJvdyBuZXcgRXJyb3IoYEZhaWxlZCB0byBjcmVhdGUgc3Rh' +
    'bmRpbmdzOiAke3N0YW5kaW5nc0Vyci5tZXNzYWdlfWApCgogIC8vIC0tLS0tLS0tIGZpeHR1cmVzIC0tLS0tLS0tLS0tLS0tLS0t' +
    'LS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0KICBjb25zdCBzY2hlZHVsZWQgPSBzY2hlZHVsZUZpeHR1cmVzKGdl' +
    'bmVyYXRlUm91bmRzKGNsdWJJZHMsIHRydWUpLCBzZWFzb25TdGFydCkKCiAgY29uc3QgeyBlcnJvcjogZml4dHVyZUVyciB9ID0g' +
    'YXdhaXQgZGIuZnJvbSgnbWF0Y2hlcycpLmluc2VydCgKICAgIHNjaGVkdWxlZC5tYXAoKGYpID0+ICh7CiAgICAgIGxlYWd1ZV9p' +
    'ZDogbGVhZ3VlSWQsCiAgICAgIHNlYXNvbl9pZDogc2Vhc29uSWQsCiAgICAgIHJvdW5kOiBmLnJvdW5kLAogICAgICBob21lX2Ns' +
    'dWJfaWQ6IGYuaG9tZUNsdWJJZCwKICAgICAgYXdheV9jbHViX2lkOiBmLmF3YXlDbHViSWQsCiAgICAgIG1hdGNoX2RhdGU6IGYu' +
    'a2lja29mZi50b0lTT1N0cmluZygpLAogICAgICBzdGF0dXM6ICdzY2hlZHVsZWQnLAogICAgICAvLyBOTyBPVkVSUklERSBBVCBL' +
    'SUNLT0ZGIChjaGF0IDQxKS4gaG9tZV9mb3JtYXRpb24gLyBhd2F5X2Zvcm1hdGlvbiAvCiAgICAgIC8vIGhvbWVfdGFjdGljIC8g' +
    'YXdheV90YWN0aWMgbWVhbiAiY2hhbmdlZCBkdXJpbmcgVEhJUyBtYXRjaCIgYW5kIG5vdGhpbmcKICAgICAgLy8gZWxzZS4gVGhl' +
    'eSB3ZXJlIGJlaW5nIGZpbGxlZCBpbiBoZXJlIHdpdGggNC00LTIgYW5kIGJhbGFuY2VkLCB3aGljaCB3YXMKICAgICAgLy8gaGFy' +
    'bWxlc3Mgb25seSB3aGlsZSB0aGUgZW5naW5lIGlnbm9yZWQgdGhlbSAtLSB0aGUgbW9tZW50IGl0IHN0YXJ0ZWQKICAgICAgLy8g' +
    'cmVhZGluZyB0aGVtLCBldmVyeSBtYXRjaCBpbiB0aGUgZ2FtZSB3YXMgcGxheWVkIDQtNC0yIGFuZCBiYWxhbmNlZAogICAgICAv' +
    'LyB3aGF0ZXZlciB0aGUgY2x1YiBwYWdlIHNhaWQsIGFuZCBPbGEgbG9zdCBtYXRjaGVzIHRvIGl0IGJlZm9yZSBhbnlvbmUKICAg' +
    'ICAgLy8gc3BvdHRlZCB3aHkuIExlZnQgdW5zZXQsIHRoZXkgbWVhbiAid2hhdGV2ZXIgdGhlIGNsdWIgaGFzIGNob3NlbiIuCiAg' +
    'ICAgIC8vIEEgdHJpZ2dlciAoMDI4KSBub3cgYmxhbmtzIHRoZW0gb24gaW5zZXJ0IHdoYXRldmVyIGFueSB3cml0ZXIgZG9lcy4K' +
    'ICAgICAgc3RhdHNfYXBwbGllZDogZmFsc2UsCiAgICB9KSksCiAgKQogIGlmIChmaXh0dXJlRXJyKSB0aHJvdyBuZXcgRXJyb3Io' +
    'YEZhaWxlZCB0byBjcmVhdGUgZml4dHVyZXM6ICR7Zml4dHVyZUVyci5tZXNzYWdlfWApCgogIHJldHVybiB7CiAgICBsZWFndWVJ' +
    'ZCwKICAgIHNlYXNvbklkOiBzZWFzb25JZCEsCiAgICBjbHViSWRzLAogICAgcGxheWVyQ291bnQ6IGFsbFBsYXllcnMubGVuZ3Ro' +
    'LAogICAgZml4dHVyZUNvdW50OiBzY2hlZHVsZWQubGVuZ3RoLAogIH0KfQo=';

const MIGRATION = path.join('supabase', 'migrations', '028_no_override_at_kickoff.sql');
const MIGRATION_B64 =
    'LS0gMDI4X25vX292ZXJyaWRlX2F0X2tpY2tvZmYuc3FsCi0tCi0tIEEgTUFUQ0ggU1RBUlRTIFdJVEggTk8gT1ZFUlJJREUgKGNo' +
    'YXQgNDEpLgotLQotLSBtYXRjaGVzLmhvbWVfZm9ybWF0aW9uIC8gYXdheV9mb3JtYXRpb24gLyBob21lX3RhY3RpYyAvIGF3YXlf' +
    'dGFjdGljIG1lYW4gb25lCi0tIHRoaW5nOiBhIGNoYW5nZSB0aGUgbWFuYWdlciBtYWRlIERVUklORyB0aGF0IG1hdGNoLiBOdWxs' +
    'IG1lYW5zICJ3aGF0ZXZlciB0aGUKLS0gY2x1YiBoYXMgY2hvc2VuIi4KLS0KLS0gVGhlIGNvbHVtbnMgYXJlIG9sZGVyIHRoYW4g' +
    'dGhhdCBtZWFuaW5nLiBsZWFndWVDcmVhdG9yIGFuZCBhcHBseV9yb2xsb3ZlcgotLSBib3RoIGZpbGxlZCB0aGVtIHdpdGggJzQt' +
    'NC0yJyBhbmQgJ2JhbGFuY2VkJyBhdCBmaXh0dXJlIGNyZWF0aW9uLCB3aGljaCB3YXMKLS0gaGFybWxlc3Mgb25seSB3aGlsZSBu' +
    'b3RoaW5nIHJlYWQgdGhlbS4gTWlncmF0aW9uIDAyNiBtYWRlIHRoZSBlbmdpbmUgcmVhZAotLSB0aGVtIC0tIGFuZCBmcm9tIHRo' +
    'YXQgZGVwbG95IGV2ZXJ5IG1hdGNoIGluIHRoZSBnYW1lIHdhcyBwbGF5ZWQgNC00LTIgYW5kCi0tIGJhbGFuY2VkLCB3aGF0ZXZl' +
    'ciB0aGUgY2x1YiBwYWdlIHNob3dlZC4gT2xhIGxvc3QgYW5kIGRyZXcgbWF0Y2hlcyB0byBpdAotLSBiZWZvcmUgaXQgd2FzIGZv' +
    'dW5kLiBSb3VuZHMgMzEgdG8gMzYgb2YgU2Vhc29uIDUgd2VyZSBhbGwgcGxheWVkIHRoYXQgd2F5LgotLQotLSBSYXRoZXIgdGhh' +
    'biBjaGFzZSBldmVyeSB3cml0ZXIgLS0gbGVhZ3VlQ3JlYXRvciwgYXBwbHlfcm9sbG92ZXIsIGFuZCB3aGF0ZXZlcgotLSBjb21l' +
    'cyBuZXh0IC0tIHRoZSBydWxlIGlzIGVuZm9yY2VkIGF0IHRoZSB0YWJsZS4gTm90aGluZyBjYW4gc2V0IHRoZXNlIGF0Ci0tIGNy' +
    'ZWF0aW9uIHRpbWUuIE9ubHkgdGhlIFVQREFURSBpbiAvYXBpL21hdGNoLCBkdXJpbmcgYSBsaXZlIG1hdGNoLCBjYW4uCi0tCi0t' +
    'IGFwcGx5X3JvbGxvdmVyIHN0aWxsIGhhcyAnNC00LTInIGFuZCAnYmFsYW5jZWQnIHdyaXR0ZW4gaW50byBpdHMgZml4dHVyZQot' +
    'LSBpbnNlcnQuIFRoZSB0cmlnZ2VyIG1ha2VzIHRoYXQgZGVhZCB0ZXh0LiBJdCBpcyBsZWZ0IGFsb25lIGRlbGliZXJhdGVseTog' +
    'dGhpcwotLSBsYW5kZWQgb24gcm9sbG92ZXIgZGF5IGFuZCByZXdyaXRpbmcgdGhhdCBmdW5jdGlvbiB3YXMgbm90IHdvcnRoIHRo' +
    'ZSByaXNrLgotLSBXb3J0aCBjbGVhbmluZyB1cCBsYXRlci4KCmNyZWF0ZSBvciByZXBsYWNlIGZ1bmN0aW9uIHB1YmxpYy5tYXRj' +
    'aGVzX3N0YXJ0X3dpdGhfbm9fb3ZlcnJpZGUoKQpyZXR1cm5zIHRyaWdnZXIgbGFuZ3VhZ2UgcGxwZ3NxbCBzZXQgc2VhcmNoX3Bh' +
    'dGggdG8gJ3B1YmxpYycgYXMgJCQKYmVnaW4KICBuZXcuaG9tZV9mb3JtYXRpb24gOj0gbnVsbDsKICBuZXcuYXdheV9mb3JtYXRp' +
    'b24gOj0gbnVsbDsKICBuZXcuaG9tZV90YWN0aWMgICAgOj0gbnVsbDsKICBuZXcuYXdheV90YWN0aWMgICAgOj0gbnVsbDsKICBy' +
    'ZXR1cm4gbmV3OwplbmQ7CiQkOwoKZHJvcCB0cmlnZ2VyIGlmIGV4aXN0cyBtYXRjaGVzX25vX292ZXJyaWRlX29uX2luc2VydCBv' +
    'biBtYXRjaGVzOwoKY3JlYXRlIHRyaWdnZXIgbWF0Y2hlc19ub19vdmVycmlkZV9vbl9pbnNlcnQKYmVmb3JlIGluc2VydCBvbiBt' +
    'YXRjaGVzCmZvciBlYWNoIHJvdyBleGVjdXRlIGZ1bmN0aW9uIHB1YmxpYy5tYXRjaGVzX3N0YXJ0X3dpdGhfbm9fb3ZlcnJpZGUo' +
    'KTsK';

if (!fs.existsSync(TARGET)) {
  console.log('Could not find ' + TARGET);
  console.log('STOPPED. Nothing was changed.');
  process.exit(1);
}

const current = fs.readFileSync(TARGET, 'utf8');

if (current.indexOf(NEW_MARKER) !== -1) {
  console.log('This change is already in place.');
  console.log('Nothing was changed.');
  process.exit(0);
}

if (current.indexOf(OLD_MARKER) === -1) {
  console.log('Did not find the expected code in ' + TARGET + '.');
  console.log('STOPPED. Nothing was changed.');
  process.exit(1);
}

fs.mkdirSync(path.dirname(MIGRATION), { recursive: true });
fs.writeFileSync(MIGRATION, Buffer.from(MIGRATION_B64, 'base64').toString('utf8'));
console.log('Wrote ' + MIGRATION);

fs.writeFileSync(TARGET, Buffer.from(CREATOR_B64, 'base64').toString('utf8'));
console.log('Updated ' + TARGET);
console.log('Done.');
