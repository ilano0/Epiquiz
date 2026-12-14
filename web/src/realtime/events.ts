import type { QuestionType } from "../api/quizzes";

export interface PublicOption {
  index: number;
  text: string;
  media: string | null;
}

export interface PublicQuestion {
  questionId: string;
  index: number;
  total: number;
  type: QuestionType;
  text: string;
  media: string | null;
  options: PublicOption[];
  durationMs: number;
  startsAt: number;
  endsAt: number;
  serverTime: number;
}

export interface AnswerCount {
  questionId: string;
  answered: number;
  total: number;
}

export interface Reveal {
  questionId: string;
  correct: number[];
  accepted?: string[];
  distribution: Record<string, number>;
  answered: number;
  total: number;
  tournament?: { eliminated: string[]; survivors: number; ended: boolean };
}

export interface Team {
  id: string;
  name: string;
  position: number;
}

export interface RankedPlayer {
  rank: number;
  playerId: string;
  nickname: string;
  score: number;
  teamId: string | null;
  eliminated: boolean;
}

export interface RankedTeam {
  rank: number;
  teamId: string;
  name: string;
  position: number;
  score: number;
  members: number;
}

export interface AnswerResult {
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

export interface Leaderboard {
  top: RankedPlayer[];
  teams?: RankedTeam[];
  survivors?: number;
}

export interface Finished {
  ranking: RankedPlayer[];
  podium: RankedPlayer[];
  teams?: RankedTeam[];
}

export interface Paused {
  reason: "host" | "host-disconnected";
  remainingMs: number;
}

export interface Resumed {
  endsAt: number;
  serverTime: number;
}

export interface PlayerSnapshot {
  nickname: string;
  team: Team | null;
  state: string;
  totalQuestions: number;
  screen: Screen | null;
  answered: boolean;
  result: AnswerResult | null;
  score: number;
  rank: number | null;
  totalPlayers: number;
  streak: number;
  eliminated: boolean;
  survivors: number | null;
  serverTime: number;
}

export interface Screen {
  event: string;
  payload: unknown;
  question?: PublicQuestion;
}
