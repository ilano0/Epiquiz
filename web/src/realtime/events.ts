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
}

export interface RankedPlayer {
  rank: number;
  playerId: string;
  nickname: string;
  score: number;
}

export interface AnswerResult {
  questionId: string;
  correct: boolean;
  points: number;
  streak: number;
  total: number;
  rank: number | null;
  totalPlayers: number;
}

export interface Leaderboard {
  top: RankedPlayer[];
}

export interface Finished {
  ranking: RankedPlayer[];
  podium: RankedPlayer[];
}

export interface Screen {
  event: string;
  payload: unknown;
  question?: PublicQuestion;
}
