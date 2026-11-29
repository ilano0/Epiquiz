import { request } from "./client";

export type GameState = "LOBBY" | "QUESTION" | "REVEAL" | "LEADERBOARD" | "PAUSED" | "FINISHED";

export interface HostGame {
  id: string;
  pin: string;
  quizId: string;
  title: string;
  totalQuestions: number;
  state: GameState;
}

export async function createGame(quizId: string): Promise<HostGame> {
  return (await request<{ game: HostGame }>("/games", { method: "POST", body: { quizId } })).game;
}

export async function checkPin(pin: string): Promise<{ pin: string; state: GameState }> {
  return (await request<{ game: { pin: string; state: GameState } }>(`/games/pin/${pin}`)).game;
}
