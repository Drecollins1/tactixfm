/**
 * Tactix FM — does the training screen tell the truth about the rollover?
 *
 *   npx --yes tsx sim/training-bands.ts
 *
 * No database at all: lib/trainingBands.ts against lib/ageing.ts's own rule,
 * re-implemented here from the source so that a mistake in one is not
 * copied into the other.
 *
 * The screen makes a promise to a manager about what focus buys. If that
 * promise and the engine disagree, the manager is being lied to -- which is
 * worse than the screen not existing, because he would spend slots on it.
 */
import {
  trainingBand,
  growsWithoutPlaying,
  groupOf,
  matchesSearch,
} from '../lib/trainingBands'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
function check(ok: boolean, what: string, detail = '') {
  if (!ok) fail++
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${what}${detail ? `   ${detail}` : ''}`)
}

/**
 * lib/ageing.ts:205-219, written out again rather than imported.
 *
 * EVERY int() IS DRAWN SEPARATELY, which is the thing to get right here. The
 * first version of this file replaced all of them with one "low or high"
 * flag, so it could not express the case that matters most -- ordinary
 * growth rolling low while the focus bonus rolls high -- and it reported the
 * screen over-promising on 120 players who were being told the truth. The
 * test was wrong, not the label.
 *
 * So the draws come in as an object and the caller enumerates them.
 */
interface Draws {
  /** int(2,5): a young man's growth, scaled by playing time */
  growth: number
  /** int(0,1): what a young man gets for NOT playing */
  idle: number
  /** int(1,2): a 24-to-29 man's growth, scaled by playing time */
  grown: number
  /** int(1,2) at 30-32, int(1,3) at 33+: the decline */
  decline: number
  /** int(1,2): what focus adds to a man under 24 */
  bonus: number
}

function engineNext(
  age: number | null,
  rating: number,
  potential: number | null,
  focus: boolean,
  share: number,
  d: Draws,
): number {
  const a = (age ?? 25) + 1
  const pot = Math.max(rating, potential ?? rating)
  let next = rating
  if (a <= 23) {
    next = Math.min(pot, rating + Math.round(d.growth * share + d.idle * (1 - share)) + (focus ? d.bonus : 0))
  } else if (a <= 29) {
    next = Math.min(pot, rating + Math.round(d.grown * share) + (focus ? 1 : 0))
  } else if (a <= 32) {
    next = rating - Math.max(0, Math.min(2, d.decline) - (focus ? 1 : 0))
  } else {
    next = rating - Math.max(0, d.decline - (focus ? 1 : 0))
  }
  return Math.max(40, Math.min(99, next))
}

/** Every combination the engine can roll, with playing time sampled across. */
function* everyDraw(): Generator<{ share: number; d: Draws }> {
  for (const share of [0, 0.25, 0.5, 0.75, 1]) {
    for (const growth of [2, 3, 4, 5]) {
      for (const idle of [0, 1]) {
        for (const grown of [1, 2]) {
          for (const decline of [1, 2, 3]) {
            for (const bonus of [1, 2]) {
              yield { share, d: { growth, idle, grown, decline, bonus } }
            }
          }
        }
      }
    }
  }
}

/** The largest number of points focus is ever worth to this man. */
function bestFocusGain(age: number | null, rating: number, potential: number | null): number {
  let best = 0
  for (const { share, d } of everyDraw()) {
    const gain = engineNext(age, rating, potential, true, share, d) -
                 engineNext(age, rating, potential, false, share, d)
    if (gain > best) best = gain
  }
  return best
}

/** Is there ANY draw of the dice where focus changes this man's outcome? */
function focusEverHelps(age: number | null, rating: number, potential: number | null): boolean {
  return bestFocusGain(age, rating, potential) > 0
}

;(async () => {
  // ----------------------------------------------------------------
  rule('1. THE LABEL AGREES WITH THE ENGINE, EVERY AGE AND EVERY RATING')

  /**
   * The whole space a real player can occupy: ages 15 to 40, ratings 40 to
   * 99, potentials from the rating down by 3 (a stale one) up to +20.
   * `worth` on the band must mean exactly "focus changes something".
   */
  let cases = 0, wrong = 0
  const examples: string[] = []
  for (let age = 15; age <= 40; age++) {
    for (let rating = 40; rating <= 99; rating += 3) {
      for (const gap of [-3, 0, 1, 2, 5, 20]) {
        const potential = Math.min(99, rating + gap)
        cases++
        const band = trainingBand({ age, overall_rating: rating, potential_rating: potential })
        const truth = focusEverHelps(age, rating, potential)
        if (band.worth !== truth) {
          wrong++
          if (examples.length < 6) {
            examples.push(`age ${age} (ages as ${age + 1}), ${rating}/${potential}: ` +
              `band says worth=${band.worth}, engine says ${truth} -- "${band.says}"`)
          }
        }
      }
    }
  }
  for (const e of examples) say(`    ${e}`)
  check(wrong === 0, `"focus is worth it" matches the engine`, `${cases - wrong} of ${cases}`)

  // ----------------------------------------------------------------
  rule('2. THE AGE IS NEXT SEASON\'S, WHICH IS THE EASY ONE TO GET WRONG')

  // 22 today ages as 23 -> still the fast band. 23 today ages as 24 -> not.
  const at22 = trainingBand({ age: 22, overall_rating: 70, potential_rating: 85 })
  const at23 = trainingBand({ age: 23, overall_rating: 70, potential_rating: 85 })
  check(at22.kind === 'grow-fast', '22 today is in the fast band', `${at22.kind}, ages as ${at22.nextAge}`)
  check(at23.kind === 'grow', '23 today is NOT -- he ages as 24', `${at23.kind}, ages as ${at23.nextAge}`)
  check(at23.says.includes('adds 1 to his growth'), 'and is told "adds 1", not "1-2"', at23.says)

  // 28 today ages as 29 -> still growth. 29 today ages as 30 -> decline.
  const at28 = trainingBand({ age: 28, overall_rating: 70, potential_rating: 85 })
  const at29 = trainingBand({ age: 29, overall_rating: 70, potential_rating: 85 })
  check(at28.kind === 'grow', '28 today still grows', `ages as ${at28.nextAge}`)
  check(at29.kind === 'slow-decline', '29 today is already declining', `ages as ${at29.nextAge}`)

  // 32 today ages as 33 -> the steeper band, but the label is the same
  const at32 = trainingBand({ age: 32, overall_rating: 70, potential_rating: 70 })
  check(at32.kind === 'slow-decline', '32 today declines, and focus still slows it by 1')

  // ----------------------------------------------------------------
  rule('3. NO PROMISE THE CAP WILL NOT KEEP')

  const room1 = trainingBand({ age: 20, overall_rating: 76, potential_rating: 77 })
  check(room1.says === 'Focus adds 1 to his growth · 1 below his ceiling',
        'one below his ceiling, a young man is promised 1 -- not 1 to 2', room1.says)
  const room5 = trainingBand({ age: 20, overall_rating: 72, potential_rating: 77 })
  check(room5.says.includes('1–2'), 'five below, he is promised 1 to 2', room5.says)
  check(room5.room === 5, 'and the room is stated', `${room5.room}`)

  /**
   * The biggest number a label mentions must be reachable by SOME draw.
   * Checked across every age and every gap, not just the young ones, so a
   * label that promises 1 to a man who can never gain anything would be
   * caught here as well as by section 1.
   */
  let overPromised = 0
  const bad: string[] = []
  for (let age = 15; age <= 40; age++) {
    for (let rating = 40; rating <= 98; rating += 2) {
      for (const gap of [0, 1, 2, 3, 10]) {
        const potential = Math.min(99, rating + gap)
        const b = trainingBand({ age, overall_rating: rating, potential_rating: potential })
        if (!b.worth) continue
        const claimed = b.says.includes('1–2') ? 2 : 1
        const best = bestFocusGain(age, rating, potential)
        if (claimed > best) {
          overPromised++
          if (bad.length < 5) {
            bad.push(`age ${age}, ${rating}/${potential}: claims ${claimed}, engine gives at most ${best} -- "${b.says}"`)
          }
        }
      }
    }
  }
  for (const e of bad) say(`    ${e}`)
  check(overPromised === 0, 'no label claims more than the engine can ever give',
        `${overPromised} over-promised`)

  // ----------------------------------------------------------------
  rule('4. THE CEILING AND THE FLOOR ARE NAMED')

  const ceil = trainingBand({ age: 27, overall_rating: 74, potential_rating: 74 })
  check(ceil.kind === 'ceiling' && !ceil.worth, 'at his potential under 30: buys nothing', ceil.says)
  check(!focusEverHelps(27, 74, 74), '  and the engine agrees')

  const stale = trainingBand({ age: 25, overall_rating: 72, potential_rating: 69 })
  check(stale.kind === 'ceiling' && stale.room === 0,
        'a potential BELOW the rating reads as no room, never negative', `room ${stale.room}`)

  const floor = trainingBand({ age: 35, overall_rating: 40, potential_rating: 44 })
  check(floor.kind === 'floor' && !floor.worth, 'at the rating floor over 30: buys nothing', floor.says)
  check(!focusEverHelps(35, 40, 44), '  and the engine agrees')

  const noPot = trainingBand({ age: 24, overall_rating: 61, potential_rating: null })
  check(noPot.kind === 'ceiling', 'no potential recorded: treated as his own ceiling', noPot.says)
  const noAge = trainingBand({ age: null, overall_rating: 64, potential_rating: 72 })
  check(noAge.nextAge === 26, 'no age recorded: the rule\'s own fallback of 25, so 26', `${noAge.nextAge}`)

  const at99 = trainingBand({ age: 20, overall_rating: 99, potential_rating: 99 })
  check(at99.kind === 'ceiling', '99 is the engine\'s hard cap, so there is nothing to add')

  // ----------------------------------------------------------------
  rule('5. "EVEN WITHOUT PLAYING" IS SAID ONLY WHERE IT IS TRUE')

  // Under 24 the bonus sits outside the share multiplier; from 24 it does not
  // change with share either, but the ORDINARY growth does -- so the line is
  // only interesting for a young man who is not in the eleven.
  const young = trainingBand({ age: 19, overall_rating: 68, potential_rating: 84 })
  check(growsWithoutPlaying(young, 'Reserve'), 'a young reserve is told so')
  check(growsWithoutPlaying(young, 'Bench'), 'a young substitute is told so')
  check(!growsWithoutPlaying(young, 'Starting XI'), 'a young starter is not -- he plays anyway')
  const older = trainingBand({ age: 27, overall_rating: 70, potential_rating: 80 })
  check(!growsWithoutPlaying(older, 'Reserve'), 'and a 27-year-old reserve is not told it')

  // It must actually be true: with share 0 -- no appearances at all -- focus
  // still moves a young man, because his bonus sits outside the multiplier.
  const lowest: Draws = { growth: 2, idle: 0, grown: 1, decline: 1, bonus: 1 }
  const benched = engineNext(19, 68, 84, true, 0, lowest) - engineNext(19, 68, 84, false, 0, lowest)
  check(benched >= 1, '  and the engine does grow him from the bench', `+${benched} with no apps`)

  // and the same man at 27 gains nothing extra from being focused while
  // benched beyond the flat +1, which is why the line is not shown for him
  const older27 = engineNext(27, 70, 80, true, 0, lowest) - engineNext(27, 70, 80, false, 0, lowest)
  check(older27 === 1, '  a 27-year-old gets the flat +1 and no more', `+${older27}`)

  // ----------------------------------------------------------------
  rule('6. THE FILTER KEEPS EVERYBODY')

  // The thirteen positions counted in production on 28 October.
  const LIVE = ['CB', 'CM', 'GK', 'ST', 'CAM', 'LB', 'CDM', 'RB', 'RM', 'LM', 'LW', 'RW', 'CF']
  const grouped = new Map<string, string[]>()
  for (const pos of LIVE) {
    const g = groupOf(pos)
    grouped.set(g, [...(grouped.get(g) ?? []), pos])
  }
  for (const [g, list] of grouped) say(`    ${g}: ${list.join(', ')}`)
  check(LIVE.every((p) => ['GK', 'DEF', 'MID', 'FWD'].includes(groupOf(p))),
        'every position the game uses lands in a group', `${LIVE.length} positions`)
  check(groupOf('GK') === 'GK' && groupOf('CB') === 'DEF' && groupOf('CAM') === 'MID' && groupOf('LW') === 'FWD',
        'and they land in the right one')
  check(groupOf('XYZ') === 'FWD', 'an unknown position is shown, not hidden')
  check(grouped.get('DEF')?.length === 3 && grouped.get('MID')?.length === 5 && grouped.get('FWD')?.length === 4,
        'the four chips cover 3 + 5 + 4 outfield positions plus the keeper')

  // ----------------------------------------------------------------
  rule('7. SEARCH FINDS A MAN HOWEVER HIS NAME IS TYPED')

  check(matchesSearch('A. Touré', 'toure'), 'without the accent')
  check(matchesSearch('A. Touré', 'TOURÉ'), 'in capitals, with it')
  check(matchesSearch('W. Diallo', 'dia'), 'by a fragment')
  check(matchesSearch('W. Diallo', ''), 'an empty search keeps everybody')
  check(matchesSearch('W. Diallo', '   '), 'and so does a blank one')
  check(!matchesSearch('W. Diallo', 'zzz'), 'and a miss is a miss')
  check(matchesSearch('E. Okonkwo', 'okonkwo') && !matchesSearch('E. Okonkwo', 'okonkwoo'),
        'the whole surname matches, one letter more does not')

  say()
  say(fail === 0 ? 'ALL PASS' : `${fail} FAILED`)
  process.exit(fail === 0 ? 0 : 1)
})()
