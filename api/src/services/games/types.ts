import type { Choice, RankedPlayer, RankedTeam, Team } from "../../game/engine.js";
import type { GameStateName, GameStateRepository, LiveGame, Screen } from "../../repositories/gameState.js";
import type { GameRepository } from "../../repositories/games.js";
import type { QuizRepository } from "../../repositories/quizzes.js";

export type GameMode = "classic" | "team" | "tournament";

export interface CreateGameOptions {
  mode?: GameMode;
  teamCount?: number;
}

export interface CreatedGame {
  id: string;
  pin: string;
  quizId: string;
  title: string;
  totalQuestions: number;
  state: LiveGame["state"];
  mode: GameMode;
  teams: Team[];
}

export interface LobbySnapshot {
  count: number;
  players: { playerId: string; nickname: string; teamId: string | null }[];
  teams: Team[];
}

export interface JoinedPlayer {
  playerId: string;
  playerToken: string;
  nickname: string;
  team: Team | null;
}

export type EmissionTarget = { kind: "game" } | { kind: "host" } | { kind: "player"; playerId: string };

export interface Emission {
  to: EmissionTarget;
  event: string;
  payload: unknown;
}

export interface HostView {
  game: CreatedGame;
  lobby: LobbySnapshot;
  screen: Screen | null;
  progress: { questionId: string; answered: number; total: number } | null;
  serverTime: number;
}

export interface PlayerAnswerResult {
  questionId: string;
  correct: boolean;
  points: number;
  streak: number;
  total: number;
  rank: number | null;
  totalPlayers: number;
  team: { name: string; position: number; rank: number; score: number } | null;
  eliminated: boolean;
  survivors: number | null;
}

export interface PlayerSnapshot {
  nickname: string;
  team: Team | null;
  state: GameStateName;
  totalQuestions: number;
  screen: Screen | null;
  answered: boolean;
  result: PlayerAnswerResult | null;
  score: number;
  rank: number | null;
  totalPlayers: number;
  streak: number;
  eliminated: boolean;
  survivors: number | null;
  serverTime: number;
  lobby: LobbySnapshot;
}

export interface TimerEmissions {
  pin: string;
  emissions: Emission[];
}

export type CloseReason = "all-answered" | "skipped" | "timeout";
export type PauseReason = "host" | "host-disconnected";

export interface StoredAnswer {
  choice: Choice | null;
  answeredAt?: number;
  responseMs?: number;
  correct?: boolean;
  points?: number;
  streak?: number;
}

export interface Standings {
  ranked: RankedPlayer[];
  teams: RankedTeam[] | null;
  survivors: number | null;
}

export interface GameServiceDeps {
  games: GameRepository;
  liveGames: GameStateRepository;
  quizzes: QuizRepository;
  jwtSecret: string;
}
