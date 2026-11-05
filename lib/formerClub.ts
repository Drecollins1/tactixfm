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
  /**
   * The season the transfer row was written in, where the row has one.
   * null when it does not -- and null means the story says nothing about
   * when, rather than guessing from the calendar.
   */
  leftSeason?: number | null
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
 * WHEN HE LEFT, IN SEASONS -- OR NOT AT ALL.
 *
 * This used to count calendar days: "four days ago", "a week ago", "three
 * weeks ago". Ola, chat 97: a Tactix FM season is seven real days, so three
 * real weeks is three whole seasons, and "the club he left 3 weeks ago"
 * describes a career the player does not recognise. The unit the game is
 * played in is the season, so that is the unit the story is told in.
 *
 * The season comes off the transfer row itself (transfers.season_id, which
 * has been there all along). Where the row carries one, the line can say
 * which season. Where it does not -- an older row, or one written before the
 * column was populated -- this returns NULL and the caller says "his former
 * club" instead. Nothing is inferred from the calendar, because a date
 * cannot be turned into a season without the season table agreeing, and a
 * sentence the record cannot stand behind is worse than a shorter one.
 */
export function whenLeft(leftSeason: number | null | undefined, nowSeason: number | null): string | null {
  if (leftSeason == null || nowSeason == null) return null
  // a season number is a positive whole number or it is not a season
  if (!Number.isInteger(leftSeason) || !Number.isInteger(nowSeason)) return null
  if (leftSeason < 1 || nowSeason < 1) return null

  const back = nowSeason - leftSeason
  /**
   * A ROW THAT DISAGREES WITH THE CLOCK SAYS NOTHING.
   *
   * back < 0 means the transfer is stamped with a season LATER than the one
   * being played. That is not a thing that can have happened, so the record
   * is wrong or the season table is mid-rollover -- and the first version of
   * this folded it in with back === 0 and said "earlier this season", which
   * is a timeframe invented out of data the game does not believe. Ola's
   * rule: uncertain history gets "his former club", not a guess.
   */
  if (back < 0) return null
  if (back === 0) return 'earlier this season'
  // exactly one season before the one being played, and nothing else
  if (back === 1) return 'last season'
  return `in season ${leftSeason}`
}

const fmt = (n: number) => Math.abs(n).toLocaleString('en-GB')

/**
 * The line before kickoff. At most two men, the better rated first, because
 * a fixture with six of them is a list rather than a story.
 */
export function beforeTheMatch(reunions: Reunion[], nowSeason: number | null): string | null {
  if (reunions.length === 0) return null
  const [one, two] = reunions

  const say = (r: Reunion) => {
    const when = whenLeft(r.leftSeason, nowSeason)
    if (r.fee > 0) {
      return when
        ? `${r.playerName} could face ${r.formerClub}, who sold him for ${fmt(r.fee)} ${when}`
        : `${r.playerName} could face ${r.formerClub}, who sold him for ${fmt(r.fee)}`
    }
    return when
      ? `${r.playerName} could face ${r.formerClub}, the club he left ${when}`
      : `${r.playerName} could face ${r.formerClub}, his former club`
  }

  if (!two) return `${say(one)}.`
  // both halves of the same deal, which is the best version of this story
  if (one.formerClub === two.club && two.formerClub === one.club) {
    const when = whenLeft(one.leftSeason, nowSeason)
    return `${one.playerName} could face ${one.formerClub} and ${two.playerName} could` +
      ` go back the other way${when ? `, ${when},` : ','} in the same deal.`
  }
  return `${say(one)}, and so could ${two.playerName} against ${two.formerClub}.`
}

/**
 * The lines after full time, one per man, and silence where the record does
 * not support one.
 */
export function afterTheMatch(reunions: Reunion[], played: Played, nowSeason: number | null): string[] {
  const out: string[] = []

  for (const r of reunions) {
    const started = played.startedIds.includes(r.playerId)
    const cameOn = !started && played.cameOnNames.includes(r.playerName)
    if (!started && !cameOn) continue // on the bench, or not in the squad: no story

    const twiceNamed =
      played.namesOnThePitch.filter((n) => n === r.playerName).length > 1
    const scored = !twiceNamed && played.scorerNames.includes(r.playerName)

    const when = whenLeft(r.leftSeason, nowSeason)
    // "the club he left last season", or "his old side" where the record
    // cannot say which season it was
    const tail = when ? `${r.formerClub}, the club he left ${when}` : `${r.formerClub}, his old side`
    if (scored) {
      out.push(`${r.playerName} scored against ${tail}.`)
    } else if (started) {
      out.push(`${r.playerName} started against ${tail}.`)
    } else {
      out.push(`${r.playerName} came off the bench against ${tail}.`)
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
    /** the season the row was written in, where it has one */
    season?: number | null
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
      leftSeason: leaving.season ?? null,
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
