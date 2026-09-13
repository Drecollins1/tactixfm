/**
 * Club Empire — match engine (match-engine)
 *
 * Moved into the app in chat 39 from the separate club-empire-engine repo
 * (Render), so matches play instantly next to the database. That repo is now
 * out of date: the offside fix, the tuning and formations exist only here.
 */

import type { Team, Player, MatchEvent, MatchResult, TeamStats, Tactic, Position } from "./types";
import { getCommentary, getAtmosphereSnippet } from "./commentary";

function rand(): number { return Math.random(); }
function randInt(min: number, max: number): number { return Math.floor(rand() * (max - min + 1)) + min; }
function pick<T>(arr: T[]): T { return arr[Math.floor(rand() * arr.length)]; }
function clamp(v: number, min: number, max: number): number { return Math.max(min, Math.min(max, v)); }

const GK_POSITIONS:  Position[] = ["GK"];
const DEF_POSITIONS: Position[] = ["CB","LB","RB","LWB","RWB"];
const MID_POSITIONS: Position[] = ["CDM","CM","CAM","LM","RM"];
const ATK_POSITIONS: Position[] = ["LW","RW","ST","CF"];

function avgRating(players: Player[], positions: Position[]): number {
  const filtered = players.filter((p) => positions.includes(p.position));
  if (filtered.length === 0) return players.reduce((s,p) => s + p.rating, 0) / players.length;
  return filtered.reduce((s,p) => s + p.rating, 0) / filtered.length;
}

/**
 * Tuning (chat 39), measured over thousands of simulated matches.
 *
 * Match statistics (Bronze): 2.6 goals a match, 7% nil-nil, 25% draws,
 * a home advantage (42% home wins, 32% away), 30 shots, 11 corners and
 * 71 moments of commentary. Gold and Elite land within 0.1 of a goal.
 * A Gold side beats a Bronze side about 68% of the time.
 *
 * Tactics answer each other (points share, 4-4-2 both sides, 4,000 matches
 * per pairing): attacking beats balanced 52.6 and defensive 51.9; counter
 * beats attacking 54.0; defensive beats counter 52.8; balanced beats
 * defensive 52.2. All four average 49-50%, so none is simply best.
 *
 * Against a given opponent, the best setup rather than the worst is worth
 * 9-12 points of results -- about the same as a squad 2-5 rating points
 * better. Managing well competes with having better players, which is the
 * point of the game.
 */
export const TUNE = {
  shotBase: 0.325, shotAtt: 0.24, shotMid: 0.07, shotDef: 0.26, shotMax: 0.54,
  homeAttack: 1.11,       // home side's attack multiplier
  homePossession: 4,      // extra possession points for the home side
  buildUpChance: 0.3,     // chance of a no-shot "attack" or "tackle" moment per minute
  midBattle: 0.6,         // how much midfield is judged against the opponent's
  counterVsAttacking: 1.11,   // counter punishing a side committed forward
  counterVsDefensive: 0.84,   // counter blunted by a deep block
  attackingVsCounter: 0.94,   // attacking against a side waiting to break
  attackingVsDefensive: 0.9, // attacking trying to break down a deep block
  defenceWhenAttacking: 0.92, // how exposed an attacking side is at the back
  goalDef: 0.14,          // how much the defence cuts the chance of a shot going in
  cornerAfterBlock: 0.6,
  cornerAfterMiss: 0.4,
  cornerAfterSave: 0.35,
};

/**
 * Formations (chat 39). Each shape changes attack, midfield and defence the
 * way it does in football: more forwards means more attack and a thinner
 * midfield; five at the back is hard to beat and hard to score against.
 *
 * `shape` is how many DEF / MID / FWD the Starting XI must hold (plus 1 GK),
 * so the side a manager fields matches the shape chosen. The app uses the
 * same numbers. Adding a formation later is just another entry here.
 *
 * Balanced by measurement, 3,000 matches per pairing: every formation averages
 * between 48.9% and 51.1% of the points available, and each has shapes it
 * beats and shapes that beat it (3-5-2 beats 4-4-2 52.9; 5-3-2 beats 4-4-2
 * 52.3 but loses to 3-5-2; 4-3-3 beats 4-2-3-1 52.1 but loses to 3-5-2).
 */
export interface FormationModifier {
  shape: { def: number; mid: number; fwd: number };
  attackMult: number;
  midfieldMult: number;
  defenseMult: number;
}

export const FORMATIONS: Record<string, FormationModifier> = {
  "4-4-2":   { shape: { def: 4, mid: 4, fwd: 2 }, attackMult: 1.0, midfieldMult: 1.0, defenseMult: 1.0 },
  "4-3-3":   { shape: { def: 4, mid: 3, fwd: 3 }, attackMult: 1.34, midfieldMult: 0.8, defenseMult: 0.9 },
  "3-5-2":   { shape: { def: 3, mid: 5, fwd: 2 }, attackMult: 1.06, midfieldMult: 1.12, defenseMult: 0.84 },
  "5-3-2":   { shape: { def: 5, mid: 3, fwd: 2 }, attackMult: 0.86, midfieldMult: 0.9, defenseMult: 1.36 },
  "4-2-3-1": { shape: { def: 4, mid: 5, fwd: 1 }, attackMult: 0.92, midfieldMult: 1.02, defenseMult: 1.08 },
  "4-5-1":   { shape: { def: 4, mid: 5, fwd: 1 }, attackMult: 0.8, midfieldMult: 1.06, defenseMult: 1.2 },
};

export const DEFAULT_FORMATION = "4-4-2";

export function formationOf(name: string | null | undefined): FormationModifier {
  return FORMATIONS[name ?? ""] ?? FORMATIONS[DEFAULT_FORMATION];
}

interface TacticModifier { attackMult: number; defenseMult: number; possessionBonus: number; }
const TACTIC_MODIFIERS: Record<Tactic, TacticModifier> = {
  attacking: { attackMult: 1.18, defenseMult: 0.88, possessionBonus:  4 },
  balanced:  { attackMult: 1.00, defenseMult: 1.00, possessionBonus:  0 },
  defensive: { attackMult: 0.85, defenseMult: 1.18, possessionBonus: -4 },
  counter:   { attackMult: 1.08, defenseMult: 1.05, possessionBonus: -6 },
};

interface TeamStrength { attack: number; midfield: number; defense: number; goalkeeping: number; overall: number; }
function calcStrength(team: Team): TeamStrength {
  const mod  = TACTIC_MODIFIERS[team.tactic];
  const form = formationOf(team.formation);
  const attack      = clamp(avgRating(team.players, ATK_POSITIONS) * mod.attackMult * form.attackMult, 1, 99);
  const midfield    = clamp(avgRating(team.players, MID_POSITIONS) * form.midfieldMult, 1, 99);
  const defense     = clamp(avgRating(team.players, DEF_POSITIONS) * mod.defenseMult * form.defenseMult, 1, 99);
  const goalkeeping = avgRating(team.players, GK_POSITIONS);
  const overall     = attack*0.35 + midfield*0.25 + defense*0.28 + goalkeeping*0.12;
  return { attack, midfield, defense, goalkeeping, overall };
}

function calcPossession(hStr: TeamStrength, aStr: TeamStrength, hTactic: Tactic, aTactic: Tactic): number {
  const hMid = hStr.midfield + TACTIC_MODIFIERS[hTactic].possessionBonus + TUNE.homePossession;
  const aMid = aStr.midfield + TACTIC_MODIFIERS[aTactic].possessionBonus;
  return clamp(Math.round((hMid / (hMid + aMid)) * 100), 30, 70);
}

function scorer(team: Team): Player {
  const attackers = team.players.filter((p) => ATK_POSITIONS.includes(p.position));
  const mids      = team.players.filter((p) => MID_POSITIONS.includes(p.position));
  const pool      = attackers.length > 0 ? [...attackers, ...attackers, ...mids] : team.players;
  const total     = pool.reduce((s,p) => s + p.rating, 0);
  let roll = rand() * total;
  for (const p of pool) { roll -= p.rating; if (roll <= 0) return p; }
  return pool[pool.length - 1];
}

function cardRecipient(team: Team): Player {
  const defenders = team.players.filter((p) => DEF_POSITIONS.includes(p.position));
  const mids      = team.players.filter((p) => MID_POSITIONS.includes(p.position));
  return pick(defenders.length > 0 ? [...defenders, ...mids] : team.players);
}

function cornerTaker(team: Team): Player {
  const mids = team.players.filter((p) => MID_POSITIONS.includes(p.position));
  return pick(mids.length > 0 ? mids : team.players);
}

interface MinuteResult { events: MatchEvent[]; homeGoals: number; awayGoals: number; }

function simulateMinute(
  minute: number, homeTeam: Team, awayTeam: Team,
  homeStr: TeamStrength, awayStr: TeamStrength, homePossession: number,
  homeStats: TeamStats, awayStats: TeamStats, homeRedded: boolean, awayRedded: boolean,
): MinuteResult {
  const events: MatchEvent[] = [];
  let homeGoals = 0, awayGoals = 0;
  const homeAttacks   = rand() * 100 < homePossession;
  const attackingTeam = homeAttacks ? homeTeam : awayTeam;
  const defendingTeam = homeAttacks ? awayTeam : homeTeam;
  const attackingStr  = homeAttacks ? homeStr  : awayStr;
  const defendingStr  = homeAttacks ? awayStr  : homeStr;
  const side          = (homeAttacks ? "home" : "away") as "home" | "away";
  const atkStats      = homeAttacks ? homeStats : awayStats;
  const defStats      = homeAttacks ? awayStats : homeStats;
  const redAttack     = (homeAttacks && homeRedded) || (!homeAttacks && awayRedded) ? 0.80 : 1.0;
  const redDefence    = (!homeAttacks && homeRedded) || (homeAttacks && awayRedded) ? 0.80 : 1.0;

  // Tactics answer each other, as they do in football: a counter-attacking
  // side punishes one that has committed forward, and an attacking side
  // breaks down a team sitting deep. Without this, attacking simply won.
  const atkTactic = attackingTeam.tactic;
  const defTactic = defendingTeam.tactic;
  const counterPunish =
    atkTactic === "counter" && defTactic === "attacking" ? TUNE.counterVsAttacking : 1.0;
  const pressedBack =
    atkTactic === "attacking" && defTactic === "counter" ? TUNE.attackingVsCounter : 1.0;
  // a deep block smothers a side that also wants to sit and break
  const smothered =
    atkTactic === "counter" && defTactic === "defensive" ? TUNE.counterVsDefensive : 1.0;
  const breakDown =
    atkTactic === "attacking" && defTactic === "defensive" ? TUNE.attackingVsDefensive : 1.0;
  const exposed =
    defTactic === "attacking" ? TUNE.defenceWhenAttacking : 1.0;

  const attackMult    = redAttack * counterPunish * pressedBack * breakDown * smothered;
  const defenseMult   = redDefence * exposed;
  const homeEdge      = homeAttacks ? TUNE.homeAttack : 1.0;
  const attackFactor  = (attackingStr.attack  * attackMult * homeEdge)  / 100;
  // The midfield is a contest, not a number: a side that owns the middle
  // creates more, and one that has been outnumbered there creates less. This
  // is what lets a midfield-heavy shape trouble a front-loaded one.
  const midFactor     = (attackingStr.midfield * TUNE.midBattle
                        + defendingStr.midfield * (1 - TUNE.midBattle) * -1
                        + 50 * (1 - TUNE.midBattle)) / 100;
  const defFactor     = (defendingStr.defense * defenseMult) / 100;
  const gkFactor      =  defendingStr.goalkeeping             / 100;
  const shotChance    = clamp(TUNE.shotBase + attackFactor*TUNE.shotAtt + midFactor*TUNE.shotMid - defFactor*TUNE.shotDef, 0.05, TUNE.shotMax);

  if (rand() < shotChance) {
    const player = scorer(attackingTeam);
    // Offside stops the move before a shot: no shot, and no corner for anyone.
    // (The old code counted a shot and gave the defending side a corner.)
    if (rand() < 0.05) {
      events.push({ minute, type: "offside", team: side, player: player.name, commentary: getCommentary("offside", player.name, attackingTeam.name, minute) });
      return { events, homeGoals, awayGoals };
    }
    atkStats.shots++;
    if (rand() < 0.14) {
      events.push({ minute, type: "shot_blocked", team: side, player: player.name, commentary: getCommentary("shot_blocked", player.name, attackingTeam.name, minute) });
      if (rand() < TUNE.cornerAfterBlock) {
        const taker = cornerTaker(attackingTeam);
        atkStats.corners++;
        events.push({ minute, type: "corner", team: side, player: taker.name, commentary: getCommentary("corner", taker.name, attackingTeam.name, minute) });
      }
      return { events, homeGoals, awayGoals };
    }
    const playerQuality  = player.rating / 99;
    const onTargetChance = clamp(0.35 + playerQuality*0.25, 0.3, 0.65);
    if (rand() < onTargetChance) {
      atkStats.shotsOnTarget++;
      if (rand() < 0.025) {
        const penGoalChance = clamp(0.72 + playerQuality*0.1 - gkFactor*0.08, 0.6, 0.88);
        if (rand() < penGoalChance) {
          events.push({ minute, type: "penalty_goal", team: side, player: player.name, commentary: getCommentary("penalty_goal", player.name, attackingTeam.name, minute) });
          if (homeAttacks) homeGoals++; else awayGoals++;
        } else {
          events.push({ minute, type: "penalty_missed", team: side, player: player.name, commentary: getCommentary("penalty_missed", player.name, attackingTeam.name, minute) });
        }
        return { events, homeGoals, awayGoals };
      }
      const goalChance = clamp(0.25 + attackFactor*0.22 - gkFactor*0.20 - defFactor*TUNE.goalDef, 0.08, 0.55);
      if (rand() < goalChance) {
        if (rand() < 0.03) {
          const defPool = defendingTeam.players.filter((p) => DEF_POSITIONS.includes(p.position));
          const ownPool = defPool.length > 0 ? defPool : defendingTeam.players;
          const og = pick(ownPool);
          events.push({ minute, type: "own_goal", team: side, player: og.name, commentary: getCommentary("own_goal", og.name, defendingTeam.name, minute) });
        } else {
          events.push({ minute, type: "goal", team: side, player: player.name, commentary: getCommentary("goal", player.name, attackingTeam.name, minute) });
        }
        if (homeAttacks) homeGoals++; else awayGoals++;
      } else {
        events.push({ minute, type: "shot_saved", team: side, player: player.name, commentary: getCommentary("shot_saved", player.name, attackingTeam.name, minute) });
        if (rand() < TUNE.cornerAfterSave) {
          const taker = cornerTaker(attackingTeam);
          atkStats.corners++;
          events.push({ minute, type: "corner", team: side, player: taker.name, commentary: getCommentary("corner", taker.name, attackingTeam.name, minute) });
        }
      }
    } else {
      events.push({ minute, type: "shot_missed", team: side, player: player.name, commentary: getCommentary("shot_missed", player.name, attackingTeam.name, minute) });
      if (rand() < TUNE.cornerAfterMiss) {
        const taker = cornerTaker(attackingTeam);
        atkStats.corners++;
        events.push({ minute, type: "corner", team: side, player: taker.name, commentary: getCommentary("corner", taker.name, attackingTeam.name, minute) });
      }
    }
  } else if (rand() < TUNE.buildUpChance) {
    // no shot this minute, but something still happens on the ball
    if (rand() < 0.6) {
      const runner = pick(attackingTeam.players.filter((p) => !GK_POSITIONS.includes(p.position)));
      events.push({ minute, type: "attack", team: side, player: runner.name, commentary: getCommentary("attack", runner.name, attackingTeam.name, minute) });
    } else {
      const winner = cardRecipient(defendingTeam);
      const winSide = (homeAttacks ? "away" : "home") as "home" | "away";
      events.push({ minute, type: "tackle", team: winSide, player: winner.name, commentary: getCommentary("tackle", winner.name, defendingTeam.name, minute) });
    }
  }

  if (rand() < 0.08) {
    const fouler   = cardRecipient(defendingTeam);
    const foulSide = (homeAttacks ? "away" : "home") as "home" | "away";
    defStats.fouls++;
    events.push({ minute, type: "foul", team: foulSide, player: fouler.name, commentary: getCommentary("foul", fouler.name, defendingTeam.name, minute) });
    if (rand() < 0.20) {
      defStats.yellowCards++;
      events.push({ minute, type: "yellow_card", team: foulSide, player: fouler.name, commentary: getCommentary("yellow_card", fouler.name, defendingTeam.name, minute) });
      if (rand() < 0.04) {
        defStats.redCards++;
        events.push({ minute, type: "red_card", team: foulSide, player: fouler.name, commentary: getCommentary("red_card", fouler.name, defendingTeam.name, minute) });
      }
    }
  }
  return { events, homeGoals, awayGoals };
}

/**
 * How a match stands at a moment in time. Passing this back into
 * simulateMatch() replays the REST of the match from that point, which is how
 * a manager's change during a match takes effect (chat 39).
 */
export interface MatchState {
  fromMinute: number;      // the first minute still to be played
  events: MatchEvent[];    // everything that has happened so far
  homeScore: number;
  awayScore: number;
  stats: { home: TeamStats; away: TeamStats };
  htInjury: number;        // first-half stoppage time, once it is known (0 = not yet)
  halfTimeDone: boolean;
}

export interface SimulateOptions {
  /** carry on from here instead of kicking off */
  resumeFrom?: MatchState;
  /** stop after this minute instead of playing to full time */
  stopAfter?: number;
  /** lines to add before play resumes, e.g. substitutions */
  announce?: MatchEvent[];
}

export function simulateMatch(
  homeTeam: Team,
  awayTeam: Team,
  options: SimulateOptions = {},
): MatchResult & { state: MatchState } {
  const resume = options.resumeFrom;
  const homeStr = calcStrength(homeTeam);
  const awayStr = calcStrength(awayTeam);
  const homePossessionBase = calcPossession(homeStr, awayStr, homeTeam.tactic, awayTeam.tactic);

  // Possession is recalculated from the current tactics, but everything else
  // (shots, cards, corners) carries on from where the match had got to.
  const homeStats: TeamStats = resume
    ? { ...resume.stats.home, possession: homePossessionBase }
    : { shots:0, shotsOnTarget:0, possession:homePossessionBase, fouls:0, yellowCards:0, redCards:0, corners:0 };
  const awayStats: TeamStats = resume
    ? { ...resume.stats.away, possession: 100 - homePossessionBase }
    : { shots:0, shotsOnTarget:0, possession:100-homePossessionBase, fouls:0, yellowCards:0, redCards:0, corners:0 };

  const allEvents: MatchEvent[] = resume ? [...resume.events] : [];
  let homeScore = resume ? resume.homeScore : 0;
  let awayScore = resume ? resume.awayScore : 0;
  let homeRedded = homeStats.redCards > 0;
  let awayRedded = awayStats.redCards > 0;
  const atmosphereMinutes = new Set([12,25,38,55,68,78]);

  function runMinutes(from: number, to: number) {
    for (let m = from; m <= to; m++) {
      if (stopAt !== null && m > stopAt) return;
      if (homeStats.redCards > 0) homeRedded = true;
      if (awayStats.redCards > 0) awayRedded = true;
      const { events } = simulateMinute(m, homeTeam, awayTeam, homeStr, awayStr, homePossessionBase, homeStats, awayStats, homeRedded, awayRedded);
      for (const ev of events) {
        allEvents.push(ev);
        if (ev.type === "goal" || ev.type === "own_goal" || ev.type === "penalty_goal") {
          if (ev.team === "home") homeScore++; else awayScore++;
        }
      }
      if (atmosphereMinutes.has(m) && events.length === 0) {
        allEvents.push({ minute: m, type: "foul", team: null, player: null, commentary: `${m}' — ${getAtmosphereSnippet()}` });
      }
      lastPlayed = m;
    }
  }

  const stopAt = options.stopAfter ?? null;

  // a match that has already reached full time is never played again
  const already = allEvents.some((e) => e.type === "full_time");
  let lastPlayed = resume ? resume.fromMinute - 1 : 0;
  let htInjury = resume ? resume.htInjury : 0;
  let halfTimeDone = resume ? resume.halfTimeDone : false;

  // announcements (substitutions, tactic changes) go in before play resumes
  if (options.announce) for (const ev of options.announce) allEvents.push(ev);

  if (!resume) {
    allEvents.push({ minute:1, type:"kickoff", team:null, player:null, commentary: getCommentary("kickoff", null, homeTeam.name, 1) });
  }

  const start = resume ? resume.fromMinute : 1;

  if (already) {
    return {
      homeTeam: homeTeam.name, awayTeam: awayTeam.name, homeScore, awayScore,
      winner: homeScore > awayScore ? "home" : awayScore > homeScore ? "away" : "draw",
      events: allEvents, stats: { home: homeStats, away: awayStats },
      state: { fromMinute: 999, events: allEvents, homeScore, awayScore,
               stats: { home: homeStats, away: awayStats }, htInjury, halfTimeDone },
    };
  }

  if (!halfTimeDone) {
    runMinutes(start, 45);
    if (htInjury === 0 && (stopAt === null || stopAt > 45)) htInjury = randInt(1, 4);
    if (htInjury > 0) {
      runMinutes(Math.max(start, 46), 45 + htInjury);
      if (stopAt === null || stopAt >= 45 + htInjury) {
        allEvents.push({ minute: 45+htInjury, type:"half_time", team:null, player:null, commentary: getCommentary("half_time", null, "", 45+htInjury) });
        halfTimeDone = true;
      }
    }
  }

  if (halfTimeDone) {
    runMinutes(Math.max(start, 46 + htInjury), 90);
    // Stoppage time. A pause during it must not restart the clock at 91, so
    // carry on from wherever the match had got to.
    if (lastPlayed >= 90 && (stopAt === null || stopAt > 90)) {
      const ftFrom = Math.max(91, lastPlayed + 1);
      const ftInjury = Math.max(randInt(2, 6), ftFrom - 90);
      runMinutes(ftFrom, 90 + ftInjury);
      if (stopAt === null || stopAt >= 90 + ftInjury) {
        allEvents.push({ minute: 90+ftInjury, type:"full_time", team:null, player:null, commentary: getCommentary("full_time", null, "", 90+ftInjury) });
        lastPlayed = 90 + ftInjury;
      }
    }
  }

  const finished = allEvents.some((e) => e.type === "full_time");
  const winner: "home"|"away"|"draw" = homeScore > awayScore ? "home" : awayScore > homeScore ? "away" : "draw";

  return {
    homeTeam: homeTeam.name, awayTeam: awayTeam.name, homeScore, awayScore, winner,
    events: allEvents, stats: { home: homeStats, away: awayStats },
    state: {
      fromMinute: finished ? 999 : lastPlayed + 1,
      events: allEvents, homeScore, awayScore,
      stats: { home: homeStats, away: awayStats },
      htInjury, halfTimeDone,
    },
  };
}
