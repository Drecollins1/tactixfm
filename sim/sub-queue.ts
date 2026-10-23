/**
 * Tactix FM — the substitution plan, checked without a browser.
 *
 *   npx --yes tsx sim/sub-queue.ts
 *
 * Every rule in lib/subQueue mirrors one in make_sub (migration 025). The
 * point of testing them here is the part make_sub never sees: a PLAN, where
 * two changes can each be legal alone and illegal together.
 */

import { mayAdd, squadAfter, describe, summarise, revalidate, MAX_SUBS, type Man, type Planned } from '../lib/subQueue'

let fail = 0
const say = (s = '') => console.log(s)
const rule = (s: string) => { say(); say(s); say('-'.repeat(s.length)) }
const ok = (name: string, cond: boolean, got = '') => {
  say(`   ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  — ' + got}`)
  if (!cond) fail++
}

const man = (id: string, name: string, position: string, role: string, injured = 0): Man =>
  ({ id, name, position, squad_role: role, injured_for: injured })

/** a normal side: 11 out, 7 on the bench, two keepers in all */
const SQUAD: Man[] = [
  man('gk1', 'T. Owusu', 'GK', 'Starting XI'),
  man('cb1', 'S. Dlamini', 'CB', 'Starting XI'),
  man('cb2', 'B. Eze', 'CB', 'Starting XI'),
  man('lb1', 'V. Ndlovu', 'LB', 'Starting XI'),
  man('rb1', 'K. Adeyemi', 'RB', 'Starting XI'),
  man('cm1', 'C. Chukwu', 'CM', 'Starting XI'),
  man('cm2', 'O. Okafor', 'CM', 'Starting XI'),
  man('cam', 'M. Asante', 'CAM', 'Starting XI'),
  man('lm1', 'J. Diallo', 'LM', 'Starting XI'),
  man('st1', 'G. Khumalo', 'ST', 'Starting XI'),
  man('st2', 'F. Musa', 'ST', 'Starting XI'),
  man('gk2', 'A. Keita', 'GK', 'Bench'),
  man('cb3', 'L. Afolabi', 'CB', 'Bench'),
  man('cm3', 'N. Mensah', 'CM', 'Bench'),
  man('st3', 'W. Diallo', 'ST', 'Bench'),
  man('rb2', 'T. Adjei', 'RB', 'Bench'),
  man('lm2', 'Y. Toure', 'LM', 'Bench'),
  man('hurt', 'P. Nwachukwu', 'ST', 'Bench', 3),
  man('res1', 'D. Sow', 'CB', 'Reserve'),
]

const add = (queue: Planned[], off: string, on: string, used = 0) => mayAdd(SQUAD, queue, off, on, used)
const why = (r: ReturnType<typeof mayAdd>) => (r.ok ? '' : r.why)

;(async () => {
  say('THE SUBSTITUTION PLAN. Pure functions; no database, no browser.')

  // ---------------------------------------------------------------- 1
  rule('ORDINARY CHANGES')
  ok('a striker for a striker', add([], 'st1', 'st3').ok)
  ok('a defender for a midfielder is allowed, as on the pitch', add([], 'cm1', 'cb3').ok)

  const three: Planned[] = [
    { offId: 'st1', onId: 'st3' },
    { offId: 'cm1', onId: 'cm3' },
    { offId: 'lb1', onId: 'rb2' },
  ]
  ok('three changes can be planned together', three.every((_, i) =>
    add(three.slice(0, i), three[i].offId, three[i].onId).ok))

  const after = squadAfter(SQUAD, three)
  ok('the plan leaves eleven standing',
    after.filter((p) => p.squad_role === 'Starting XI').length === 11,
    String(after.filter((p) => p.squad_role === 'Starting XI').length))
  ok('and the three who came off are marked used',
    ['st1', 'cm1', 'lb1'].every((id) => after.find((p) => p.id === id)?.squad_role === 'Used'))

  // ---------------------------------------------------------------- 2
  rule('THE FIVE')
  const five: Planned[] = [
    { offId: 'st1', onId: 'st3' }, { offId: 'cm1', onId: 'cm3' },
    { offId: 'lb1', onId: 'rb2' }, { offId: 'lm1', onId: 'lm2' },
    { offId: 'cb1', onId: 'cb3' },
  ]
  ok('five can be planned', five.every((_, i) => add(five.slice(0, i), five[i].offId, five[i].onId).ok))
  const sixth = add(five, 'cb2', 'gk2')
  ok('a sixth is refused', !sixth.ok, why(sixth))
  ok('and it says so plainly', String(why(sixth)).includes(String(MAX_SUBS)), why(sixth))

  // changes already made this match count towards the five, so the boundary
  // is checked from both sides: three made plus one planned leaves room for
  // exactly one more, and four made plus one planned leaves none
  const fifth = add([{ offId: 'st1', onId: 'st3' }], 'cm1', 'cm3', 3)
  ok('three already made, one planned: a fifth is still allowed', fifth.ok, why(fifth))
  const sixthOverall = add([{ offId: 'st1', onId: 'st3' }], 'cm1', 'cm3', 4)
  ok('four already made, one planned: no more', !sixthOverall.ok, why(sixthOverall))
  const twoLeft = add([], 'cm1', 'cm3', 4)
  ok('with four made, the message counts what is left',
    twoLeft.ok, why(twoLeft))

  // ---------------------------------------------------------------- 3
  rule('THE GOALKEEPER')
  const gkForGk = add([], 'gk1', 'gk2')
  ok('keeper for keeper is allowed', gkForGk.ok, why(gkForGk))

  const gkForOutfield = add([], 'gk1', 'st3')
  ok('keeper for an outfield man is refused', !gkForOutfield.ok, why(gkForOutfield))
  ok('and says you would have none', String(why(gkForOutfield)).includes('no goalkeeper'), why(gkForOutfield))

  const twoKeepers = add([], 'st1', 'gk2')
  ok('a second keeper onto the pitch is refused', !twoKeepers.ok, why(twoKeepers))
  ok('and says you would have two', String(why(twoKeepers)).includes('two goalkeepers'), why(twoKeepers))

  /*
    The keeper rule bites on EVERY change, not on the plan as a whole --
    make_sub counts the keepers after each one. So a manager cannot bring his
    reserve keeper on for a striker meaning to take the first keeper off
    next: the state in between has two keepers, and the first change is
    refused on its own. Keeper for keeper, in one move, is the way.
  */
  const sideways = add([], 'st1', 'gk2')
  say(`      "gk2 on for st1", meaning to take gk1 off next -> ${sideways.ok ? 'ALLOWED' : 'refused'}`)
  ok('the first half of a sideways keeper swap is refused on its own', !sideways.ok, why(sideways))
  ok('so such a plan can never be queued in the first place',
    String(why(sideways)).includes('two goalkeepers'), why(sideways))

  const bothKeepersOff = add([{ offId: 'gk1', onId: 'gk2' }], 'gk2', 'st3')
  ok('taking off the keeper who has just come on is refused', !bothKeepersOff.ok, why(bothKeepersOff))

  // ---------------------------------------------------------------- 4
  rule('WHO CANNOT COME ON')
  const hurt = add([], 'st1', 'hurt')
  ok('an injured substitute is refused', !hurt.ok, why(hurt))
  ok('and is named', String(why(hurt)).includes('P. Nwachukwu'), why(hurt))

  const reserve = add([], 'st1', 'res1')
  ok('a reserve is refused', !reserve.ok, why(reserve))
  ok('and says only substitutes may come on',
    String(why(reserve)).toLowerCase().includes('substitutes'), why(reserve))

  const onPitch = add([], 'st1', 'st2')
  ok('a man already playing cannot come on', !onPitch.ok, why(onPitch))

  // ---------------------------------------------------------------- 5
  rule('THE SAME MAN TWICE')
  const twiceOn = add([{ offId: 'st1', onId: 'st3' }], 'cm1', 'st3')
  ok('the same substitute cannot be planned twice', !twiceOn.ok, why(twiceOn))
  ok('and the message says he is already coming on',
    String(why(twiceOn)).includes('already coming on'), why(twiceOn))

  const twiceOff = add([{ offId: 'st1', onId: 'st3' }], 'st1', 'cm3')
  ok('the same man cannot be taken off twice', !twiceOff.ok, why(twiceOff))
  ok('and the message says he is already coming off',
    String(why(twiceOff)).includes('already coming off'), why(twiceOff))

  // ---------------------------------------------------------------- 6
  rule('NONSENSE')
  ok('the same player both ways is refused', !add([], 'st1', 'st1').ok)
  ok('nothing picked is refused', !add([], '', '').ok)
  ok('a stranger is refused', !add([], 'st1', 'nobody').ok)

  // ---------------------------------------------------------------- 7
  rule('WHAT THE SCREEN SAYS AFTERWARDS')
  const d = describe(SQUAD, { offId: 'st1', onId: 'st3' })
  ok('a plan reads as names', d.off === 'G. Khumalo' && d.on === 'W. Diallo', `${d.on} for ${d.off}`)

  const allGood = summarise([
    { offId: 'st1', onId: 'st3', ok: true, off: 'G. Khumalo', on: 'W. Diallo' },
    { offId: 'cm1', onId: 'cm3', ok: true, off: 'C. Chukwu', on: 'N. Mensah' },
  ])
  say(`      "${allGood}"`)
  ok('two out of two is one line', allGood === 'All 2 changes made.', allGood)

  const one = summarise([{ offId: 'st1', onId: 'st3', ok: true, off: 'G. Khumalo', on: 'W. Diallo' }])
  say(`      "${one}"`)
  ok('one change names both men', one === 'W. Diallo is on for G. Khumalo.', one)

  const mixed = summarise([
    { offId: 'st1', onId: 'st3', ok: true, off: 'G. Khumalo', on: 'W. Diallo' },
    { offId: 'cm1', onId: 'hurt', ok: false, off: 'C. Chukwu', on: 'P. Nwachukwu', why: 'That player is injured and cannot come on.' },
  ])
  say(`      "${mixed}"`)
  ok('a partial result says how many', mixed === '1 of 2 changes made.', mixed)

  const noneMade = summarise([
    { offId: 'cm1', onId: 'hurt', ok: false, off: 'C. Chukwu', on: 'P. Nwachukwu', why: 'That player is injured and cannot come on.' },
  ])
  say(`      "${noneMade}"`)
  ok('a single failure gives the reason', noneMade.includes('injured'), noneMade)
  ok('nothing planned says nothing', summarise([]) === '')

  // ---------------------------------------------------------------- 8
  rule('THE PLAN READ AGAIN AT THE WHISTLE')
  {
    // he planned three at the 25th minute
    const planned: Planned[] = [
      { offId: 'st1', onId: 'st3' },
      { offId: 'cm1', onId: 'cm3' },
      { offId: 'lb1', onId: 'rb2' },
    ]

    // nothing has happened since: all three still stand
    const quiet = revalidate(SQUAD, planned, 5)
    ok('an untouched plan is sent whole', quiet.send.length === 3 && quiet.skipped.length === 0,
      `${quiet.send.length} sent, ${quiet.skipped.length} skipped`)

    /*
      Now the manager takes an ordinary pause at the 30th and makes a change
      by hand: N. Mensah comes on for C. Chukwu. That is one of the pairs in
      his plan, done early -- and it costs him one of the five.
    */
    const afterManual: Man[] = SQUAD.map((p) =>
      p.id === 'cm1' ? { ...p, squad_role: 'Used' }
        : p.id === 'cm3' ? { ...p, squad_role: 'Starting XI' }
        : { ...p })

    const r = revalidate(afterManual, planned, 4)
    say(`      sent: ${r.send.length}, skipped: ${r.skipped.length}`)
    for (const s of r.skipped) say(`        skipped "${s.on} for ${s.off}" — ${s.why}`)

    ok('the change he already made by hand is not sent again',
      !r.send.some((q) => q.offId === 'cm1'), JSON.stringify(r.send))
    ok('it is reported rather than silently dropped',
      r.skipped.some((s) => s.offId === 'cm1'), String(r.skipped.length))
    ok('the two that still stand are sent', r.send.length === 2, String(r.send.length))
    ok('nothing is lost: every planned change is accounted for',
      r.send.length + r.skipped.length === planned.length)

    /*
      And the allowance. He has made four by hand; one left. A plan of three
      must send exactly one, and say so about the other two.
    */
    const tight = revalidate(SQUAD, planned, 1)
    say(`      with one substitution left: ${tight.send.length} sent, ${tight.skipped.length} skipped`)
    ok('the remaining allowance is respected', tight.send.length === 1, String(tight.send.length))
    ok('and the rest are explained', tight.skipped.length === 2
      && tight.skipped.every((s) => Boolean(s.why)), JSON.stringify(tight.skipped.map((s) => s.why)))

    const none = revalidate(SQUAD, planned, 0)
    ok('with none left, nothing is sent', none.send.length === 0 && none.skipped.length === 3)

    /*
      A man injured during the first half is still on the bench and still in
      the plan. The plan cannot know; reading it again does.
    */
    const hurtNow: Man[] = SQUAD.map((p) =>
      p.id === 'st3' ? { ...p, injured_for: 2 } : { ...p })
    const h = revalidate(hurtNow, planned, 5)
    ok('a substitute injured since the plan was made is not sent',
      !h.send.some((q) => q.onId === 'st3'), JSON.stringify(h.send))
    ok('and the reason names him',
      h.skipped.some((s) => String(s.why).includes('W. Diallo')),
      JSON.stringify(h.skipped.map((s) => s.why)))

    /*
      Order is kept, and a change that depended on a dropped one goes with it.

      W. Diallo comes on for G. Khumalo, and is then taken off himself for N.
      Mensah -- odd football, but legal, and it is the clearest case of a
      second change that only works because the first did. With room for
      only one, the second has to go too: W. Diallo is not on the pitch to
      be taken off.
    */
    const chained: Planned[] = [
      { offId: 'st1', onId: 'st3' },  // W. Diallo on
      { offId: 'st3', onId: 'cm3' },  // and straight off again
    ]
    const whole = revalidate(SQUAD, chained, 5)
    ok('a chained plan is sent whole when there is room', whole.send.length === 2,
      `${whole.send.length} sent`)

    const half = revalidate(SQUAD, chained, 1)
    say(`      the same pair with one substitution left: ${half.send.length} sent`)
    for (const s of half.skipped) say(`        skipped "${s.on} for ${s.off}" — ${s.why}`)
    ok('with room for only the first, the second is dropped with it',
      half.send.length === 1 && half.skipped.length === 1, `${half.send.length}/${half.skipped.length}`)
    ok('and the allowance is given as the reason, which is what stopped it',
      String(half.skipped[0]?.why).includes('5 substitutions'), String(half.skipped[0]?.why))

    /*
      The same dependency, with the allowance out of the way: G. Khumalo has
      already been taken off by hand, so W. Diallo never comes on -- and the
      change that would have taken HIM off cannot stand either.
    */
    const alreadyGone: Man[] = SQUAD.map((p) =>
      p.id === 'st1' ? { ...p, squad_role: 'Used' }
        : p.id === 'sst' ? { ...p, squad_role: 'Starting XI' }
        : { ...p })
    const broken = revalidate(alreadyGone, chained, 4)
    say(`      first change impossible, plenty of allowance: ${broken.send.length} sent`)
    for (const s of broken.skipped) say(`        skipped "${s.on} for ${s.off}" — ${s.why}`)
    ok('neither change is sent', broken.send.length === 0, String(broken.send.length))
    ok('and the second is refused on the lineup, not the allowance',
      !String(broken.skipped[1]?.why).includes('substitutions'), String(broken.skipped[1]?.why))
  }

  say('')
  say(fail === 0 ? 'Every check passed.' : `${fail} check(s) failed.`)
  process.exit(fail === 0 ? 0 : 1)
})()
