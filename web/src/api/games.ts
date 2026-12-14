import type { Team } from "../realtime/events";
import { request } from "./client";

export type GameState = "LOBBY" | "QUESTION" | "REVEAL" | "LEADERBOARD" | "PAUSED" | "FINISHED";

export type GameMode = "classic" | "team" | "tournament";

export const GAME_MODE_LABELS: Record<GameMode, string> = {
  classic: "Classique",
  team: "Équipes",
  tournament: "Tournoi",
};

export interface HostGame {
  id: string;
  pin: string;
  quizId: string;
  title: string;
  totalQuestions: number;
  state: GameState;
  mode: GameMode;
  teams: Team[];
}

export async function createGame(quizId: string, mode: GameMode = "classic", teamCount = 2): Promise<HostGame> {
  return (await request<{ game: HostGame }>("/games", { method: "POST", body: { quizId, mode, teamCount } })).game;
}

export interface HistoryItem {
  id: string;
  title: string;
  mode: GameMode;
  pin: string;
  startedAt: string | null;
  finishedAt: string;
  playerCount: number;
  questionCount: number;
  averageScore: number;
}

export interface QuestionReport {
  position: number;
  text: string;
  type: "single" | "multiple" | "true_false" | "text";
  points: number;
  options: { text: string; isCorrect: boolean }[];
  answered: number;
  correct: number;
  correctRate: number;
  averageResponseMs: number | null;
  distribution: Record<string, number>;
}

export interface PlayerLine {
  id: string;
  nickname: string;
  teamName: string | null;
  rank: number;
  score: number;
  answered: number;
  correct: number;
  averageResponseMs: number | null;
}

export interface GameReport {
  game: HistoryItem & { correctRate: number };
  teams: { rank: number; teamId: string; name: string; score: number; members: number }[];
  questions: QuestionReport[];
  players: PlayerLine[];
}

export interface PlayerQuestionLine {
  position: number;
  text: string;
  answered: boolean;
  choice: string | null;
  correctAnswer: string;
  correct: boolean;
  responseMs: number | null;
  points: number;
  streak: number;
}

export interface PlayerReport {
  game: { id: string; title: string; mode: GameMode };
  player: { id: string; nickname: string; teamName: string | null; rank: number; score: number; totalPlayers: number };
  questions: PlayerQuestionLine[];
}

export async function listHistory(): Promise<HistoryItem[]> {
  return (await request<{ games: HistoryItem[] }>("/games/history")).games;
}

export async function getGameReport(gameId: string): Promise<GameReport> {
  return (await request<{ report: GameReport }>(`/games/${gameId}/report`)).report;
}

export async function getPlayerReport(gameId: string, playerId: string): Promise<PlayerReport> {
  return (await request<{ report: PlayerReport }>(`/games/${gameId}/players/${playerId}/report`)).report;
}

export function exportUrl(gameId: string): string {
  return `/api/games/${gameId}/export.csv`;
}

export async function checkPin(pin: string): Promise<{ pin: string; state: GameState }> {
  return (await request<{ game: { pin: string; state: GameState } }>(`/games/pin/${pin}`)).game;
}
