/**
 * Club Empire — match engine (types)
 *
 * Moved into the app in chat 39 from the separate club-empire-engine repo
 * (Render), so matches play instantly next to the database. Changes since:
 * offside bug fixed, tuning (see TUNE in match-engine.ts), two new kinds of
 * moment ('attack' build-up play and 'tackle'), and the ability to play a
 * match in pieces so managers can make changes during it (MatchState).
 */

export type Position = "GK"|"CB"|"LB"|"RB"|"LWB"|"RWB"|"CDM"|"CM"|"CAM"|"LM"|"RM"|"LW"|"RW"|"ST"|"CF";
export type Tactic = "attacking"|"balanced"|"defensive"|"counter";

export interface Player { name: string; position: Position; rating: number; }
export interface Team { name: string; formation: string; tactic: Tactic; players: Player[]; }
export interface MatchInput { homeTeam: Team; awayTeam: Team; }

export type EventType = "goal"|"own_goal"|"shot_saved"|"shot_missed"|"shot_blocked"|"yellow_card"|"red_card"|"foul"|"offside"|"corner"|"penalty_missed"|"penalty_goal"|"substitution"|"kickoff"|"half_time"|"full_time"|"attack"|"tackle";

export interface MatchEvent { minute: number; type: EventType; team: "home"|"away"|null; player: string|null; commentary: string; }
export interface TeamStats { shots: number; shotsOnTarget: number; possession: number; fouls: number; yellowCards: number; redCards: number; corners: number; }
export interface MatchResult { homeTeam: string; awayTeam: string; homeScore: number; awayScore: number; winner: "home"|"away"|"draw"; events: MatchEvent[]; stats: { home: TeamStats; away: TeamStats; }; }
