/**
 * Tactix FM — the squad-readiness note, every case (chat 60)
 *
 *   npx --yes tsx sim/readiness-note.ts
 *
 * Pure function, no database, nothing written.
 *
 * WHAT MATTERS HERE. The panel is the manager's only advance notice that he
 * is about to lose players, so three things have to hold: it is SILENT when
 * there is nothing to say, it is URGENT only when a side cannot actually be
 * fielded, and the two instants are printed in the manager's own clock as
 * well as Nigeria's. The last one is the easy thing to get wrong -- the
 * server renders in London and the manager does not live there.
 */
import { readinessNote, type Readiness } from '../lib/readiness'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '   -- ' + got}`)
  if (!cond) fail++
}

/** A club in good order: full side, full bench, three keepers, nobody going. */
const fine: Readiness = {
  squadSize: 25, xi: 11, bench: 7, benchWanted: 7, keepers: 3,
  // eleven fit men with exactly one keeper among them -- a legal side
  fitXi: 11, keepersInXi: 1,
  afterRetirements: 25, keepersAfter: 3, retiring: [],
  retiresAt: '2026-11-15T21:00:00.000Z',
  windowClosesAt: '2026-11-09T23:00:00.000Z',
  windowOpensAt: '2026-11-12T17:00:00.000Z',
  windowOpen: true,
  now: Date.parse('2026-11-08T21:00:00.000Z'),
}
const man = (over: Partial<Readiness['retiring'][number]> = {}) => ({
  id: 'p1', name: 'A. Okafor', position: 'CB', age: 35, rating: 58, inXi: false, ...over,
})

const LAGOS = 'Africa/Lagos'
const LONDON = 'Europe/London'
const AUCKLAND = 'Pacific/Auckland'

rule('1. SILENT WHEN THERE IS NOTHING TO SAY')
ok('a club in good order gets no panel at all', readinessNote(fine, LAGOS) === null,
  JSON.stringify(readinessNote(fine, LAGOS)))
ok('no payload, no panel', readinessNote(null, LAGOS) === null)
say('   (a panel that shows for everybody is read by nobody)')

rule('2. A SHORT BENCH IS A NOTE, NOT AN EMERGENCY')
const shortBench = readinessNote({ ...fine, bench: 4 }, LAGOS)
ok('it says something', shortBench !== null)
ok('and names the shortfall', Boolean(shortBench?.headline.includes('4 of 7')),
  shortBench?.headline)
ok('but it is NOT urgent', shortBench?.urgent === false)

rule('3. RETIREMENTS, WITH THE DATE AND THE DEADLINE')
const two = readinessNote({
  ...fine, squadSize: 25, afterRetirements: 23, keepersAfter: 3,
  retiring: [man(), man({ id: 'p2', name: 'B. Musa', position: 'ST', age: 34, rating: 61, inXi: true })],
}, LAGOS)
ok('the headline counts them', Boolean(two?.headline.includes('2 of your players')), two?.headline)
ok('not urgent -- 23 players is a side', two?.urgent === false)
ok('it says when they go', two!.lines.some((l) => l.startsWith('They leave on')),
  JSON.stringify(two?.lines))
ok('it says what he will be left with',
  two!.lines.some((l) => l.includes('23 players')), JSON.stringify(two?.lines))
ok('it gives the transfer deadline',
  two!.lines.some((l) => l.includes('transfer window shuts')), JSON.stringify(two?.lines))

ok('it offers the market, because the window is open', two?.canSign === true)
ok('both men are listed', two?.leaving.length === 2)
ok('and the one in the side is flagged', two?.leaving.some((p) => p.inXi) === true)

const one = readinessNote({ ...fine, afterRetirements: 24, retiring: [man()] }, LAGOS)
ok('one player reads as "One of your players"',
  Boolean(one?.headline.startsWith('One of your players')), one?.headline)
ok('and "He leaves on", not "They"',
  one!.lines.some((l) => l.startsWith('He leaves on')), JSON.stringify(one?.lines))

rule('4. URGENT ONLY WHEN A SIDE CANNOT BE FIELDED')
const noGk = readinessNote({ ...fine, keepers: 0, keepersAfter: 0 }, LAGOS)
ok('no keeper at all is urgent', noGk?.urgent === true)
ok('and says so plainly', Boolean(noGk?.headline.includes('no goalkeeper')), noGk?.headline)
ok('it explains the consequence',
  noGk!.lines.some((l) => l.includes('cannot be played')), JSON.stringify(noGk?.lines))

const shortXi = readinessNote({ ...fine, xi: 9 }, LAGOS)
ok('an eleven of nine is urgent', shortXi?.urgent === true)
ok('and names the number', Boolean(shortXi?.headline.includes('only 9')), shortXi?.headline)

const losingLastGk = readinessNote({
  ...fine, keepers: 1, keepersAfter: 0, afterRetirements: 24,
  retiring: [man({ position: 'GK', name: 'C. Bello' })],
}, LAGOS)
ok('losing the last keeper is urgent', losingLastGk?.urgent === true)
ok('and is about the keeper, not the count',
  Boolean(losingLastGk?.headline.includes('goalkeeper retires')), losingLastGk?.headline)

const downTo10 = readinessNote({
  ...fine, squadSize: 12, afterRetirements: 10, keepersAfter: 2,
  retiring: [man(), man({ id: 'p2' })],
}, LAGOS)
ok('falling below eleven is urgent', downTo10?.urgent === true)
ok('and says the number he will be down to',
  Boolean(downTo10?.headline.includes('down to 10')), downTo10?.headline)

ok('a full squad with a keeper is never urgent',
  readinessNote({ ...fine, bench: 2 }, LAGOS)?.urgent === false)

rule('5. THE CLOCK IS THE MANAGER\'S, NOT THE SERVER\'S')
const payload: Readiness = { ...fine, afterRetirements: 24, retiring: [man()] }
const inLagos = readinessNote(payload, LAGOS)!
const inLondon = readinessNote(payload, LONDON)!
const inAuckland = readinessNote(payload, AUCKLAND)!
const leaveLine = (r: typeof inLagos) => r.lines.find((l) => l.startsWith('He leaves on')) ?? ''
say(`   Lagos     ${leaveLine(inLagos)}`)
say(`   London    ${leaveLine(inLondon)}`)
say(`   Auckland  ${leaveLine(inAuckland)}`)
ok('in Nigeria there is one clock and it is WAT',
  leaveLine(inLagos).includes('WAT') && !leaveLine(inLagos).includes('your time'),
  leaveLine(inLagos))
ok('in London the manager gets his own clock too',
  leaveLine(inLondon).includes('WAT') && leaveLine(inLondon).includes('your time'),
  leaveLine(inLondon))
ok('in Auckland too, with the date, because it is a different day',
  leaveLine(inAuckland).includes('your time'), leaveLine(inAuckland))
ok('the three are not all the same string',
  new Set([leaveLine(inLagos), leaveLine(inLondon), leaveLine(inAuckland)]).size === 3)

const noZoneYet = readinessNote(payload, null)!
say(`   first paint (no zone yet)  ${leaveLine(noZoneYet)}`)
ok('with no zone it still says something, in WAT alone',
  leaveLine(noZoneYet).includes('WAT') && !leaveLine(noZoneYet).includes('your time'),
  leaveLine(noZoneYet))
say('   -> the server renders this, so it must not guess a zone (useDeviceZone)')

rule('6. THE DEADLINE CHANGES ITS TONE WHEN IT IS NEARLY HERE')
/**
 * Ola, chat 60: warnings must show "during the preceding season and before
 * relevant transfer deadlines". The first half is free -- players.retiring
 * is set a season ahead. This is the second half.
 */
const withDeadline = (hoursAway: number): Readiness => {
  const now = Date.parse('2026-11-08T21:00:00.000Z')
  return {
    ...fine, now, afterRetirements: 24, retiring: [man()],
    windowOpen: true,
    windowClosesAt: new Date(now + hoursAway * 3600_000).toISOString(),
  }
}
const far = readinessNote(withDeadline(72), LAGOS)!
const near = readinessNote(withDeadline(4), LAGOS)!
const windowLine = (r: typeof far) =>
  r.lines.find((l) => /window shuts/.test(l)) ?? ''
say(`   three days out  ${windowLine(far)}`)
say(`   four hours out  ${windowLine(near)}`)
ok('three days out it simply states the deadline',
  !windowLine(far).startsWith('Last chance'), windowLine(far))
ok('four hours out it says last chance',
  windowLine(near).startsWith('Last chance'), windowLine(near))
ok('both still name the actual moment',
  windowLine(far).includes('WAT') && windowLine(near).includes('WAT'))
const past = readinessNote(withDeadline(-5), LAGOS)!
ok('a deadline already gone is not "last chance"',
  !windowLine(past).startsWith('Last chance'), windowLine(past))

/**
 * AND IT MUST BE CLEAR WHICH WINDOW (Ola, chat 60).
 *
 * "Last chance to sign anyone" read as though the player left at the end of
 * this window. He does not: retirement is at the rollover, and another
 * window usually opens in between. A manager who believed the old line
 * would think he had hours to replace a man he has days to replace.
 */
const nextLine = (r: typeof near) => r.lines.find((l) => /next one opens/.test(l)) ?? ''
say(`   and then           ${nextLine(near)}`)
ok('the urgency is scoped to THIS window, not to signing at all',
  windowLine(near).includes('this window') && !/sign anyone/.test(windowLine(near)),
  windowLine(near))
ok('and the next window is named in the same breath',
  nextLine(near).includes('opens'), nextLine(near))
ok('so does the unhurried version', nextLine(far).includes('opens'), nextLine(far))
const reopensBeforeRetirement = Date.parse(fine.windowOpensAt!) < Date.parse(fine.retiresAt!)
ok('the fixture is the real case: a window opens BEFORE the retirement',
  reopensBeforeRetirement,
  `${fine.windowOpensAt} vs ${fine.retiresAt}`)

rule('7. THE WINDOW WHEN IT IS SHUT')
const shut = readinessNote({ ...fine, windowOpen: false, afterRetirements: 24, retiring: [man()] }, LAGOS)!
ok('it says the window is shut',
  shut.lines.some((l) => l.includes('window is shut')), JSON.stringify(shut.lines))
ok('and when the next one opens',
  shut.lines.some((l) => l.includes('next one opens')), JSON.stringify(shut.lines))
ok('and does not offer the market', shut.canSign === false)

rule('8. MISSING INSTANTS DO NOT BREAK IT')
const noDates = readinessNote({
  ...fine, retiresAt: null, windowClosesAt: null, windowOpensAt: null,
  afterRetirements: 24, retiring: [man()],
}, LAGOS)
ok('it still produces a note', noDates !== null)
ok('with no "leaves on" line and no null in the text',
  !noDates!.lines.some((l) => l.includes('null') || l.includes('undefined')),
  JSON.stringify(noDates?.lines))
ok('and the headline is intact', Boolean(noDates?.headline))

/* ------------------------------------------------------------------- */
rule('THE GOALKEEPER IN THE ELEVEN (chat 60)')
/**
 * Ola kept the exactly-one-goalkeeper requirement and asked for a clear
 * warning, with the manager responsible for the correction. These are the
 * cases a 3-0 could otherwise be the first news of.
 *
 * The important distinction is SQUAD versus SELECTION. A manager with
 * three keepers and none of them in his side must not be told he has no
 * goalkeeper: he has three, and the fix is one tap on the Squad page.
 */
const noneNamed = readinessNote({ ...fine, keepersInXi: 0 }, LAGOS)
say(`   "${noneNamed?.headline}"`)
for (const l of noneNamed?.lines ?? []) say(`      ${l}`)
ok('it says something', noneNamed !== null)
ok('and it is URGENT: this fixture cannot start', noneNamed?.urgent === true)
ok('the headline is about the ELEVEN, not the squad',
  Boolean(noneNamed?.headline.includes('eleven')), noneNamed?.headline)
ok('IT DOES NOT CLAIM HE HAS NO GOALKEEPER -- he has three',
  !noneNamed!.headline.includes('squad has no goalkeeper'), noneNamed?.headline)
ok('and it names the fix and where to make it',
  noneNamed!.lines.some((l) => l.includes('Squad page')), JSON.stringify(noneNamed?.lines))

const twoNamed = readinessNote({ ...fine, keepersInXi: 2 }, LAGOS)
say(`   "${twoNamed?.headline}"`)
for (const l of twoNamed?.lines ?? []) say(`      ${l}`)
ok('two keepers in the side is urgent too', twoNamed?.urgent === true)
ok('the headline counts them',
  Boolean(twoNamed?.headline.includes('2 goalkeepers')), twoNamed?.headline)
ok('and it says exactly one may start',
  twoNamed!.lines.some((l) => l.includes('Exactly one may start')),
  JSON.stringify(twoNamed?.lines))

// the keeper is in the side but injured: a different sentence, because
// "put a fit goalkeeper in" is the fix and "you have none" is not true
const keeperHurt = readinessNote({ ...fine, keepers: 1, keepersInXi: 0, fitXi: 10 }, LAGOS)
say(`   "${keeperHurt?.headline}"`)
for (const l of keeperHurt?.lines ?? []) say(`      ${l}`)
ok('an injured only-keeper is urgent', keeperHurt?.urgent === true)
ok('and the note says he is injured rather than missing',
  keeperHurt!.lines.some((l) => l.includes('injured')), JSON.stringify(keeperHurt?.lines))

// no keeper ANYWHERE still gets the older, blunter message
const noneAtAll = readinessNote({ ...fine, keepers: 0, keepersInXi: 0 }, LAGOS)
ok('a squad with no keeper at all still reads "Your squad has no goalkeeper."',
  noneAtAll?.headline === 'Your squad has no goalkeeper.', noneAtAll?.headline)

rule('INJURED MEN IN THE ELEVEN')
/**
 * This case found a real gap. With a full eleven named, a full bench and
 * nobody retiring, readinessNote returned NULL -- so a manager who would
 * take the field with nine saw no panel at all, and the injury line could
 * never be reached. It needed a headline of its own.
 */
const hurt = readinessNote({ ...fine, fitXi: 9 }, LAGOS)
say(`   "${hurt?.headline}"`)
for (const l of hurt?.lines ?? []) say(`      ${l}`)
ok('THERE IS A PANEL AT ALL -- there was not, before this test', hurt !== null)
ok('the headline says what he would start with',
  Boolean(hurt?.headline.includes('start with 9')), hurt?.headline)
ok('and a line says how many are injured',
  hurt!.lines.some((l) => l === '2 players in your eleven are injured.'),
  JSON.stringify(hurt?.lines))
ok('nine fit men is a legal side, so it is NOT urgent', hurt?.urgent === false)

const oneHurt = readinessNote({ ...fine, fitXi: 10 }, LAGOS)
ok('one reads "One player ... is injured"',
  oneHurt!.lines.some((l) => l.includes('One player') && l.includes('is injured')),
  JSON.stringify(oneHurt?.lines))

// below the minimum side, and now it IS urgent
const tooFew = readinessNote({ ...fine, fitXi: 5 }, LAGOS)
say(`   "${tooFew?.headline}"`)
for (const l of tooFew?.lines ?? []) say(`      ${l}`)
ok('five fit men in the eleven IS urgent', tooFew?.urgent === true)
ok('and it still names the number', Boolean(tooFew?.headline.includes('5')),
  tooFew?.headline)

rule('AND NOTHING CHANGES FOR A CALLER THAT SENDS NEITHER COUNT')
/**
 * fitXi and keepersInXi are optional. A payload without them -- the shape
 * Release A ships today -- must behave exactly as it does now, or this
 * would be a change to a live panel rather than an addition to it.
 */
const { fitXi: _f, keepersInXi: _k, ...old } = fine
ok('a club in good order is still silent', readinessNote(old, LAGOS) === null)
const oldShortBench = readinessNote({ ...old, bench: 4 }, LAGOS)
ok('a short bench still reads the same and is still not urgent',
  oldShortBench?.headline === 'Your bench has 4 of 7 substitutes.'
  && oldShortBench?.urgent === false, oldShortBench?.headline)
const oldRetiring = readinessNote({ ...old, afterRetirements: 24, retiring: [man()] }, LAGOS)
ok('a retirement still reads the same',
  oldRetiring?.headline === 'One of your players retires when the season turns.',
  oldRetiring?.headline)
ok('and no line mentions injuries, because nothing said there were any',
  !oldRetiring!.lines.some((l) => l.includes('injured')),
  JSON.stringify(oldRetiring?.lines))
rule('9. THE ONE LINE THE PANEL IS WORTH WHEN IT IS SHUT')
/**
 * Ola, 9 November: "Start with a concise summary such as '2 players retiring
 * this Sunday · View details'". `summary` is the only thing a manager sees
 * until he opens it, so it has to be true on its own -- and it must never
 * become the place the deadlines are quietly re-worded.
 */
const twoGoing = readinessNote({
  ...fine, afterRetirements: 23, retiring: [man(), man({ id: 'b', name: 'B. Other' })],
}, LAGOS)
ok('it counts them and names the day',
  twoGoing?.summary === '2 players retiring this Sunday', twoGoing?.summary)

const oneGoing = readinessNote({
  ...fine, afterRetirements: 24, retiring: [man()],
}, LAGOS)
ok('one of them is a player, not players',
  oneGoing?.summary === '1 player retiring this Sunday', oneGoing?.summary)

/* a rollover further off than a week has no useful weekday to offer */
const farOff = readinessNote({
  ...fine, afterRetirements: 24, retiring: [man()],
  retiresAt: '2026-12-20T21:00:00.000Z',
}, LAGOS)
ok('beyond a week it stops pretending to be a weekday',
  farOff?.summary === '1 player retiring when the season turns', farOff?.summary)

const noDate = readinessNote({
  ...fine, afterRetirements: 24, retiring: [man()], retiresAt: null,
}, LAGOS)
ok('and a missing date does not print null',
  noDate?.summary === '1 player retiring when the season turns', noDate?.summary)

/**
 * THE URGENT ONE IS NOT TEASED. It renders open, with no control to shut it,
 * so its summary is its headline word for word -- if these two ever drift,
 * the panel would be promising one thing and showing another.
 */
const noKeeper = readinessNote({
  ...fine, keepers: 0, keepersAfter: 0, retiring: [],
}, LAGOS)
ok('an unplayable side summarises as its own headline',
  noKeeper?.urgent === true && noKeeper?.summary === noKeeper?.headline,
  `${noKeeper?.summary} / ${noKeeper?.headline}`)

/**
 * AND THE DEADLINES STAY WHERE THEY WERE. The summary is a teaser; every
 * instant keeps its full wording and its zone in `lines`, including the one
 * that stops "last chance" meaning "last chance ever" (Ola, chat 60).
 */
/* In Nigeria there is only one clock, so kickoffText gives the WAT half
   alone -- the second half would repeat it. Away from Nigeria both are
   named, and that is the case worth asserting. */
ok('the exact rollover is still in the detail, in WAT',
  Boolean(twoGoing?.lines.some((l) => l.includes('15 Nov') && l.includes('WAT'))),
  JSON.stringify(twoGoing?.lines))
const abroad = readinessNote({
  ...fine, afterRetirements: 23, retiring: [man()],
}, 'Pacific/Auckland')
ok('and a manager abroad is given both zones',
  Boolean(abroad?.lines.some((l) => l.includes('WAT') && l.includes('your time'))),
  JSON.stringify(abroad?.lines))
ok('while his summary still names only a weekday',
  !/WAT|your time/.test(abroad?.summary ?? ''), abroad?.summary)
ok('and the next window is still named beside the one that is shutting',
  Boolean(twoGoing?.lines.some((l) => l.includes('next one opens'))),
  JSON.stringify(twoGoing?.lines))
ok('so the summary never carries a deadline of its own',
  !/WAT|your time|shuts/.test(twoGoing?.summary ?? ''), twoGoing?.summary)

rule('10. WHAT IS WRONG TODAY, AND WHAT THE ROLLOVER WILL DO')
/**
 * Ola, 10 November: "In the urgent example, 'Your eleven has only 10
 * players' is followed by the entire retirement and transfer-window panel.
 * That recreates the oversized warning and leaves 'They leave...' without
 * an introduction."
 *
 * So the same lines are sorted into the two sections that render them. The
 * rule these checks exist to hold: NOTHING MOVES OUT OF `lines`. The split
 * is a view of that array, so if a line is ever written, re-worded or
 * dropped, the sum below stops matching and this fails.
 */
const shortSide = readinessNote({
  ...fine, xi: 10, afterRetirements: 23,
  retiring: [man(), man({ id: 'b', name: 'B. Other' })],
}, LAGOS)!

ok('every line is still in lines, and the split adds up to it',
  shortSide.urgentLines.length + shortSide.laterLines.length === shortSide.lines.length
  && [...shortSide.urgentLines, ...shortSide.laterLines].every((l) => shortSide.lines.includes(l)),
  JSON.stringify({ u: shortSide.urgentLines, l: shortSide.laterLines, all: shortSide.lines }))

ok('the urgent section carries what is wrong with the side today',
  shortSide.urgentLines.join(' ').includes('Pick a full side'),
  JSON.stringify(shortSide.urgentLines))

/* THE SENTENCE THAT HAD NO INTRODUCTION. */
ok('"They leave on" is not in the urgent section',
  !shortSide.urgentLines.some((l) => l.includes('They leave on')),
  JSON.stringify(shortSide.urgentLines))
ok('it is in the rollover section instead',
  shortSide.laterLines.some((l) => l.includes('They leave on') && l.includes('15 Nov')),
  JSON.stringify(shortSide.laterLines))
ok('and so is the window, with the next one beside it',
  shortSide.laterLines.some((l) => l.includes('window shuts'))
  && shortSide.laterLines.some((l) => l.includes('next one opens')),
  JSON.stringify(shortSide.laterLines))
ok('the urgent section holds nothing about the rollover at all',
  !/leave|window|retire/i.test(shortSide.urgentLines.join(' ')),
  JSON.stringify(shortSide.urgentLines))

/* THE ROLLOVER SECTION SAYS WHAT IT IS BEFORE IT IS OPENED. */
ok('an urgent note still labels its rollover fold by the retirements',
  shortSide.retiringSummary === '2 players retiring this Sunday', String(shortSide.retiringSummary))
ok('while its own summary stays the urgent headline',
  shortSide.summary === shortSide.headline, shortSide.summary)
ok('and the headline is still the one the calculation produced',
  shortSide.headline === 'Your eleven has only 10 players.', shortSide.headline)

/* WHICH ACTION BELONGS AT THE TOP. */
ok('a side to pick is a problem with today',
  shortSide.urgentNow === true)
const keeperGoing = readinessNote({
  ...fine, keepersAfter: 0, afterRetirements: 24,
  retiring: [man({ position: 'GK' })],
}, LAGOS)!
ok('a keeper the rollover is taking is not',
  keeperGoing.urgent === true && keeperGoing.urgentNow === false,
  `${keeperGoing.urgent} / ${keeperGoing.urgentNow}`)
ok('and that one is urgent about the season turning, so it says so',
  keeperGoing.headline.includes('retires when the season turns'), keeperGoing.headline)

/* NOBODY RETIRING, BUT THE SIDE CANNOT BE FIELDED: no retirement label to
   invent, and the leaving list is empty -- the fold must not claim one. */
const noneGoing = readinessNote({ ...fine, keepers: 0, keepersAfter: 0, retiring: [] }, LAGOS)!
ok('with nobody leaving there is no retirement label',
  noneGoing.retiringSummary === null, String(noneGoing.retiringSummary))
ok('and the urgent section still says a match cannot be played',
  noneGoing.urgentLines.some((l) => l.includes('cannot be played')),
  JSON.stringify(noneGoing.urgentLines))

/* AND A QUIET CLUB IS UNCHANGED: not urgent, so everything stays in the one
   fold it has always had -- urgentLines empty, lines whole. */
const quiet = readinessNote({
  ...fine, afterRetirements: 24, retiring: [man()],
}, LAGOS)!
ok('a note that is not urgent has no urgent lines to show',
  quiet.urgent === false && quiet.urgentLines.length === 0,
  JSON.stringify(quiet.urgentLines))
ok('and its fold still gets every line it ever had',
  quiet.laterLines.length === quiet.lines.length, JSON.stringify(quiet.lines))

say()
say(fail === 0 ? 'ALL CHECKS PASSED.' : `${fail} FAILED.`)
if (fail) process.exit(1)
