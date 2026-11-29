/**
 * Tactix FM — commentary written from what happened
 *
 * The old getCommentary() picked a line at random from a bank keyed on the
 * event type and nothing else. It could say "superb tackle" about a minute
 * in which nobody tackled anybody, because it had no idea what the minute
 * contained -- there was nothing to have an idea ABOUT until narrative.ts.
 *
 * This writes the line from the sequence instead: the man who won it back,
 * the ball that opened them up, who finished and what the keeper did.
 *
 * ONE SENTENCE, NOT THREE (chat 44). The first version emitted a clause
 * per action and read like a list:
 *
 *   "M. Chukwu restarts it. M. Chukwu threads it to S. Diallo. S. Diallo
 *    strikes it over the bar."
 *
 * Ola was right that it does not sound like football. A commentator does
 * not repeat the subject he just named -- he says "and", or "who". The
 * clauses are joined here, the subject is dropped when it has not changed,
 * and a restart that carries no information is simply left out.
 *
 * NO MINUTE IN THE TEXT. The old lines ended with the raw engine minute,
 * while the chip beside them ran through clockOf(), which takes the first
 * half's stoppage back off. A goal in raw minute 73 of a match with one
 * added minute therefore read "72'" in the chip and "73'" in the sentence
 * -- the mismatch Ola caught in his recording. The clock belongs to the
 * chip, which is the only place that knows how much stoppage there has
 * been, so the sentence no longer offers a second opinion.
 */

import type { MatchEvent } from './types'
import type { Sequence } from './narrative'
import { matchName } from '../playerName'

function last<T>(xs: T[], test: (x: T) => boolean): T | undefined {
  for (let i = xs.length - 1; i >= 0; i--) if (test(xs[i])) return xs[i]
  return undefined
}

/** a clause, and who is doing it, so repeated subjects can be joined */
interface Clause {
  who: string | null
  says: string
}

function opening(seq: Sequence, pick: (n: number) => number): Clause | null {
  // a press belongs to the side LOSING the ball; skip to what this side did
  const a = seq.actions.find((x) => x.kind !== 'press')
  if (!a) return null

  if (a.kind === 'recover') {
    const off = a.target ? ` off ${a.target}` : ''
    return {
      who: a.actor,
      says: [`wins it${off}`, `nicks it${off}`, `steps in and takes it${off}`][pick(3)],
    }
  }
  if (a.kind === 'carry') {
    return { who: a.actor, says: ['carries it forward', 'drives forward with it'][pick(2)] }
  }
  /**
   * A RESTART IS NOT NEWS on its own. "He restarts it" told a manager
   * nothing and was the first half of almost every line in the match. It
   * is only worth a mention when nothing else happened in the minute.
   */
  return null
}

function keyBall(seq: Sequence, pick: (n: number) => number): Clause | null {
  const ball = last(seq.actions, (a) => a.kind === 'through' || a.kind === 'cross')
  if (!ball || !ball.target) return null
  if (ball.kind === 'cross') {
    return {
      who: ball.actor,
      says: [`swings it in for ${ball.target}`, `crosses towards ${ball.target}`][pick(2)],
    }
  }
  return {
    who: ball.actor,
    says: [
      `slides it through to ${ball.target}`,
      `threads it to ${ball.target}`,
      `picks out ${ball.target}`,
    ][pick(3)],
  }
}

function finish(seq: Sequence, event: MatchEvent, pick: (n: number) => number): Clause | null {
  const shot = last(seq.actions, (a) => a.kind === 'shot' || a.kind === 'header')
  const save = seq.actions.find((a) => a.kind === 'save')
  const block = seq.actions.find((a) => a.kind === 'block')
  const header = shot?.kind === 'header'
  const who = shot?.actor ?? event.player ?? null

  switch (event.type) {
    case 'goal':
    case 'penalty_goal': {
      const verb = header ? 'heads it home!' : ['buries it!', 'finishes it!', 'puts it away!'][pick(3)]
      const set = event.assist ? ` Set up by ${event.assist}.` : ''
      return { who, says: `${verb}${set}` }
    }
    case 'own_goal':
      return { who: event.player, says: 'turns it into his own net!' }
    case 'shot_saved': {
      const gk = save?.actor ?? 'the keeper'
      return {
        who,
        says: [
          `${header ? 'heads it' : 'shoots'} and ${gk} saves`,
          `is denied by ${gk}`,
          `forces ${gk} into a save`,
        ][pick(3)],
      }
    }
    case 'shot_blocked':
      return { who, says: `shoots and ${block?.actor ?? 'a defender'} throws himself in the way` }
    case 'shot_missed':
      return {
        who,
        says: header
          ? ['heads it wide', 'glances it past the post'][pick(2)]
          : ['drags it wide', 'puts it over the bar', 'curls it past the post'][pick(3)],
      }
    case 'penalty_missed':
      return { who: event.player, says: 'misses from the spot!' }
    case 'offside':
      return { who: event.player, says: 'is caught offside' }
    case 'corner':
      return { who: event.player, says: 'goes over to take the corner' }
    case 'foul':
      return { who: event.player, says: 'gives away a free kick' }
    case 'yellow_card':
      return { who: event.player, says: 'goes into the book' }
    case 'red_card':
      return { who: event.player, says: 'is sent off!' }
    case 'tackle':
      return { who: event.player, says: 'wins it back' }
    default:
      return null
  }
}

/**
 * Join the clauses as a commentator would: name the man once, then "and"
 * while he is still the subject, and "who" when the ball has found
 * somebody new.
 */
function sentence(clauses: Clause[], team: string): string {
  const live = clauses.filter((c) => c.says)
  if (live.length === 0) return `${team} on the ball.`

  let out = ''
  let subject: string | null = null

  live.forEach((c, i) => {
    const same = c.who !== null && c.who === subject
    if (i === 0) {
      out = c.who ? `${c.who} ${c.says}` : c.says
    } else if (same) {
      out += ` and ${c.says}`
    } else if (c.who && out.endsWith(c.who)) {
      // the last clause ended by naming this man: "...to S. Diallo, who shoots"
      out += `, who ${c.says}`
    } else {
      out += `. ${c.who ? `${c.who} ${c.says}` : c.says}`
    }
    if (c.who) subject = c.who
  })

  return out.endsWith('!') || out.endsWith('.') ? out : `${out}.`
}

export function describe(event: MatchEvent, seq: Sequence, teamName: string): string {
  /**
   * The chooser is drawn from the sequence itself, so the same minute
   * reads the same way every time it is replayed -- the live simulation
   * resumes over a minute whenever a manager pauses, and a line that
   * re-rolled would change under him mid-match.
   */
  let s = seq.actions.length * 2654435761 + event.minute * 40503 + (event.player?.length ?? 0)
  const pick = (n: number) => {
    s = Math.imul(s ^ (s >>> 13), 1274126177) >>> 0
    return s % n
  }

  /**
   * NAMES ARE SHORTENED HERE AND NOWHERE EARLIER.
   *
   * The sequence and the event both carry a man's FULL name, because that is
   * what narrative.ts matches on (`named(men, event.player)`) and what the
   * goal-crediting migrations fall back to. A sentence wants the surname:
   * "Okafor strikes it over the bar", not all three words of him.
   *
   * It happens AFTER the seed is taken, deliberately. The seed includes
   * `event.player?.length`, so shortening the name before it would choose a
   * different line -- and because a paused match is replayed from its stored
   * events, that line would change under the manager mid-match. Seed from
   * what is stored; shorten only what is read out.
   */
  const spoken: Sequence = {
    ...seq,
    actions: seq.actions.map((a) => ({
      ...a,
      actor: matchName(a.actor),
      target: a.target ? matchName(a.target) : a.target,
    })),
  }
  const said: MatchEvent = {
    ...event,
    player: event.player ? matchName(event.player) : event.player,
    assist: event.assist ? matchName(event.assist) : event.assist,
  }

  const open = opening(spoken, pick)
  const ball = keyBall(spoken, pick)
  const end = finish(spoken, said, pick)

  if (event.type === 'attack') {
    const bits = [open, ball].filter(Boolean) as Clause[]
    if (bits.length === 0) return `${teamName} work it forward.`
    return sentence(bits, teamName)
  }

  const bits = [open, ball, end].filter(Boolean) as Clause[]
  return sentence(bits, teamName)
}
