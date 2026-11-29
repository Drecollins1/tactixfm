/**
 * Tactix FM — a player's name, and how much of it to show.
 *
 * WHY THIS IS SEPARATE FROM lib/namePool.ts. This file is imported by client
 * components; the pool is a few hundred kilobytes of strings that belong on
 * the server. Keeping the two apart keeps the pool out of the browser bundle.
 *
 * THE RULE. `players.name` holds the FULL name -- "Chukwuemeka Okafor". It is
 * the one stored form and the one written into history. Shortening happens at
 * the moment of drawing, never in the database, because a shortened name
 * cannot be lengthened again and the long form is the man's actual name.
 *
 * EVERY FUNCTION HERE IS SAFE ON THE OLD SHAPE. Every player generated before
 * this change is stored as "C. Okafor" -- an initial and a surname, with no
 * forename anywhere. Those rows are not going away: the cleanup renames only
 * what repeats. So `shortName('C. Okafor')` must return `'C. Okafor'`
 * unchanged rather than `'C. Okafor'` re-initialised into nonsense, and
 * `surnameOf` must work on both. They do, and the tests in
 * sim/player-names.ts hold them to it.
 */

/**
 * The particles that belong to the surname rather than standing on their own.
 *
 * WHY THIS EXISTS. The pool holds Dutch and Portuguese surnames -- "van Dijk",
 * "de Graaf" -- and the last word of "Lars van Dijk" is "Dijk", which is not
 * his name. Taking the last word alone produced "L. Dijk" on the team sheet
 * and "Dijk scores!" in the commentary, and it also defeated the no-repeated-
 * surname rule: two men called van Dijk and de Dijk would have looked
 * distinct to it.
 *
 * Caught by the mix test in sim/player-names.ts, which found 83 surnames in
 * 20,000 draws that belonged to no group in the pool. They were all these.
 */
const PARTICLES = new Set([
  'de', 'del', 'della', 'di', 'da', 'das', 'dos', 'du', 'van', 'von', 'der',
  'den', 'ter', 'te', 'le', 'la', 'los', 'bin', 'ibn', 'el', 'al',
])

/**
 * His surname: "Chukwuemeka Okafor" -> "Okafor", "C. Okafor" -> "Okafor",
 * "Lars van Dijk" -> "van Dijk".
 *
 * It walks back over particles but never past the forename, so a man whose
 * whole name is "Van Persie" keeps both words and a man called "de Boer"
 * with no forename is not reduced to "Boer".
 */
export function surnameOf(name: string): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return ''
  let i = parts.length - 1
  while (i > 1 && PARTICLES.has(parts[i - 1].toLowerCase())) i--
  return parts.slice(i).join(' ')
}

/** The first word: "Chukwuemeka Okafor" -> "Chukwuemeka", "C. Okafor" -> "C." */
export function forenameOf(name: string): string {
  const parts = String(name ?? '').trim().split(/\s+/)
  return parts.length > 1 ? parts[0] : ''
}

/**
 * True when the first word is already just an initial -- "C." or "C" -- so
 * there is no forename to shorten. Every player made before this change is
 * one of these.
 */
export function isInitialOnly(name: string): boolean {
  const first = forenameOf(name)
  return first.length > 0 && /^[A-Za-z]\.?$/.test(first)
}

/**
 * The form for tight places: a shirt label on the pitch, a squad row on a
 * phone. "Chukwuemeka Okafor" -> "C. Okafor".
 *
 * IDEMPOTENT. Feed it a name that is already short and it comes back
 * untouched, so it is safe to apply anywhere without first asking which shape
 * the row is in. A single word comes back as itself: a man called only
 * "Okafor" is not turned into "O.".
 */
export function shortName(name: string): string {
  const n = String(name ?? '').trim()
  if (n.length === 0) return n
  const parts = n.split(/\s+/)
  if (parts.length === 1) return n
  if (isInitialOnly(n)) {
    // already "C. Okafor" (or "C Okafor"); normalise the stop and keep the rest
    const first = parts[0].replace(/\.$/, '')
    return `${first}. ${parts.slice(1).join(' ')}`
  }
  // "Chukwuemeka Adeboye Okafor" -> "C. Okafor": the forename initial and the
  // surname. A middle name is a disambiguator, not something to show.
  return `${parts[0][0].toUpperCase()}. ${surnameOf(n)}`
}

/**
 * The form for commentary and anywhere a sentence is being built about him.
 * Surname alone is how football is spoken -- "Okafor scores!" -- and it keeps
 * a line of commentary the length it has always been.
 *
 * A man whose surname repeats inside his own squad would be ambiguous here,
 * which is one more reason the generator refuses to repeat one.
 */
export function matchName(name: string): string {
  return surnameOf(name) || String(name ?? '').trim()
}

/**
 * How long a name is once shortened -- for deciding whether a layout can take
 * the full one. Used by the squad list, which shows the full name when it
 * fits and the short one when it does not.
 */
export const NAME_FITS_UP_TO = 19

/** The full name where there is room for it, the short one where there is not. */
export function listName(name: string): string {
  const n = String(name ?? '').trim()
  return n.length <= NAME_FITS_UP_TO ? n : shortName(n)
}
