/**
 * Tactix FM — commentary written from what happened
 *
 * The old getCommentary() picked a line at random from a bank keyed on the
 * event type and nothing else. It could say "superb tackle" about a minute
 * in which nobody tackled anybody, because it had no idea what the minute
 * contained -- there was nothing to have an idea ABOUT until narrative.ts.
 *
 * This writes the line from the sequence instead: the man who won it back,
 * the ball that opened them up, who finished and what the keeper did. If
 * the pitch shows Owusu taking it off Diallo and squaring it for Afolabi,
 * that is what the line says, because both are reading the same account.
 *
 * NO MINUTE IN THE TEXT. The old lines ended with the raw engine minute,
 * while the chip beside them ran through clockOf(), which takes the first
 * half's stoppage back off. A goal in raw minute 73 of a match with one
 * added minute therefore read "72'" in the chip and "73'" in the sentence --
 * the mismatch Ola caught in his recording. The clock belongs to the chip,
 * which is the only place that knows how much stoppage there has been, so
 * the sentence no longer offers a second opinion.
 */

import type { MatchEvent } from './types'
import type { Action, Sequence } from './narrative'

function last<T>(xs: T[], test: (x: T) => boolean): T | undefined {
  for (let i = xs.length - 1; i >= 0; i--) if (test(xs[i])) return xs[i]
  return undefined
}

function first<T>(xs: T[], test: (x: T) => boolean): T | undefined {
  return xs.find(test)
}

/** "won it back from Diallo", "from the restart", "" */
function opening(seq: Sequence, pick: (n: number) => number): string {
  /**
   * The first action is often the OTHER side closing down -- a press belongs
   * to whoever is losing the ball. Describing it produced lines like
   * "Nor-ST9 carries it forward for Rivertown", naming a Northside man and
   * crediting Rivertown in the same breath. Skip to the first thing the side
   * the sentence is about actually does.
   */
  const a = seq.actions.find((x) => x.kind !== 'press')
  if (!a) return ''
  if (a.kind === 'recover') {
    const off = a.target ? ` off ${a.target}` : ''
    return [
      `${a.actor} wins it${off}`,
      `${a.actor} nicks it${off}`,
      `${a.actor} steps in${off ? ` and takes it${off}` : ''}`,
    ][pick(3)]
  }
  if (a.kind === 'restart') return `${a.actor} restarts it`
  return `${a.actor} carries it forward`
}

/** the ball that mattered: the cross or the through-ball, if there was one */
function key(seq: Sequence, pick: (n: number) => number): string {
  const ball = last(seq.actions, (a) => a.kind === 'through' || a.kind === 'cross')
  if (!ball || !ball.target) return ''
  if (ball.kind === 'cross') {
    return [
      `${ball.actor} swings it in for ${ball.target}`,
      `${ball.actor} crosses towards ${ball.target}`,
    ][pick(2)]
  }
  return [
    `${ball.actor} slides it through to ${ball.target}`,
    `${ball.actor} threads it to ${ball.target}`,
  ][pick(2)]
}

/** how many passes the move took, when it is worth saying */
function patience(seq: Sequence): string {
  const passes = seq.actions.filter(
    (a) => a.kind === 'pass' || a.kind === 'through' || a.kind === 'cross',
  ).length
  if (passes >= 4) return 'Patient build-up. '
  return ''
}

function finish(seq: Sequence, event: MatchEvent, pick: (n: number) => number): string {
  const shot = last(seq.actions, (a) => a.kind === 'shot' || a.kind === 'header')
  const save = first(seq.actions, (a) => a.kind === 'save')
  const block = first(seq.actions, (a) => a.kind === 'block')
  const how = shot?.kind === 'header' ? 'heads it' : 'strikes it'

  switch (event.type) {
    case 'goal':
    case 'penalty_goal': {
      const who = shot?.actor ?? event.player ?? 'he'
      const set = event.assist ? ` Set up by ${event.assist}.` : ''
      const verb = shot?.kind === 'header' ? 'heads it home' : 'buries it'
      return `${who} ${verb}!${set}`
    }
    case 'own_goal':
      return `${event.player} turns it into his own net!`
    case 'shot_saved': {
      const who = shot?.actor ?? event.player ?? 'he'
      const gk = save?.actor ? `${save.actor}` : 'the keeper'
      return [
        `${who} ${how} and ${gk} saves.`,
        `${gk} denies ${who}.`,
        `${who} tests ${gk}, who holds on.`,
      ][pick(3)]
    }
    case 'shot_blocked': {
      const who = shot?.actor ?? event.player ?? 'he'
      const b = block?.actor ?? 'a defender'
      return `${who} shoots and ${b} throws himself in the way.`
    }
    case 'shot_missed': {
      const who = shot?.actor ?? event.player ?? 'he'
      return [
        `${who} ${how} wide.`,
        `${who} drags it past the post.`,
        `${who} ${how} over the bar.`,
      ][pick(3)]
    }
    case 'penalty_missed':
      return `${event.player} misses from the spot!`
    case 'offside':
      return `${event.player} is caught offside.`
    case 'corner':
      return `${event.player} goes over to take the corner.`
    case 'foul':
      return `${event.player} gives away a free kick.`
    case 'yellow_card':
      return `${event.player} goes into the book.`
    case 'red_card':
      return `${event.player} is sent off!`
    case 'tackle':
      return `${event.player} wins it back.`
    case 'attack':
      return ''
    default:
      return ''
  }
}

/**
 * One line for one minute, from that minute's own sequence.
 *
 * `pick` is drawn from the sequence's own seed, so the same minute reads the
 * same way every time it is replayed -- the live simulation resumes over a
 * minute whenever a manager pauses, and a line that re-rolled would change
 * under him mid-match.
 */
export function describe(
  event: MatchEvent,
  seq: Sequence,
  teamName: string,
): string {
  // a small deterministic chooser off the sequence itself
  let s = seq.actions.length * 2654435761 + event.minute * 40503 + (event.player?.length ?? 0)
  const pick = (n: number) => {
    s = (Math.imul(s ^ (s >>> 13), 1274126177) >>> 0)
    return s % n
  }

  const bits: string[] = []
  const open = opening(seq, pick)
  const ball = key(seq, pick)
  const end = finish(seq, event, pick)

  if (event.type === 'attack') {
    // a passage with no shot in it: say what the side actually did
    const lead = patience(seq)
    if (open && ball) return `${lead}${open}, ${ball} for ${teamName}.`
    if (open) return `${lead}${open} for ${teamName}.`
    return `${teamName} work it forward.`
  }

  if (open) bits.push(open)
  if (ball) bits.push(ball)
  const run = bits.join(', ')
  if (run && end) return `${patience(seq)}${run}. ${end}`
  if (end) return `${patience(seq)}${end}`
  return `${run || teamName} on the ball.`
}
