/**
 * Tactix FM — match engine (match-engine)
 *
 * Moved into the app in chat 39 from the separate club-empire-engine repo
 * (Render), so matches play instantly next to the database. That repo is now
 * out of date: the offside fix, the tuning and formations exist only here.
 */

import type { Team, Player, MatchEvent, MatchResult, TeamStats, Tactic, Position, Abandonment } from "./types";
import { narrate, narrateIdle, layOutBoth, KICK_OFF, PITCH_X, PITCH_Y, type Carry } from './narrative';
import { describe } from './describe';
import { matchName } from '../playerName';
import { getCommentary, getAtmosphereSnippet } from "./commentary";
import { teamQuality, QUALITIES, playerQuality, onTheDay, qualityBaseline, groupOf } from "./attributes";

/** What a side down to ten men keeps of its strength (chat 41: was 0.80). */
export const TEN_MEN = 0.70;

/** A full side. Below this, shortHanded() starts charging for the gap. */
export const FULL_SIDE = 11;

/**
 * THE FEWEST MEN A MATCH CAN CONTINUE WITH (chat 60, Ola's decision:
 * "don't silently continue below it").
 *
 * Seven, which is football's own abandonment threshold, counted in bodies
 * ON THE PITCH -- the eleven that started, less anyone sent off. A side
 * reduced to six by cards does not play on at 0.168: the referee takes
 * them off, and `abandoned` on the result says who and in which minute.
 *
 * The goalkeeper is deliberately NOT part of this check. Exactly one keeper
 * is required to START, which lib/playMatch.ts enforces; a keeper sent off
 * mid-match leaves an outfielder in the gloves, as it does in football, and
 * must not abandon the fixture.
 */
export const MIN_ON_PITCH = 7;

/**
 * THE ONE SWITCH (chat 60, Ola: "prove the disabled switch preserves
 * current behaviour for short squads, injured selections and multiple red
 * cards -- not just full-strength matches").
 *
 * It did not, and this is the fix. shortHanded() and the abandonment check
 * used to apply whatever lib/playMatch.ts's flag said, because that flag
 * only guarded the squad check and the eligibility filter. So a merge with
 * "enforcement off" would still have changed two live behaviours:
 *
 *   a short eleven  -- penalised, where today it plays at full strength
 *   a second red    -- charged 0.49, where today any number of reds is 0.70
 *
 * Neither is enforcement, and neither was meant to ship early. With this
 * false the engine is exactly what production runs today: TEN_MEN for a
 * side with ANY man sent off, no count of bodies, and no abandonment.
 *
 * lib/playMatch.ts imports this rather than keeping a second copy, so there
 * is one switch and it cannot be half-thrown.
 *
 * HOW IT IS THROWN. Production sets nothing, so this is false there and in
 * every preview. The sim/ harnesses set TACTIX_ENFORCE_SHORT_SIDES=1 to
 * exercise the enforced path, which is the only way to test both sides of
 * a module constant. Activation will be a committed change to this line --
 * a rule that decides fixtures should be readable in the diff, not set
 * quietly in a dashboard.
 */
export const ENFORCE_SHORT_SIDES = process.env.TACTIX_ENFORCE_SHORT_SIDES === '1';

/**
 * WHAT A SHORT SIDE KEEPS OF ITS STRENGTH (chat 60, Ola's policy).
 *
 * The engine used to count bodies nowhere at all. avgRating takes an
 * AVERAGE, so a side of three played exactly as well as a side of eleven --
 * measured over 400 matches a side, goal difference moved from +0.41 to
 * +0.15, which is inside the noise. The only size penalty in the whole
 * engine was TEN_MEN, and that was wired to a red card alone.
 *
 * That was tolerable while the rollover always topped an eleven back up.
 * Under the new policy it would not be: a manager who ignored his
 * retirements would field nine men and finish level with one who spent
 * three hundred thousand coins replacing them.
 *
 * ONE FACTOR, NOT TWO. The obvious fix -- a squad-size multiplier beside
 * the red-card one -- charges a sent-off man twice over. So the red card
 * does not multiply anything any more: it REMOVES A MAN, and this function
 * is the only thing that prices a shortfall. Eleven men with one red and
 * ten men from the team sheet are the same side, and the engine now says so.
 *
 * CALIBRATION. ten men = TEN_MEN exactly, so every red card in the game
 * behaves precisely as Ola tuned it in chat 41 and nothing about a
 * full-strength match moves at all. Each further man costs the same
 * proportion, which is steep on purpose -- at the proposed seven-man floor
 * a side keeps 0.70^4 = 0.24, and is meant to lose heavily. Below the floor
 * the fixture is a walkover and never reaches the engine.
 *
 * Measured in sim/short-handed.ts.
 */
export function shortHanded(men: number): number {
  if (!Number.isFinite(men) || men >= FULL_SIDE) return 1.0;
  // a side with nobody left keeps nothing; the walkover rule stops this
  // arising in a real fixture, but the engine must not return a negative
  const missing = Math.min(FULL_SIDE, Math.max(0, FULL_SIDE - Math.floor(men)));
  return TEN_MEN ** missing;
}

function rand(): number { return Math.random(); }

/** The line a man is playing in: his slot if he has one, else his own position (chat 41). */
function at(p: Player): Position { return p.plays ?? p.position; }
function randInt(min: number, max: number): number { return Math.floor(rand() * (max - min + 1)) + min; }
function pick<T>(arr: T[]): T { return arr[Math.floor(rand() * arr.length)]; }
function clamp(v: number, min: number, max: number): number { return Math.max(min, Math.min(max, v)); }

/** The quality a shooter is judged on: finishing, positioning, composure. */
const CONVERSION = QUALITIES.ATK.find((q) => q.name === "conversion")!;
const CREATION   = QUALITIES.ATK.find((q) => q.name === "creation")!;
const AERIAL     = QUALITIES.ATK.find((q) => q.name === "aerial")!;
const CONTROL    = QUALITIES.MID.find((q) => q.name === "control")!;
const BITE       = QUALITIES.MID.find((q) => q.name === "bite")!;

/** Everything a man may be told to do. The list itself is lib/instructions.ts. */
type Instruction = NonNullable<Player["instruction"]>;

const GK_POSITIONS:  Position[] = ["GK"];
const DEF_POSITIONS: Position[] = ["CB","LB","RB","LWB","RWB"];
const MID_POSITIONS: Position[] = ["CDM","CM","CAM","LM","RM"];
const ATK_POSITIONS: Position[] = ["LW","RW","ST","CF"];

/**
 * The average rating of a group, with tired legs counting for less (chat 40).
 * A player's RATING is untouched -- this is what he gives on the day.
 */
function avgRating(players: Player[], positions: Position[]): number {
  // tired legs and a slot that does not suit him both count for less (chat 41)
  const worth = (p: Player) => p.rating * onTheDay(p);
  const filtered = players.filter((p) => positions.includes(at(p)));
  if (filtered.length === 0) return players.reduce((s,p) => s + worth(p), 0) / players.length;
  return filtered.reduce((s,p) => s + worth(p), 0) / filtered.length;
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
  // PUSH UP / HOLD BACK (chat 41), per outfielder: attack gained, defence
  // given up, and how much less deep the side sits. Set by measurement so that
  // leaning forward is a trade, not a win -- see the installer for the numbers.
  // share of open-play goals that have an assist (chat 41)
  assistShare: 0.78,

  // INDIVIDUAL INSTRUCTIONS (prototype). alpha is how much of his own
  // quality an instructed man puts into the side; ceiling is where the sum
  // of them saturates; the other two are the flat costs, per instructed man.
  behindAlpha: 1.0,
  behindCeiling: 3.5,
  behindOffside: 0.024,
  holdAlpha: 1.0,
  holdCeiling: 13.0,
  holdVolumeCost: 1.20,

  // THE REST OF THE SIDE (increment 2, prototype). Same three numbers per
  // instruction as above: alpha is how much of his own quality an instructed
  // man puts in, ceiling is where the sum of them saturates, and the last is
  // the flat cost per instructed man -- linear, so costs stack while the
  // benefit does not.
  pressAlpha: 0.60,
  pressCeiling: 5.0,
  pressFoul: 0.010,
  overlapAlpha: 1.0,
  overlapCeiling: 3.0,
  overlapCoverCost: 1.8,
  bringAlpha: 0.35,
  bringCeiling: 5.0,
  bringDuelCost: 0.40,

  pushAttack: 0.012,
  pushDefence: 0.012,
  pushDeepness: 0.02,

  // MORALE (chat 42). How much a fully settled side gains, and a fully flat
  // one loses, against a side on 50; the whole swing from 0 to 100 is twice
  // this. Fitted by sim/morale.ts over 6,000 matches a point.
  //
  // At 0.030, where this started, a talked-to side on 65 took 50.6% of the
  // points against a dormant one on 50 -- inside the margin of error, which
  // is to say worth nothing. A control that does nothing is worse than no
  // control.
  //
  // 0.080 makes that 15-point lead worth 52.6%: about two extra wins across a
  // 38-match season, enough to decide a promotion place without deciding any
  // single match. The practical range is meant to be roughly 45-75, not
  // 0-100; at the extremes this dial is deliberately strong, so whatever moves
  // morale must keep it off them.
  //
  // RE-MEASURED after QUALITY_BASELINE fixed attributes costing 0.25 goals a
  // match. More goals means a point of strength buys more, so this dial got
  // stronger on its own without being touched: over 200 seasons a manager who
  // gives the talk is now +3.42 points and promoted 27% of seasons against a
  // dormant one's 17%, where it was +2.25 and 22% against 15%. Ola's decision,
  // chat 42: leave it there rather than trim the dial back.
  moraleSwing: 0.080,
  // ...and what it is worth against each kind of opponent, per man leaning
  counterVsPush: 0.020,     // a counter-attacking side into the space behind men pushed up
  pushVsDefensive: 0.016,   // men pushed up against a deep block: more bodies to break it
  holdVsAttacking: 0.016,   // men held back against an attacking side: nothing to run into

  // 0.325 in chat 39. Trimmed in chat 40 when both halves were given a full
  // 45 minutes: the extra stoppage time pushed a match from 2.63 goals to
  // 2.70, and the tuning is worth more than the round number.
  shotBase: 0.3155, shotAtt: 0.24, shotMid: 0.07, shotDef: 0.26, shotMax: 0.54,
  homeAttack: 1.11,       // home side's attack multiplier, at a level 1 ground
  homePossession: 4,      // extra possession points for the home side
  // What a bigger ground is worth (chat 40). A level 1 club plays exactly as
  // it did before; each level adds a little more crowd. Measured, not guessed:
  // see sim/measure-stadium.
  stadiumAttack: 0.0180,     // added to the home attack multiplier per level
  stadiumPossession: 0.86,   // added possession points per level
  maxStadium: 6,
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

  /**
   * Player attributes (chat 40). Each number is how many points of team
   * strength one point of a quality is worth in that part of the game.
   *
   * These do not make anyone better: a profile's qualities are share-weighted
   * to cancel out (an attacker's creation and conversion are worth 0.4 each
   * and his aerial power 0.2, and his edges sum to zero across the three). The
   * coefficients below only decide HOW MUCH a profile shows, and the context
   * decides WHEN. Measured, not assumed -- see sim/measure-profiles.
   */
  /**
   * One knob for each quality: how much of a side's edge in it reaches the
   * pitch. These are not free choices. For profiles to be zero-sum, a point of
   * every quality in a group must be worth the same share of that group -- so
   * each knob is set by measurement until +10 points of any quality, divided
   * by that quality's share, moves results by the same amount. Run
   * sim/tune-qualities after changing anything here.
   */
  qCreation: 1.143,
  qConversion: 0.287,
  qAerial: 0.3,
  qControl: 0.456,
  qBite: 0.417,
  qDuel: 0.847,
  qCover: 1.526,
  qKeeper: 1.844,
  qDistribution: 0.256,

  counterDistribution: 2.2, // what a keeper who can play is worth to a side that breaks
  aerialToVolume: 0.5,      // how much aerial power makes chances rather than takes them
  threatScale: 15,          // the edge, in points, that counts as a full-blooded threat
  possessionPerPoint: 0.9,  // control and bite, in possession points
  convertOnTarget: 0.0025,  // conversion's pull on hitting the target
  convertGoal: 0.0038,      // conversion's pull on beating the keeper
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
 * BALANCED BY MEASUREMENT -- RE-BALANCED IN CHAT 42.
 *
 * Chat 39 recorded every shape inside 1.1 points of level. When the measuring
 * harness was rebuilt in chat 42 (it had never been committed -- see sim/)
 * that turned out not to hold: the shapes were about 7 points apart, with
 * 4-3-3 taking 54.4% of the points available and 5-3-2 47.3%. The front-foot
 * shapes were the strong ones; 4-4-2 was already level at 49.6%.
 *
 * READ sim/selftest.ts BEFORE TRUSTING ANY OF THIS. The first attempt at this
 * re-fit was wrong and was pushed before it was caught. headToHead divided by
 * three points a match when a draw awards two, which biased every share low,
 * and because formations.ts credits one shape with `share` and the other with
 * `100 - share`, whichever shape came first in the list was pushed down and
 * whichever came last was pushed up. It reported 4-4-2 (first) as the worst
 * shape in the game and 4-5-1 (last) as the best -- very nearly the reverse of
 * the truth. A morale run caught it: a side on 50 was losing to an identical
 * side on 50. The numbers below are fitted against the corrected statistic,
 * and selftest.ts now checks the cases whose answers are known in advance.
 *
 * They were re-fitted by sim/tune-formations.ts: one strength dial per shape,
 * multiplying its attack, midfield and defence together so a shape's STRENGTH
 * moves while what it is FOR does not -- 4-3-3 still attacks at 1.32 against
 * 0.89 at the back. The dials average to 1, so the league as a whole is no
 * stronger and goals per match stay where chat 39 put them.
 *
 * Now, on a seed never used while fitting: every shape takes between 48.9% and
 * 50.6% of the points available, each with shapes it beats and shapes that
 * beat it.
 *
 * Re-fitted twice since. Once when QUALITY_BASELINE stopped attributes costing
 * 0.25 goals a match -- a higher-scoring game is a different game to balance
 * in -- and once when 5-4-1 was added, which has to be measured against the
 * other six rather than slotted in beside them.
 *
 * One thing this does NOT fix, and cannot: an AI squad holds 9 midfielders and
 * only 5 forwards, so picking the best XI out of a real squad still leaves
 * 5-3-2 worth about 52.5% and 4-3-3 about 46.7%. That belongs to the SQUAD,
 * not to the shape, and compensating for it here would bake one squad's shape
 * into the engine and come apart the moment a manager buys a third striker.
 * Ola's decision, chat 42: keep it. Being short of forwards and playing 5-3-2
 * until you sign one is managing.
 *
 * Re-run sim/formations.ts after touching anything below.
 */
export interface FormationModifier {
  shape: { def: number; mid: number; fwd: number };
  attackMult: number;
  midfieldMult: number;
  defenseMult: number;
}

export const FORMATIONS: Record<string, FormationModifier> = {
  "4-4-2":   { shape: { def: 4, mid: 4, fwd: 2 }, attackMult: 1.003, midfieldMult: 1.003, defenseMult: 1.003 },
  "4-3-3":   { shape: { def: 4, mid: 3, fwd: 3 }, attackMult: 1.291, midfieldMult: 0.771, defenseMult: 0.867 },
  "3-5-2":   { shape: { def: 3, mid: 5, fwd: 2 }, attackMult: 1.047, midfieldMult: 1.106, defenseMult: 0.829 },
  "5-3-2":   { shape: { def: 5, mid: 3, fwd: 2 }, attackMult: 0.870, midfieldMult: 0.911, defenseMult: 1.377 },
  "4-2-3-1": { shape: { def: 4, mid: 5, fwd: 1 }, attackMult: 0.928, midfieldMult: 1.029, defenseMult: 1.091 },
  "4-5-1":   { shape: { def: 4, mid: 5, fwd: 1 }, attackMult: 0.818, midfieldMult: 1.083, defenseMult: 1.227 },
  /**
   * 5-4-1 (chat 42, Ola). Added because managers field it and the engine had
   * no idea what it was: shapeFor matched it to the nearest known shape and
   * landed on 4-2-3-1, defence x1.10, overriding even a manager who had chosen
   * 5-3-2. Five at the back and one up front was being read as a side with
   * four at the back.
   *
   * The dial the tuner turns moves a shape's STRENGTH, never its character, so
   * these three relative to each other are a judgement and not a measurement:
   * the lowest attack of any shape (one forward, and no attacking midfield
   * behind him), a midfield between 5-3-2's and 4-5-1's, and the deepest
   * defence in the game.
   */
  "5-4-1":   { shape: { def: 5, mid: 4, fwd: 1 }, attackMult: 0.761, midfieldMult: 1.001, defenseMult: 1.431 },
};

export const DEFAULT_FORMATION = "4-4-2";

export function formationOf(name: string | null | undefined): FormationModifier {
  return FORMATIONS[name ?? ""] ?? FORMATIONS[DEFAULT_FORMATION];
}

interface TacticModifier { attackMult: number; defenseMult: number; possessionBonus: number; }
/**
 * MEASURED IN CHAT 42 AND LEFT ALONE.
 *
 * sim/skill.ts reported attacking taking 53.3 points a season against
 * balanced's 51.0 and it was called an imbalance. It is not. A league average
 * hides the matchups, and the matchups are the whole point: measured head to
 * head over 18,000 matches on two separate seeds, these four make a ring.
 *
 *   attacking beats balanced   ~54%
 *   balanced  beats defensive  ~53%
 *   defensive beats counter    ~52%
 *   counter   beats attacking  ~55%
 *
 * So no tactic is simply better -- attacking wins more often than balanced
 * and still loses to counter. That is a choice worth making, which is what a
 * tactic is for.
 *
 * Overall each sits between 49.0% and 51.4% of the points available, worst
 * 0.83 and 1.44 off level on the two seeds. sim/tune-tactics.ts can level that
 * further and answers with a correction of about 0.4% per tactic -- smaller
 * than the error bars on the measurement that asked for it, so it has NOT
 * been applied. Re-run it if the ring ever stops holding.
 */
export const TACTIC_MODIFIERS: Record<Tactic, TacticModifier> = {
  attacking: { attackMult: 1.18, defenseMult: 0.88, possessionBonus:  4 },
  balanced:  { attackMult: 1.00, defenseMult: 1.00, possessionBonus:  0 },
  defensive: { attackMult: 0.85, defenseMult: 1.18, possessionBonus: -4 },
  counter:   { attackMult: 1.08, defenseMult: 1.05, possessionBonus: -6 },
};

interface TeamStrength {
  attack: number; midfield: number; defense: number; goalkeeping: number; overall: number;
  /**
   * What this side is good at, as points above or below its own strength
   * (chat 40). Zero for a side of average players, so a squad with no
   * attributes plays exactly as it did before.
   */
  creationEdge: number; conversionEdge: number; aerialEdge: number;
  controlEdge: number; biteEdge: number;
  duelEdge: number; coverEdge: number;
  stoppingEdge: number; distributionEdge: number;
  /** how deep this side sits, 0 (committed forward) to 1 (a packed box) */
  deepness: number;
  /** how far forward the side leans from its players' instructions, -10..10 (chat 41) */
  lean: number;
  /** points taken off this side's chance volume while it holds the ball up */
  holdCost: number;
  /** added to this side's offside chance while men are running in behind */
  offsideAdd: number;
  /** added to this side's chance of giving away a foul while men are pressing */
  foulAdd: number;
}

/**
 * How far forward a side leans, from its players' instructions (chat 41):
 * the sum of push over the ten outfielders, so 0 is neutral, +10 is everyone
 * pushed up. Keepers are never counted.
 */
function pushOf(team: Team): number {
  return team.players
    .filter((p) => at(p) !== "GK")
    .reduce((s, p) => s + clamp(Math.round(p.push ?? 0), -1, 1), 0);
}

/** How much of the pitch a side gives up, from its shape and its tactic. */
function deepnessOf(team: Team): number {
  const form = formationOf(team.formation);
  const fromShape = (form.defenseMult - 0.9) / 0.46;
  const fromTactic =
    team.tactic === "defensive" ? 0.35 :
    team.tactic === "counter"   ? 0.20 :
    team.tactic === "attacking" ? -0.20 : 0;
  // a side pushed up leaves more room behind it (chat 41)
  const fromPush = -TUNE.pushDeepness * pushOf(team);
  return clamp(fromShape + fromTactic + fromPush, 0, 1);
}

/**
 * What morale does to a side, as a multiplier on everything it gives.
 *
 * 50 is 1.0 exactly, so a side with no morale set plays as it always did.
 * It is DELIBERATELY DETERMINISTIC: calcStrength runs again every time a
 * match is replayed after a tactic change or a substitution, so anything
 * random in here would be re-rolled mid-match and the score would move under
 * the manager. The erratic feel of a flat side is left to the match's own
 * randomness; morale only decides how much the side brings to it.
 *
 * Clamped, because morale arrives from the database and nothing good comes of
 * trusting a column.
 */
export function moraleFactor(morale: number | undefined): number {
  if (typeof morale !== "number" || !Number.isFinite(morale)) return 1;
  return 1 + TUNE.moraleSwing * ((clamp(morale, 0, 100) - 50) / 50);
}

/**
 * INDIVIDUAL INSTRUCTIONS (prototype, 15 November).
 *
 * WHY NOT A WEIGHTED MEAN. The first specification raised an instructed
 * man's weight inside the ATK group's mean. Ola: a mean of one is that one,
 * whatever his weight, so a lone striker got nothing; and a group whose
 * members have identical quality is unmoved by any weighting at all. Both
 * men would have paid the cost and received no benefit. The mean is
 * therefore left exactly as it is and the instruction ADDS a term beside
 * it, built from the instructed man alone.
 *
 * WHAT THE TERM IS. His own quality, measured the same way the group edge
 * is measured: what he gives in that quality, less his own rating, less
 * what an ordinary side already carries (QUALITY_BASELINE). A forward who
 * is exactly ordinary at running in behind contributes nothing by being
 * told to do it. A quick one contributes; a slow one contributes a
 * NEGATIVE amount and makes his side worse, which is the honest answer to
 * "what if the instruction does not suit him".
 *
 * WHY IT CANNOT RUN AWAY. The benefit SATURATES and the cost does not.
 * Three men told to run in behind share a benefit worth little more than
 * two, and pay three times the offside.
 *
 * WHAT THAT MEASURED, on three forwards of identical quality (4,000
 * paired matches a line): the gain stops growing -- +0.026 +/- 0.022
 * points a match for one of them, then +0.016 +/- 0.027 and +0.009 +/-
 * 0.031, the last two inside their own intervals -- while the costs go on
 * rising, offsides 1.29 -> 1.76 -> 2.19 -> 2.62 and shots 24.1 -> 23.0.
 * So instructing more men buys nothing measurable and is charged for
 * every time. It is NOT established that instructing all three is worse
 * than instructing nobody: +0.009 +/- 0.031 cannot tell those two apart.
 * Either way, no cap was needed on how many he may instruct.
 */
/**
 * HIS OWN BALANCE, not a population average.
 *
 * The first attempt measured a man against what an ordinary forward
 * carries. Generated forwards are not ordinary in that sense -- they have
 * profiles, so the average striker sits about 9 points of creation BELOW
 * the archetype and about 6 above it in the air -- and an instruction
 * built on that reference quietly punished every ordinary striker for
 * running in behind and paid every ordinary striker for holding it up.
 *
 * So the reference is the man himself: his quality in the dimension he is
 * being asked to use, against his own attacking quality across all three
 * (creation .4, conversion .4, aerial .2 -- the shares the engine already
 * uses). A balanced forward contributes nothing either way. A quick one
 * contributes when told to run and LOSES when told to hold it up; a big
 * one the reverse. It needs no calibration against a population, it is the
 * same for a lone striker as for one of three, and it does not care
 * whether his team-mates are identical to him.
 */
/**
 * WHAT AN ORDINARY FORWARD OF THAT POSITION ALREADY CARRIES, measured over
 * 2,000 generated players a position across all five tiers (sim run, 15
 * November). A striker is about ten points more of an aerial player than a
 * creative one relative to himself, and a winger about ten the other way --
 * which is football, not a fault, but it means the zero has to be set here
 * or every ordinary striker would be paid for holding it up and charged for
 * running in behind.
 */
const INSTRUCTION_BASELINE: Record<Instruction, Record<string, number>> = {
  behind:   { ST:  -9.678, CF:  -9.560, LW:  10.771, RW:  10.883 },
  hold:     { ST:   6.442, CF:   5.767 },
  // the same measurement, 4,000 generated players a position over all five
  // tiers, for the slots the rest of the side is picked in (increment 2)
  press:    { CDM:  2.4, CM:  2.6, CAM:  3.0, LM:  0.1, RM:  0.3 },
  overlap:  { LB:  11.3, RB: 11.3 },
  bringout: { CB:   3.0, LB: 10.3, RB: 10.1 },
};

/**
 * HIS OWN ALL-ROUND QUALITY, in whichever group he is picked in: the
 * reference every instruction is measured from. For a forward this is
 * exactly what attackingSelf was (creation .4, conversion .4, aerial .2),
 * so the two released instructions are untouched. For a midfielder it is
 * control .55 and bite .45, and for a defender duel .6 and cover .4 --
 * the shares the engine already uses for each group.
 */
function ownQuality(p: Player): number {
  let total = 0;
  for (const q of QUALITIES[groupOf(at(p))]) total += q.share * playerQuality(p, q);
  return total;
}

function instructedLift(
  team: Team,
  which: Instruction,
  quality: typeof CREATION,
  alpha: number,
  ceiling: number,
): { lift: number; count: number } {
  let sum = 0;
  let count = 0;
  for (const p of team.players) {
    if (p.instruction !== which) continue;
    count++;
    const zero = INSTRUCTION_BASELINE[which][at(p)] ?? 0;
    sum += alpha * (playerQuality(p, quality) - ownQuality(p) - zero);
  }
  if (count === 0) return { lift: 0, count: 0 };
  // tanh: the first instructed man is paid in full, the fourth almost
  // nothing, and a side of poor choices is not punished without limit either
  return { lift: ceiling * Math.tanh(sum / ceiling), count };
}

function calcStrength(team: Team): TeamStrength {
  const mod  = TACTIC_MODIFIERS[team.tactic];
  const form = formationOf(team.formation);
  const mor  = moraleFactor(team.morale);
  const atkBase = avgRating(team.players, ATK_POSITIONS);
  const midBase = avgRating(team.players, MID_POSITIONS);
  const defBase = avgRating(team.players, DEF_POSITIONS);
  const gkBase  = avgRating(team.players, GK_POSITIONS);

  // PUSH UP / HOLD BACK (chat 41). Each outfielder told to push up takes a
  // little from the defence and gives it to the attack; one held back does
  // the reverse. It moves strength, it never adds any.
  const lean = pushOf(team);
  const attack      = clamp(atkBase * mod.attackMult * form.attackMult * (1 + TUNE.pushAttack * lean) * mor, 1, 99);
  const midfield    = clamp(midBase * form.midfieldMult * mor, 1, 99);
  const defense     = clamp(defBase * mod.defenseMult * form.defenseMult * (1 - TUNE.pushDefence * lean) * mor, 1, 99);
  const goalkeeping = gkBase * mor;
  const overall     = attack*0.35 + midfield*0.25 + defense*0.28 + goalkeeping*0.12;

  /**
   * A side's edge in one quality: what it has, less what its rating alone
   * would give, less WHAT AN ORDINARY SIDE ALREADY HAS (chat 42).
   *
   * That last term is the fix for attributes costing 0.25 goals a match.
   * Zero-sum is enforced against the quality shares, but the engine weights
   * edges by the TUNE knobs instead, and weighted that way an ordinary squad's
   * edges summed to -1.99 in attack and +1.20 and +1.15 in defence and goal.
   * Taking the baseline off means an ordinary mix of profiles is worth nothing
   * either way -- which is what zero-sum was always meant to deliver -- and
   * only a genuinely unusual squad moves the game. See QUALITY_BASELINE.
   */
  /**
   * A side loaded WITHOUT attributes has an edge of exactly zero by
   * construction, and types.ts promises it "plays exactly as it did before".
   * The baseline describes what a normal ATTRIBUTED side carries, so it must
   * only be taken off a side that has attributes -- otherwise a club loaded
   * the old way is handed a phantom edge of the opposite sign, which is
   * exactly what the first attempt at this did (goals went to 2.97).
   */
  const attributed = team.players.some((p) => p.attributes);

  const q = (positions: Position[], group: "ATK"|"MID"|"DEF"|"GK", name: string, base: number) =>
    teamQuality(team.players, positions, group, name) - base
      - (attributed ? qualityBaseline(group, name) : 0);

  const behind = instructedLift(team, "behind", CREATION, TUNE.behindAlpha, TUNE.behindCeiling);
  const hold   = instructedLift(team, "hold",   AERIAL,   TUNE.holdAlpha,   TUNE.holdCeiling);
  // INCREMENT 2 (prototype). A midfielder told to press puts his bite into
  // the side; a full-back told to overlap puts his crossing and his pace
  // into its creation; a defender told to bring it out puts his passing
  // into its control. Each is measured against his own all-round quality,
  // so an ordinary man gains nothing by being told and an unsuited one
  // makes his side worse -- the same rule as the forward instructions.
  const press   = instructedLift(team, "press",    BITE,     TUNE.pressAlpha,   TUNE.pressCeiling);
  const overlap = instructedLift(team, "overlap",  CREATION, TUNE.overlapAlpha, TUNE.overlapCeiling);
  const bring   = instructedLift(team, "bringout", CONTROL,  TUNE.bringAlpha,   TUNE.bringCeiling);

  return {
    attack, midfield, defense, goalkeeping, overall,
    creationEdge:     q(ATK_POSITIONS, "ATK", "creation",     atkBase) + behind.lift + overlap.lift,
    conversionEdge:   q(ATK_POSITIONS, "ATK", "conversion",   atkBase),
    aerialEdge:       q(ATK_POSITIONS, "ATK", "aerial",       atkBase) + hold.lift,
    controlEdge:      q(MID_POSITIONS, "MID", "control",      midBase) + bring.lift,
    biteEdge:         q(MID_POSITIONS, "MID", "bite",         midBase) + press.lift,
    duelEdge:         q(DEF_POSITIONS, "DEF", "duel",         defBase) - TUNE.bringDuelCost * bring.count,
    coverEdge:        q(DEF_POSITIONS, "DEF", "cover",        defBase) - TUNE.overlapCoverCost * overlap.count,
    stoppingEdge:     q(GK_POSITIONS,  "GK",  "stopping",     gkBase),
    distributionEdge: q(GK_POSITIONS,  "GK",  "distribution", gkBase),
    deepness: deepnessOf(team),
    lean,
    // the costs: linear in how many men are instructed, so they stack
    // while the benefits above saturate
    holdCost:   TUNE.holdVolumeCost * hold.count,
    offsideAdd: TUNE.behindOffside   * behind.count,
    foulAdd:    TUNE.pressFoul       * press.count,
  };
}

/**
 * Who has the ball. A midfield that can control it keeps it; one that bites
 * takes it back (chat 40). Both edges are zero for ordinary players, so this
 * is exactly the old calculation until a manager builds a midfield with a
 * character.
 */
/** How many levels above a basic ground the home side's stadium is, 0-5. */
function crowd(stadium: number | undefined): number {
  const level = Math.max(1, Math.min(TUNE.maxStadium, Math.floor(stadium ?? 1)));
  return level - 1;
}

function calcPossession(
  hStr: TeamStrength, aStr: TeamStrength, hTactic: Tactic, aTactic: Tactic,
  homeStadium = 1,
): number {
  const grip = (own: TeamStrength, other: TeamStrength) =>
    TUNE.possessionPerPoint * (TUNE.qControl * own.controlEdge - TUNE.qBite * other.biteEdge);
  const hGrip = grip(hStr, aStr);
  const aGrip = grip(aStr, hStr);
  const hMid =
    hStr.midfield +
    TACTIC_MODIFIERS[hTactic].possessionBonus +
    TUNE.homePossession +
    crowd(homeStadium) * TUNE.stadiumPossession +
    hGrip;
  const aMid = aStr.midfield + TACTIC_MODIFIERS[aTactic].possessionBonus + aGrip;
  return clamp(Math.round((hMid / (hMid + aMid)) * 100), 30, 70);
}

function scorer(team: Team): Player {
  const attackers = team.players.filter((p) => ATK_POSITIONS.includes(at(p)));
  const mids      = team.players.filter((p) => MID_POSITIONS.includes(at(p)));
  const pool      = attackers.length > 0 ? [...attackers, ...attackers, ...mids] : team.players;
  // who gets on the end of it: the man who finds the space and puts it away,
  // not simply the highest-rated player on the pitch (chat 40)
  const weightOf = (p: Player) => Math.max(1, playerQuality(p, CONVERSION));
  const total     = pool.reduce((s,p) => s + weightOf(p), 0);
  let roll = rand() * total;
  for (const p of pool) { roll -= weightOf(p); if (roll <= 0) return p; }
  return pool[pool.length - 1];
}

/**
 * WHO SET IT UP (chat 41). The engine only ever named the scorer, so the game
 * could not keep an assists table. Now most open-play goals have a provider:
 * a team-mate, most often a midfielder, and more often a good passer or
 * crosser. Penalties and own goals have none. Chosen after the goal is
 * decided, so it changes who gets credit, never who wins.
 */
function assister(team: Team, scorer: Player): Player | null {
  if (rand() > TUNE.assistShare) return null;
  const pool = team.players.filter((p) => p !== scorer && at(p) !== "GK");
  if (pool.length === 0) return null;
  // full-backs get forward and cross; centre-backs rarely set anything up
  const lineWeight = (p: Player) =>
    MID_POSITIONS.includes(at(p)) ? 1.5
      : ATK_POSITIONS.includes(at(p)) ? 1.2
        : at(p) === "CB" ? 0.2 : 0.55;
  const skill = (p: Player) => {
    const a = p.attributes;
    const v = a ? ((a.passing ?? p.rating) + (a.crossing ?? p.rating)) / 2 : p.rating;
    return Math.max(1, v);
  };
  const weights = pool.map((p) => lineWeight(p) * skill(p) * skill(p) / 100);
  const total = weights.reduce((s, w) => s + w, 0);
  let roll = rand() * total;
  for (let i = 0; i < pool.length; i++) { roll -= weights[i]; if (roll <= 0) return pool[i]; }
  return pool[pool.length - 1];
}

/**
 * The side without anyone who has been sent off.
 *
 * Returns the team unchanged when nobody has gone, which is almost every
 * minute of almost every match. If filtering would leave nobody at all --
 * which the laws of the game do not allow and the engine does not model --
 * the full side is returned rather than handing an empty list to pick().
 */
function stillOn(team: Team, sentOff: Set<string>): Team {
  if (sentOff.size === 0) return team;
  const left = team.players.filter((p) => !p.id || !sentOff.has(p.id));
  return left.length > 0 ? { ...team, players: left } : team;
}

function cardRecipient(team: Team): Player {
  const defenders = team.players.filter((p) => DEF_POSITIONS.includes(at(p)));
  const mids      = team.players.filter((p) => MID_POSITIONS.includes(at(p)));
  return pick(defenders.length > 0 ? [...defenders, ...mids] : team.players);
}

/**
 * WHO GIVES THE FREE KICK AWAY. The same pool as a booking, with every man
 * told to press counted twice: pressing is what the foul comes from, so the
 * card belongs to the man who was told to do it rather than to whoever
 * happened to be standing nearby. Identical to cardRecipient when nobody is
 * pressing, and it draws exactly one random number either way.
 */
function foulCommitter(team: Team): Player {
  const defenders = team.players.filter((p) => DEF_POSITIONS.includes(at(p)));
  const mids      = team.players.filter((p) => MID_POSITIONS.includes(at(p)));
  const base      = defenders.length > 0 ? [...defenders, ...mids] : team.players;
  const pressing  = base.filter((p) => p.instruction === "press");
  return pick(pressing.length > 0 ? [...base, ...pressing] : base);
}

function cornerTaker(team: Team): Player {
  const mids = team.players.filter((p) => MID_POSITIONS.includes(at(p)));
  return pick(mids.length > 0 ? mids : team.players);
}

interface MinuteResult { events: MatchEvent[]; homeGoals: number; awayGoals: number; }

function simulateMinute(
  minute: number, homeTeam: Team, awayTeam: Team,
  homeStr: TeamStrength, awayStr: TeamStrength, homePossession: number,
  homeStats: TeamStats, awayStats: TeamStats, homeMen: number, awayMen: number,
  /**
   * EVERY MAN ALREADY CARRYING A YELLOW IN THIS MATCH, by row (chat 93).
   *
   * Mutated here as bookings are shown, and built at the call site from the
   * events already played -- so a resumed match knows who was booked before
   * the pause, which is the whole point of keeping it outside this function.
   *
   * Only men with an `id` can be tracked. A sim harness that builds nameless
   * sides therefore behaves exactly as it did before this existed.
   */
  onAYellow: Set<string>,
  /**
   * EVERYONE ALREADY SENT OFF IN THIS MATCH, by row. Mutated here as reds
   * are shown, and built at the call site from the events already played,
   * so a dismissal survives every pause, substitution and restart.
   */
  sentOff: Set<string>,
): MinuteResult {
  const events: MatchEvent[] = [];
  let homeGoals = 0, awayGoals = 0;
  const homeStadium   = homeTeam.stadium;
  const homeAttacks   = rand() * 100 < homePossession;
  /**
   * A MAN WHO HAS BEEN SENT OFF IS NOT ON THE PITCH (chat 93).
   *
   * Before this, a red card only decremented a count: the man stayed in
   * team.players and could be picked again -- booked a third time, or
   * credited with a goal, minutes after walking. Nobody had noticed because
   * nothing ever said WHICH man had gone.
   *
   * Team STRENGTH is untouched and still comes from the full squad with the
   * TEN_MEN multiplier doing the work, which is the calibration the engine
   * was fitted to. This changes only who can be picked to do something.
   */
  const attackingTeam = stillOn(homeAttacks ? homeTeam : awayTeam, sentOff);
  const defendingTeam = stillOn(homeAttacks ? awayTeam : homeTeam, sentOff);
  const attackingStr  = homeAttacks ? homeStr  : awayStr;
  const defendingStr  = homeAttacks ? awayStr  : homeStr;
  const side          = (homeAttacks ? "home" : "away") as "home" | "away";
  const atkStats      = homeAttacks ? homeStats : awayStats;
  const defStats      = homeAttacks ? awayStats : homeStats;
  // MEN ON THE PITCH (chat 41 for the ten-man figure, chat 60 for the rest).
  // A side plays at shortHanded(men) of its strength in attack and in
  // defence. `men` is the eleven it put out, less anyone sent off, so a red
  // card and a thin team sheet are priced by the same function and a sent-off
  // man is never charged for twice. At ten men this is TEN_MEN exactly, so
  // every red card behaves as it did before.
  const menAttack     = homeAttacks ? homeMen : awayMen;
  const menDefence    = homeAttacks ? awayMen : homeMen;
  // With the switch off this is the pre-chat-60 rule exactly: any number of
  // sendings-off costs TEN_MEN once, and a short team sheet costs nothing.
  const legacy        = (men: number, sheet: number) => (men < sheet ? TEN_MEN : 1.0);
  const redAttack     = ENFORCE_SHORT_SIDES
    ? shortHanded(menAttack)
    : legacy(menAttack, (homeAttacks ? homeTeam : awayTeam).players.length);
  const redDefence    = ENFORCE_SHORT_SIDES
    ? shortHanded(menDefence)
    : legacy(menDefence, (homeAttacks ? awayTeam : homeTeam).players.length);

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

  // PUSH, READ AGAINST THE OPPONENT (chat 41). Leaning forward is a bet on
  // the other side: it pays against a deep block and costs against a side
  // waiting to counter. Holding back pays against a side coming at you.
  // Against a balanced side it is close to a straight trade.
  const atkLean = attackingStr.lean;
  const defLean = defendingStr.lean;
  const intoSpace =
    atkTactic === "counter" ? 1 + TUNE.counterVsPush * Math.max(0, defLean) : 1.0;
  const moreBodies =
    defTactic === "defensive" ? 1 + TUNE.pushVsDefensive * Math.max(0, atkLean) : 1.0;
  const absorbed =
    atkTactic === "attacking" ? 1 - TUNE.holdVsAttacking * Math.max(0, -defLean) : 1.0;

  const attackMult    = redAttack * counterPunish * pressedBack * breakDown * smothered
                        * intoSpace * moreBodies * absorbed;
  const defenseMult   = redDefence * exposed;
  // a bigger ground is a louder one: the home side attacks with more behind it
  const homeEdge = homeAttacks
    ? TUNE.homeAttack + crowd(homeStadium) * TUNE.stadiumAttack
    : 1.0;

  // ------------------------------------------------------------------ profiles
  // What each side is good at, and whether this is the match for it (chat 40).
  // Every edge is zero for a side of ordinary players, so this whole block
  // does nothing at all unless a manager has built a squad with a character.
  const deep     = defendingStr.deepness;
  const openness = 1 - deep;

  // Creation needs space to work in. Aerial power is what is left when there
  // is none -- which is why a target man is the answer to a packed defence and
  // a waste of a shirt against a high line.
  // Neither is ever worth nothing: there is always some space, and there is
  // always a set piece. `deep` decides which of the two is doing the work.
  const spaceFor  = 1 - 0.65 * deep;
  const aerialFor = 0.35 + 0.65 * deep;
  const volumeEdge =
    - attackingStr.holdCost
    + TUNE.qCreation * attackingStr.creationEdge * spaceFor
    + TUNE.qAerial * attackingStr.aerialEdge * aerialFor * TUNE.aerialToVolume
    + TUNE.qDistribution * attackingStr.distributionEdge *
      (atkTactic === "counter" ? TUNE.counterDistribution : 1);

  // The rest of a header's worth is in putting it away.
  const convertEdge =
    TUNE.qConversion * attackingStr.conversionEdge
    + TUNE.qAerial * attackingStr.aerialEdge * aerialFor * (1 - TUNE.aerialToVolume);

  // A defence is judged against what it is actually facing: a stopper against
  // a target man, a quick full-back against a winger. Facing neither, the two
  // cancel and the defence is worth exactly its rating.
  const aerialThreat = clamp(attackingStr.aerialEdge   / TUNE.threatScale, -1, 1);
  const paceThreat   = clamp(attackingStr.creationEdge / TUNE.threatScale, -1, 1);
  const defenceEdge =
      TUNE.qDuel  * defendingStr.duelEdge  * (1 + aerialThreat)
    + TUNE.qCover * defendingStr.coverEdge * (1 + paceThreat);

  // The midfield contest: what the side on the ball can do with it, against
  // how hard the other side makes it.
  const midEdge = 6 * (TUNE.qControl * attackingStr.controlEdge
                     - TUNE.qBite * defendingStr.biteEdge);

  const attackFactor  = ((attackingStr.attack + volumeEdge) * attackMult * homeEdge) / 100;
  // The midfield is a contest, not a number: a side that owns the middle
  // creates more, and one that has been outnumbered there creates less. This
  // is what lets a midfield-heavy shape trouble a front-loaded one.
  const midFactor     = (attackingStr.midfield * TUNE.midBattle
                        + defendingStr.midfield * (1 - TUNE.midBattle) * -1
                        + 50 * (1 - TUNE.midBattle)
                        + midEdge) / 100;
  const defFactor     = ((defendingStr.defense + defenceEdge) * defenseMult) / 100;
  const gkFactor      = (defendingStr.goalkeeping + TUNE.qKeeper * defendingStr.stoppingEdge) / 100;
  const shotChance    = clamp(TUNE.shotBase + attackFactor*TUNE.shotAtt + midFactor*TUNE.shotMid - defFactor*TUNE.shotDef, 0.05, TUNE.shotMax);

  if (rand() < shotChance) {
    const player = scorer(attackingTeam);
    // Offside stops the move before a shot: no shot, and no corner for anyone.
    // (The old code counted a shot and gave the defending side a corner.)
    if (rand() < 0.05 + attackingStr.offsideAdd * (0.6 + 0.8 * deep)) {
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
    // Not his rating any more but his finishing, positioning and composure --
    // which is how a poacher turns half a chance into a goal and a winger does
    // not (chat 40).
    const shooterQuality = playerQuality(player, CONVERSION) / 99;
    const onTargetChance = clamp(0.35 + shooterQuality*0.25 + convertEdge*TUNE.convertOnTarget, 0.3, 0.65);
    if (rand() < onTargetChance) {
      atkStats.shotsOnTarget++;
      if (rand() < 0.025) {
        const penGoalChance = clamp(0.72 + shooterQuality*0.1 - gkFactor*0.08, 0.6, 0.88);
        if (rand() < penGoalChance) {
          events.push({ minute, type: "penalty_goal", team: side, player: player.name, playerId: player.id ?? null, commentary: getCommentary("penalty_goal", player.name, attackingTeam.name, minute) });
          if (homeAttacks) homeGoals++; else awayGoals++;
        } else {
          events.push({ minute, type: "penalty_missed", team: side, player: player.name, commentary: getCommentary("penalty_missed", player.name, attackingTeam.name, minute) });
        }
        return { events, homeGoals, awayGoals };
      }
      const goalChance = clamp(0.25 + attackFactor*0.22 + convertEdge*TUNE.convertGoal - gkFactor*0.20 - defFactor*TUNE.goalDef, 0.08, 0.55);
      if (rand() < goalChance) {
        if (rand() < 0.03) {
          const defPool = defendingTeam.players.filter((p) => DEF_POSITIONS.includes(p.position));
          const ownPool = defPool.length > 0 ? defPool : defendingTeam.players;
          const og = pick(ownPool);
          events.push({ minute, type: "own_goal", team: side, player: og.name, commentary: getCommentary("own_goal", og.name, defendingTeam.name, minute) });
        } else {
          const provider = assister(attackingTeam, player);
          events.push({
            minute, type: "goal", team: side, player: player.name,
            assist: provider ? provider.name : null,
            // by row as well as by name, so the goal follows the man and not
            // whoever happens to share his name later (chat 59)
            playerId: player.id ?? null,
            assistId: provider ? provider.id ?? null : null,
            // the goal lines end with the minute, so the provider goes before it
            commentary: provider
              ? getCommentary("goal", player.name, attackingTeam.name, minute)
                  .replace(new RegExp(` ${minute}'$`), ` Set up by ${matchName(provider.name)}. ${minute}'`)
              : getCommentary("goal", player.name, attackingTeam.name, minute),
          });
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

  if (rand() < 0.08 + defendingStr.foulAdd) {
    const fouler   = foulCommitter(defendingTeam);
    const foulSide = (homeAttacks ? "away" : "home") as "home" | "away";
    defStats.fouls++;
    events.push({ minute, type: "foul", team: foulSide, player: fouler.name, commentary: getCommentary("foul", fouler.name, defendingTeam.name, minute) });
    if (rand() < 0.20) {
      /**
       * THE CARD SAYS WHICH MAN, NOT JUST WHICH NAME (chat 93).
       *
       * Goals have been credited by row since chat 59, after a squad
       * replaced mid-match put a goal on the wrong S. Adjei. Cards never
       * were, so a manager could only tell who was booked by remembering
       * the name from commentary -- and two men in a squad can share one.
       *
       * This is the same `playerId` the goal events already carry. Nothing
       * else changes: who gets booked, and how often, is exactly as it was.
       * lib/bookings.ts reads it back.
       */
      /**
       * TWO YELLOWS IN ONE MATCH IS A SENDING-OFF (chat 93, approved).
       *
       * The straight-red roll below is UNCHANGED: still 4%, still taken on
       * every booking, including one that is already a man's second. Taking
       * it unconditionally is what keeps the straight-red rate exactly what
       * it was -- 4% of bookings, not 4% of some smaller subset of them.
       *
       * Dismissals become more frequent, by exactly the rate at which one
       * man is booked twice in a match. Nothing has been re-tuned to hide
       * that, because nothing was approved to be re-tuned.
       *
       * ONE LABELLING CHOICE IS FLAGGED, NOT SETTLED. Where a man on a
       * booking commits a foul that ALSO rolls the straight red, this
       * records "straight" -- three matches rather than one -- on the
       * reading that the foul was itself a dismissal offence and the
       * heavier sanction should stand. The alternative is that a second
       * booking is always a second-yellow dismissal whatever the roll. It
       * affects roughly 4% of second-yellow dismissals. See
       * CARDS-AND-SUSPENSIONS.md.
       */
      /**
       * THE BOOKING'S LINE IS DRAWN WHETHER OR NOT IT IS SHOWN.
       *
       * getCommentary() picks its sentence with Math.random, so it is one
       * of the dice. Deciding the red first and only then drawing the line
       * moved that draw -- and with it every random number after it: 38 of
       * 300 matches came out differently, which sim/engine-unchanged.ts
       * caught before any of this was offered. The line is taken here, in
       * the place the old code took it, and simply not used when the card
       * turns out to be a straight red.
       */
      const booking = getCommentary("yellow_card", fouler.name, defendingTeam.name, minute);
      const second = fouler.id != null && onAYellow.has(fouler.id);
      const straight = rand() < 0.04;

      /**
       * ONE OFFENCE, ONE CARD (Ola, 18 November).
       *
       * The booking used to be pushed before this, so a STRAIGHT red also
       * showed a yellow for the very same foul: G. Afolabi was booked and
       * sent off in the 29th minute of round 13 for one challenge, his
       * season yellows went up by one, and the two cards side by side read
       * as a second-yellow dismissal -- while the ban that followed was a
       * straight red's three matches. There was no way to tell the two
       * apart on the screen.
       *
       * Now the red is decided first and the yellow is shown only when it
       * is really a booking:
       *
       *   straight red      the red alone. No yellow event, nothing added
       *                     to his season count. An EARLIER yellow from a
       *                     separate foul is untouched -- it is already in
       *                     the events and stays there.
       *   second yellow     the booking IS the second one, so the yellow is
       *                     shown and then the red: that is what makes it a
       *                     second-yellow dismissal rather than a straight one.
       *   no red            the booking alone, exactly as before.
       *
       * BOTH DICE ARE STILL THROWN, IN THE SAME ORDER -- 0.20 for the card
       * and 0.04 for the straight red -- so no other football moves. Only
       * which card events come out of this branch changes.
       *
       * Where a man already on a booking commits a foul that also rolls the
       * straight red, this still records "straight", as it always has; the
       * yellow for THAT foul is now suppressed with every other straight
       * red's. The labelling choice itself is unchanged and still flagged in
       * CARDS-AND-SUSPENSIONS.md.
       */
      if (!straight) {
        defStats.yellowCards++;
        events.push({ minute, type: "yellow_card", team: foulSide, player: fouler.name, playerId: fouler.id ?? null, commentary: booking });
        // on the list because he was booked, not because he fouled
        if (fouler.id != null) onAYellow.add(fouler.id);
      }

      if (straight || second) {
        defStats.redCards++;
        // he is off from this moment, not from the next time the match is
        // resumed: stillOn() reads this set on every following minute
        if (fouler.id != null) sentOff.add(fouler.id);
        events.push({
          minute, type: "red_card", team: foulSide, player: fouler.name,
          playerId: fouler.id ?? null,
          redKind: straight ? "straight" : "second-yellow",
          commentary: getCommentary("red_card", fouler.name, defendingTeam.name, minute),
        });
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
  /** set once a side fell below MIN_ON_PITCH; the match never resumes */
  abandoned?: Abandonment | null;
  htInjury: number;        // first-half stoppage time, once it is known (0 = not yet)
  ftInjury?: number;       // second-half stoppage time, once it is known (0 = not yet) -- chat 42
  halfTimeDone: boolean;
  /**
   * Where the last minute left the ball and who had it (chat 44). Carried
   * so a resumed match joins on to the football it was already playing,
   * instead of restarting the account from the centre circle every time a
   * manager pauses. Optional: a match saved before chat 44 resumes from
   * kick-off, which is wrong for one minute and right thereafter.
   */
  carry?: Carry;
}

export interface SimulateOptions {
  /** carry on from here instead of kicking off */
  resumeFrom?: MatchState;
  /** stop after this minute instead of playing to full time */
  stopAfter?: number;
  /** lines to add before play resumes, e.g. substitutions */
  announce?: MatchEvent[];
  /**
   * WRITE FOOTBALL FOR THE EMPTY MINUTES (chat 45), off unless asked.
   *
   * narrateIdle fills the 38% of minutes simulateMinute leaves empty, so
   * the ball is not left sitting still while the clock runs. It is off by
   * default and stays off: a controlled trial on one fixture, not a change
   * to every match in the league. The caller decides, from
   * BACKGROUND_FOOTBALL_MATCHES.
   *
   * It cannot alter a result. simulateMinute has already returned -- and
   * returned nothing -- before this is consulted, and narrateIdle may not
   * emit a shot, goal, card or foul. Measured over sim/baseline.ts: goals,
   * draws, home wins and shots are identical with it on and off.
   */
  backgroundFootball?: boolean;
}

export function simulateMatch(
  homeTeam: Team,
  awayTeam: Team,
  options: SimulateOptions = {},
): MatchResult & { state: MatchState } {
  const resume = options.resumeFrom;
  const homeStr = calcStrength(homeTeam);
  const awayStr = calcStrength(awayTeam);
  const homePossessionBase = calcPossession(
    homeStr, awayStr, homeTeam.tactic, awayTeam.tactic, homeTeam.stadium,
  );

  // Possession is recalculated from the current tactics, but everything else
  // (shots, cards, corners) carries on from where the match had got to.
  const homeStats: TeamStats = resume
    ? { ...resume.stats.home, possession: homePossessionBase }
    : { shots:0, shotsOnTarget:0, possession:homePossessionBase, fouls:0, yellowCards:0, redCards:0, corners:0 };
  const awayStats: TeamStats = resume
    ? { ...resume.stats.away, possession: 100 - homePossessionBase }
    : { shots:0, shotsOnTarget:0, possession:100-homePossessionBase, fouls:0, yellowCards:0, redCards:0, corners:0 };

  /**
   * THE ACCOUNT OF THE MATCH (chat 44).
   *
   * Laid out once: the line-ups do not move between minutes, and when a
   * substitution changes one the live code calls simulateMatch again with
   * the new Team, which rebuilds this.
   *
   * `carry` is what joins one minute to the next -- where the ball was left
   * and who had it. It rides in MatchState so that a resumed match picks up
   * exactly where it stopped rather than inventing a fresh kick-off every
   * time a manager pauses.
   */
  /**
   * AND THE ACCOUNT LOSES HIM AS WELL (Ola, 18 November).
   *
   * stillOn() has kept a dismissed man out of every DECISION since chat 93
   * -- he cannot be booked, score, or give a foul away. The account was
   * built from the full sides all the same, so he kept passing and carrying
   * the ball in the move the commentary describes, and kept his place in
   * the lay-out the pitch draws. In round 13 G. Afolabi was sent off in the
   * 29th minute and was still being passed to in the 92nd.
   *
   * The set below is the dismissed men as THE ACCOUNT has reached them,
   * which is not the same as sentOff: it grows only as each red card is
   * narrated, so a man sent off in the 50th minute is still on the pitch
   * for the 49th even though the engine has already played both. That is
   * what keeps a card from showing itself early on a screen whose clock has
   * not reached it -- the live code generates minutes ahead of what it
   * reveals.
   *
   * He is still in his OWN dismissal: the red card is narrated before he is
   * added, so the foul that sent him off is still his.
   */
  const gone = new Set<string>(
    (resume ? resume.events : [])
      .filter((e) => e.type === "red_card" && e.playerId)
      .map((e) => e.playerId as string),
  );
  const laid = () => layOutBoth(stillOn(homeTeam, gone), stillOn(awayTeam, gone));
  let men = laid();
  let carry: Carry = resume?.carry ?? KICK_OFF;

  /**
   * Narrate one event and advance the carry. Called AFTER the outcome is
   * decided and never before, so no draw in here can reach the dice that
   * decided it -- narrate() uses its own seeded generator and never touches
   * Math.random. The commentary is then rewritten from the account, so the
   * line and the pitch describe the same football.
   */
  const account = (ev: MatchEvent) => {
    if (ev.team === null) return;   // atmosphere and whistles have no football in them
    const seq = narrate(ev, stillOn(homeTeam, gone), stillOn(awayTeam, gone), men, carry);
    ev.sequence = seq;
    ev.commentary = describe(ev, seq, ev.team === 'home' ? homeTeam.name : awayTeam.name);
    carry = { ball: seq.ball, possession: seq.possession, dead: seq.dead };
    // after his own red card, and not before it
    if (ev.type === "red_card" && ev.playerId && !gone.has(ev.playerId)) {
      gone.add(ev.playerId);
      men = laid();
    }
  };

  const allEvents: MatchEvent[] = resume ? [...resume.events] : [];

  /**
   * WHO IS ALREADY ON A YELLOW (chat 93).
   *
   * Built from the match as it stands, so a side resuming after a pause
   * carries its bookings with it: a man booked in the 20th minute is still
   * a booking away from a sending-off in the 70th, across any number of
   * pauses, substitutions and reconnections.
   */
  const onAYellow = new Set<string>(
    allEvents
      .filter((e) => e.type === "yellow_card" && e.playerId)
      .map((e) => e.playerId as string),
  );

  /** and everyone already sent off, read back the same way */
  const sentOff = new Set<string>(
    allEvents
      .filter((e) => e.type === "red_card" && e.playerId)
      .map((e) => e.playerId as string),
  );

  let homeScore = resume ? resume.homeScore : 0;
  let awayScore = resume ? resume.awayScore : 0;
  /**
   * HOW MANY MEN EACH SIDE HAS ON THE PITCH (chat 60).
   *
   * The team sheet it put out, less anyone sent off. Substitutions do not
   * come into it: a substitute REPLACES a man, so a side that started with
   * nine still has nine after two of them -- which is football, and is also
   * why a short eleven cannot be patched from the bench once the whistle
   * has gone. It has to be fixed on the squad page beforehand.
   *
   * Read fresh each minute, because red cards accumulate as the match runs
   * and the live code re-enters this with the stats it has so far.
   */
  const menOn = (team: Team, stats: TeamStats) =>
    Math.max(0, team.players.length - stats.redCards);
  const atmosphereMinutes = new Set([12,25,38,55,68,78]);

  /**
   * ABANDONMENT (chat 60). Checked before each minute and once more after
   * it, because the sending-off that empties a side happens inside a minute
   * and the next one must not be played with six men. Once set, every
   * remaining minute is skipped and the score stands as it was.
   */
  let abandoned: Abandonment | null = resume?.abandoned ?? null;
  const checkMen = (minute: number) => {
    if (!ENFORCE_SHORT_SIDES) return false;
    if (abandoned) return true;
    const h = menOn(homeTeam, homeStats);
    const a = menOn(awayTeam, awayStats);
    if (h >= MIN_ON_PITCH && a >= MIN_ON_PITCH) return false;
    abandoned = {
      minute,
      side: h < MIN_ON_PITCH && a < MIN_ON_PITCH ? "both" : h < MIN_ON_PITCH ? "home" : "away",
      men: { home: h, away: a },
    };
    return true;
  };

  function runMinutes(from: number, to: number) {
    for (let m = from; m <= to; m++) {
      if (stopAt !== null && m > stopAt) return;
      if (checkMen(m)) return;
      const { events } = simulateMinute(m, homeTeam, awayTeam, homeStr, awayStr, homePossessionBase, homeStats, awayStats, menOn(homeTeam, homeStats), menOn(awayTeam, awayStats), onAYellow, sentOff);
      for (const ev of events) {
        account(ev);
        allEvents.push(ev);
        if (ev.type === "goal" || ev.type === "own_goal" || ev.type === "penalty_goal") {
          if (ev.team === "home") homeScore++; else awayScore++;
          /**
           * AND THE GAME RESTARTS FROM THE CENTRE (chat 45).
           *
           * A goal leaves carry exactly right -- the centre spot, dead,
           * the conceding side -- and narrateIdle turns that into the
           * kick-off it describes. The trouble was relying on the next
           * minute happening to be empty so that filler picked it up.
           * Measured over three seeds played minute by minute: of 14
           * goals only 4 were followed by a centre restart. The other 10
           * were followed by a REAL event, and narrate() opened those
           * with a restart of its own -- (43.1, 34.0), (55.7, 45.6), and
           * often the side that had just scored taking it.
           *
           * Suppressing the minute after a goal made that worse, not
           * better: it removed the one case that worked. So the kick-off
           * is written here instead, against the goal itself, and no
           * longer depends on what the next minute holds.
           */
          if (options.backgroundFootball) {
            const koSeq = narrateIdle(m, homeTeam, awayTeam, men, carry);
            allEvents.push({
              minute: m, type: "idle", team: null, player: null,
              commentary: "", filler: true, sequence: koSeq,
            });
            carry = { ball: koSeq.ball, possession: koSeq.possession, dead: koSeq.dead };
          }
        }
      }
      if (atmosphereMinutes.has(m) && events.length === 0) {
        allEvents.push({ minute: m, type: "foul", team: null, player: null, commentary: `${m}' — ${getAtmosphereSnippet()}` });
      }
      /**
       * FOOTBALL FOR A MINUTE IN WHICH NOTHING HAPPENED (chat 45).
       *
       * Measured across six completed matches: 218 of 569 minutes produce
       * no event at all, about 36 a match. The renderer can only animate
       * what narrative.ts writes, so for those minutes the ball sat still
       * while the clock ran -- Ola, watching his phone: "the ball remains
       * stationary while players move around it."
       *
       * One match minute is four real seconds, so one idle passage per
       * empty minute fills the clock exactly.
       *
       * IT DECIDES NOTHING. narrateIdle cannot emit a shot, goal, card or
       * foul, never puts the ball in a box, and no statistic is touched
       * here -- simulateMinute has already returned, and it returned
       * nothing. The event carries team null so stage2Pilot's
       * needsAccount() ignores it, and `filler` keeps it out of the
       * commentary column entirely. It exists for the pitch and for
       * nothing else.
       *
       * It threads `carry` like any other passage, which is what makes the
       * next real event start exactly where this one left the ball.
       */
      if (events.length === 0 && options.backgroundFootball) {
        const seq = narrateIdle(m, homeTeam, awayTeam, men, carry);
        allEvents.push({
          minute: m, type: "idle", team: null, player: null,
          commentary: "", filler: true, sequence: seq,
        });
        carry = { ball: seq.ball, possession: seq.possession, dead: seq.dead };
      }
      lastPlayed = m;
      // a sending-off inside this minute may have emptied a side; the next
      // minute must not be played before that is noticed
      if (checkMen(m)) return;
    }
  }

  const stopAt = options.stopAfter ?? null;

  // a match that has already reached full time is never played again
  const already = allEvents.some((e) => e.type === "full_time");
  let lastPlayed = resume ? resume.fromMinute - 1 : 0;
  let htInjury = resume ? resume.htInjury : 0;
  let ftInjury = resume ? (resume.ftInjury ?? 0) : 0;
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
      events: allEvents, stats: { home: homeStats, away: awayStats }, abandoned,
      state: { fromMinute: 999, events: allEvents, homeScore, awayScore,
               stats: { home: homeStats, away: awayStats }, htInjury, ftInjury, halfTimeDone, carry, abandoned },
    };
  }

  if (!halfTimeDone) {
    runMinutes(start, 45);
    if (htInjury === 0 && (stopAt === null || stopAt > 45)) htInjury = randInt(1, 4);
    if (htInjury > 0) {
      runMinutes(Math.max(start, 46), 45 + htInjury);
      if (!abandoned && (stopAt === null || stopAt >= 45 + htInjury)) {
        allEvents.push({ minute: 45+htInjury, type:"half_time", team:null, player:null, commentary: getCommentary("half_time", null, "", 45+htInjury) });
        /**
         * THE SECOND HALF KICKS OFF (chat 45).
         *
         * half_time carries team null, so account() returns before it
         * reaches narrate() and `carry` was never touched -- the ball
         * stayed wherever the 48th minute left it, alive, and the second
         * half simply carried on from there. Ola: "Don't continue play
         * from where the first half ended."
         *
         * It was always wrong; it was invisible while the minutes around
         * the whistle were empty, and background football made it plain
         * by giving the 49th minute football that resumed mid-move.
         *
         * So the ball goes back to the centre spot, dead, and the side
         * that did NOT kick off the first half restarts -- which is what
         * the laws say and what KICK_OFF already encodes for the first.
         */
        carry = {
          ball: { x: PITCH_X / 2, y: PITCH_Y / 2 },
          possession: KICK_OFF.possession === 'home' ? 'away' : 'home',
          dead: true,
        };
        /**
         * AND THE KICK-OFF IS WRITTEN, not left to whatever the 49th
         * minute happens to hold.
         *
         * Resetting the carry alone was not enough. If the first event of
         * the second half is a real one, narrate() opens it with a
         * restart of its OWN choosing -- placed where that event wants it
         * and taken by that event's side -- so seed 23 restarted at
         * (55.7, 22.4) with the wrong team. The reset fixed the ball and
         * narrate moved it again.
         *
         * An explicit passage settles it: the centre spot, the side that
         * did not start the first half, and the real event that follows
         * then carries on from there like any other.
         */
        if (options.backgroundFootball) {
          const koMinute = 46 + htInjury;
          const koSeq = narrateIdle(koMinute, homeTeam, awayTeam, men, carry);
          allEvents.push({
            minute: koMinute, type: "idle", team: null, player: null,
            commentary: "", filler: true, sequence: koSeq,
          });
          carry = { ball: koSeq.ball, possession: koSeq.possession, dead: koSeq.dead };
        }
        halfTimeDone = true;
      }
    }
  }

  if (halfTimeDone) {
    // BOTH HALVES GET A FULL 45 (chat 40). The second half used to finish at
    // minute 90 however long the first half's stoppage had been, so four added
    // minutes before the break left a second half of only 41 -- and on the
    // phone the clock read 49, then 50, never 45+4 and 46.
    const secondHalfEnd = 90 + htInjury;
    runMinutes(Math.max(start, 46 + htInjury), secondHalfEnd);
    // Stoppage time. A pause during it must not restart the clock, so carry on
    // from wherever the match had got to.
    if (lastPlayed >= secondHalfEnd && (stopAt === null || stopAt > secondHalfEnd)) {
      const ftFrom = Math.max(secondHalfEnd + 1, lastPlayed + 1);
      // Decided ONCE (chat 42). It used to be re-rolled every time the match
      // resumed during stoppage, so a match resumed there ended early.
      if (ftInjury === 0) ftInjury = randInt(2, 6);
      ftInjury = Math.max(ftInjury, ftFrom - secondHalfEnd);
      const ends = secondHalfEnd + ftInjury;
      runMinutes(ftFrom, ends);
      // an abandoned match has no full time: the referee ended it early,
      // and a full_time event here would make it look like a played result
      if (!abandoned && (stopAt === null || stopAt >= ends)) {
        allEvents.push({ minute: ends, type:"full_time", team:null, player:null, commentary: getCommentary("full_time", null, "", ends) });
        lastPlayed = ends;
      }
    }
  }

  const finished = allEvents.some((e) => e.type === "full_time");
  const winner: "home"|"away"|"draw" = homeScore > awayScore ? "home" : awayScore > homeScore ? "away" : "draw";

  return {
    homeTeam: homeTeam.name, awayTeam: awayTeam.name, homeScore, awayScore, winner,
    events: allEvents, stats: { home: homeStats, away: awayStats }, abandoned,
    state: {
      // an abandoned match is over: it must never resume
      fromMinute: finished || abandoned ? 999 : lastPlayed + 1,
      events: allEvents, homeScore, awayScore,
      stats: { home: homeStats, away: awayStats },
      htInjury, ftInjury, halfTimeDone, carry, abandoned,
    },
  };
}
