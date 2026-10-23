/**
 * Tactix FM — a man against the club that sold him.
 *
 * Ola, chat 65: "A player transfers from Opefc to Da Newbreed FC. Later, Da
 * Newbreed FC face Opefc. The game recognises that the player is facing his
 * former club... I want transfers to create football stories, not just move
 * players between squads."
 *
 * The facts are already there. `transfers` has held every move since 14
 * September, `matches.lineup_before` has held the eleven recorded at kickoff
 * for every match since migration 009, and the commentary names its scorers.
 * Nothing here writes anything down: the stories are worked out from those
 * three, the way the rest of leagueNews already works, because a second copy
 * of the facts drifts from the facts.
 *
 * WHAT IT WILL NOT SAY, which matters more than what it will.
 *
 *   BEFORE a match, nobody has played. A manager picks his eleven up to
 *   kickoff and may leave the man out, so the line says he COULD face them.
 *   Saying he will is a sentence the game cannot stand behind.
 *
 *   AFTER a match, only what the record shows. Started comes from the eleven
 *   written down at kickoff, by id. Came on comes from a substitution event.
 *   A man named among the substitutes who never came on gets no story at
 *   all: being on the bench is not facing your old club.
 *
 *   A goal needs a name that belongs to ONE man. Commentary records scorers
 *   by name, not id, and the generator repeats surnames heavily -- three
 *   C. Asantes and four K. Adeyemis are in the game today. Where two men of
 *   a name were on the pitch, the goal is not attributed to either.
 *
 * And one story per fixture per player: the id carries the match and the
 * man, so the feed's own de-duplication does the rest.
 */

export interface Reunion {
  playerId: string
  playerName: string
  /** the club he is at now, and playing for in this match */
  club: string
  /** the club he used to be at, which is the opponent */
  formerClub: string
  /** when he left them */
  leftOn: string
  /** what that club received, where the record can prove it */
  fee: number
}

export interface Played {
  /** men recorded in the eleven at kickoff, by id */
  startedIds: string[]
  /** men named in a substitution event, by name */
  cameOnNames: string[]
  /** scorers, by name, as the commentary has them */
  scorerNames: string[]
  /** every name in the eleven that played, for spotting a repeated one */
  namesOnThePitch: string[]
}

/**
 * "four days ago", "a week ago", "earlier in the season".
 *
 * Counted in CALENDAR days, not elapsed hours. A deal struck late on the
 * 18th and a match on the 22nd is four days, which is how anyone would say
 * it; counting hours makes it three and makes a match the morning after a
 * transfer read as "earlier today".
 */
export function since(leftOn: string, now: Date): string {
  const midnight = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const days = Math.round((midnight(now) - midnight(new Date(leftOn))) / 86400000)
  if (days <= 0) return 'earlier today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${['', 'one', 'two', 'three', 'four', 'five', 'six'][days]} days ago`
  if (days < 14) return 'a week ago'
  if (days < 31) return `${Math.round(days / 7)} weeks ago`
  return 'earlier in the season'
}

const fmt = (n: number) => Math.abs(n).toLocaleString('en-GB')

/**
 * The line before kickoff. At most two men, the better rated first, because
 * a fixture with six of them is a list rather than a story.
 */
export function beforeTheMatch(reunions: Reunion[], now: Date): string | null {
  if (reunions.length === 0) return null
  const [one, two] = reunions

  const say = (r: Reunion) => {
    const when = since(r.leftOn, now)
    return r.fee > 0
      ? `${r.playerName} could face ${r.formerClub}, who sold him for ${fmt(r.fee)} ${when}`
      : `${r.playerName} could face ${r.formerClub}, the club he left ${when}`
  }

  if (!two) return `${say(one)}.`
  // both halves of the same deal, which is the best version of this story
  if (one.formerClub === two.club && two.formerClub === one.club) {
    return `${one.playerName} could face ${one.formerClub} and ${two.playerName} could` +
      ` go back the other way, ${since(one.leftOn, now)}, in the same deal.`
  }
  return `${say(one)}, and so could ${two.playerName} against ${two.formerClub}.`
}

/**
 * The lines after full time, one per man, and silence where the record does
 * not support one.
 */
export function afterTheMatch(reunions: Reunion[], played: Played, now: Date): string[] {
  const out: string[] = []

  for (const r of reunions) {
    const started = played.startedIds.includes(r.playerId)
    const cameOn = !started && played.cameOnNames.includes(r.playerName)
    if (!started && !cameOn) continue // on the bench, or not in the squad: no story

    const twiceNamed =
      played.namesOnThePitch.filter((n) => n === r.playerName).length > 1
    const scored = !twiceNamed && played.scorerNames.includes(r.playerName)

    const when = since(r.leftOn, now)
    if (scored) {
      out.push(`${r.playerName} scored against ${r.formerClub}, the club he left ${when}.`)
    } else if (started) {
      out.push(`${r.playerName} started against ${r.formerClub}, the club he left ${when}.`)
    } else {
      out.push(`${r.playerName} came off the bench against ${r.formerClub}, the club he left ${when}.`)
    }
  }

  return out
}

/**
 * Which men in this fixture used to play for the other side.
 *
 * `moves` is every transfer row for the men on show. A man counts when he
 * LEFT the opponent -- he is at one club now and the row says he came from
 * the other.
 *
 * MATCHED ON THE CLUB ID, NOT THE NAME. This used to compare names, which
 * looked fine and was quietly wrong: a club id can be renamed, and seven in
 * this league have been. Today's Kano Rovers played as Jos City in October,
 * so a man who left it has a row saying "Jos City" while the side he is
 * about to face is called Kano Rovers -- no match, no story. Worse, a
 * DIFFERENT club answers to a freed name later, so a name comparison can
 * invent a reunion that never happened.
 *
 * Since 071 the row stores the name it was written with, which makes name
 * comparison worse still, so the id is the key. The name is only a fallback
 * for a row whose club has been dissolved -- and a dissolved club cannot be
 * one of the two sides in a fixture, so that fallback never fires here. It
 * is kept so the function stays correct if it is ever used elsewhere.
 */
/**
 * Is this end of the move the given side? The id decides whenever the row
 * still has one; the name is read only when it does not.
 */
const isSide = (
  id: string | null | undefined,
  name: string | null,
  side: { id: string; name: string },
) => (id != null ? id === side.id : name !== null && name === side.name)

export function reunionsIn(
  players: { id: string; name: string; clubId: string; rating: number }[],
  moves: {
    playerId: string
    fromClub: string | null
    toClub: string | null
    fromClubId?: string | null
    toClubId?: string | null
    fee: number
    at: string
  }[],
  sides: { id: string; name: string }[],
): Reunion[] {
  if (sides.length !== 2) return []
  const nameOf = new Map(sides.map((s) => [s.id, s.name]))
  const out: Reunion[] = []

  for (const p of players) {
    const here = nameOf.get(p.clubId)
    if (!here) continue
    const other = sides.find((s) => s.id !== p.clubId)
    if (!other) continue

    // the most recent time he left the club he is about to play
    const hereSide = sides.find((s) => s.id === p.clubId)!
    const leaving = moves
      .filter((m) => m.playerId === p.id
        && isSide(m.fromClubId, m.fromClub, other)
        && isSide(m.toClubId, m.toClub, hereSide))
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())[0]
    if (!leaving) continue

    out.push({
      playerId: p.id,
      playerName: p.name,
      club: here,
      formerClub: other.name,
      leftOn: leaving.at,
      fee: Number(leaving.fee ?? 0),
    })
  }

  // the better player leads the story
  return out.sort((a, b) => {
    const ra = players.find((p) => p.id === a.playerId)?.rating ?? 0
    const rb = players.find((p) => p.id === b.playerId)?.rating ?? 0
    return rb - ra
  }).slice(0, 2)
}
