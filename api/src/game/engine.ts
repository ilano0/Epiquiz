import type { Question } from "../repositories/quizzes.js";

export type QuestionSnapshot = Question;

export type Choice = number[] | string;

export const MAX_TEXT_ANSWER_LENGTH = 200;
export const TOP_SIZE = 5;
export const PODIUM_SIZE = 3;

export interface PublicOption {
  index: number;
  text: string;
  media: string | null;
}

export interface PublicQuestion {
  questionId: string;
  index: number;
  total: number;
  type: QuestionSnapshot["type"];
  text: string;
  media: string | null;
  options: PublicOption[];
  durationMs: number;
  startsAt: number;
  endsAt: number;
  serverTime: number;
}

export interface RankedPlayer {
  rank: number;
  playerId: string;
  nickname: string;
  score: number;
  teamId: string | null;
  eliminated: boolean;
}

export function mediaUrl(key: string | null): string | null {
  return key ? `/media/${key}` : null;
}

export function toPublicQuestion(
  snapshot: QuestionSnapshot,
  index: number,
  total: number,
  startsAt: number,
  now: number,
): PublicQuestion {
  const durationMs = snapshot.durationS * 1000;
  return {
    questionId: snapshot.id,
    index,
    total,
    type: snapshot.type,
    text: snapshot.text,
    media: mediaUrl(snapshot.mediaKey),
    options:
      snapshot.type === "text"
        ? []
        : snapshot.options.map((option, optionIndex) => ({
            index: optionIndex,
            text: option.text,
            media: mediaUrl(option.mediaKey),
          })),
    durationMs,
    startsAt,
    endsAt: startsAt + durationMs,
    serverTime: now,
  };
}

export function choiceOptionCount(snapshot: QuestionSnapshot): number {
  return snapshot.type === "text" ? 0 : snapshot.options.length;
}

export function isChoiceValid(type: QuestionSnapshot["type"], optionCount: number, choice: unknown): choice is Choice {
  if (type === "text") {
    return typeof choice === "string" && choice.trim().length > 0 && choice.length <= MAX_TEXT_ANSWER_LENGTH;
  }
  if (!Array.isArray(choice) || choice.length === 0 || choice.length > optionCount) {
    return false;
  }
  if (!choice.every((value) => Number.isInteger(value) && value >= 0 && value < optionCount)) {
    return false;
  }
  if (new Set(choice).size !== choice.length) {
    return false;
  }
  return type === "multiple" || choice.length === 1;
}

export function normalizeTextAnswer(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function correctIndices(snapshot: QuestionSnapshot): number[] {
  if (snapshot.type === "text") {
    return [];
  }
  return snapshot.options.flatMap((option, index) => (option.isCorrect ? [index] : []));
}

export function isAnswerCorrect(snapshot: QuestionSnapshot, choice: Choice): boolean {
  if (snapshot.type === "text") {
    if (typeof choice !== "string") return false;
    const given = normalizeTextAnswer(choice);
    return snapshot.options.some((option) => normalizeTextAnswer(option.text) === given);
  }
  if (!Array.isArray(choice)) return false;
  const expected = correctIndices(snapshot);
  return choice.length === expected.length && choice.every((index) => expected.includes(index));
}

export const SCORE_MIN_SPEED_FACTOR = 0.5;
export const STREAK_BONUS = 50;
export const STREAK_BONUS_CAP = 5;

export function scoreAnswer(
  snapshot: QuestionSnapshot,
  correct: boolean,
  responseMs: number,
  previousStreak: number,
): number {
  if (!correct) return 0;
  const durationMs = Math.max(snapshot.durationS * 1000, 1);
  const elapsed = Math.min(Math.max(responseMs, 0), durationMs) / durationMs;
  const speed = SCORE_MIN_SPEED_FACTOR + (1 - SCORE_MIN_SPEED_FACTOR) * (1 - elapsed);
  return Math.round(snapshot.points * speed) + Math.min(Math.max(previousStreak, 0), STREAK_BONUS_CAP) * STREAK_BONUS;
}

export const TEAM_NAMES = ["Rouge", "Bleue", "Verte", "Jaune", "Orange", "Violette"] as const;
export const MIN_TEAMS = 2;
export const MAX_TEAMS = TEAM_NAMES.length;

export interface Team {
  id: string;
  name: string;
  position: number;
}

export interface RankedTeam {
  rank: number;
  teamId: string;
  name: string;
  position: number;
  score: number;
  members: number;
}

export function rankTeams(
  teams: Team[],
  players: { teamId: string | null; score: number }[],
): RankedTeam[] {
  const stats = teams
    .map((team) => {
      const members = players.filter((player) => player.teamId === team.id);
      const total = members.reduce((sum, member) => sum + member.score, 0);
      return {
        teamId: team.id,
        name: team.name,
        position: team.position,
        members: members.length,
        score: members.length === 0 ? 0 : Math.round(total / members.length),
      };
    })
    .filter((team) => team.members > 0)
    .sort((a, b) => b.score - a.score || a.position - b.position);
  let previousScore: number | null = null;
  let previousRank = 0;
  return stats.map((team, position) => {
    const rank = team.score === previousScore ? previousRank : position + 1;
    previousScore = team.score;
    previousRank = rank;
    return { rank, ...team };
  });
}

export function distribution(snapshot: QuestionSnapshot, choices: Choice[]): Record<string, number> {
  if (snapshot.type === "text") {
    const correct = choices.filter((choice) => isAnswerCorrect(snapshot, choice)).length;
    return { correct, incorrect: choices.length - correct };
  }
  const counts: Record<string, number> = {};
  snapshot.options.forEach((_option, index) => {
    counts[String(index)] = 0;
  });
  for (const choice of choices) {
    if (!Array.isArray(choice)) continue;
    for (const index of choice) {
      const key = String(index);
      if (key in counts) counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
}

export function rankPlayers(
  players: { playerId: string; nickname: string; score: number; joinedAt: number; teamId?: string | null }[],
): RankedPlayer[] {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  let previousScore: number | null = null;
  let previousRank = 0;
  return sorted.map((player, position) => {
    const rank = player.score === previousScore ? previousRank : position + 1;
    previousScore = player.score;
    previousRank = rank;
    return {
      rank,
      playerId: player.playerId,
      nickname: player.nickname,
      score: player.score,
      teamId: player.teamId ?? null,
      eliminated: false,
    };
  });
}

export interface TournamentPlayer {
  playerId: string;
  nickname: string;
  score: number;
  joinedAt: number;
  eliminatedAt: number | null;
  lastResponseMs: number | null;
}

export function rankTournament(players: TournamentPlayer[], finalRound: boolean): RankedPlayer[] {
  const sorted = [...players].sort((a, b) => {
    if ((a.eliminatedAt === null) !== (b.eliminatedAt === null)) {
      return a.eliminatedAt === null ? -1 : 1;
    }
    if (a.eliminatedAt !== null && b.eliminatedAt !== null && a.eliminatedAt !== b.eliminatedAt) {
      return b.eliminatedAt - a.eliminatedAt;
    }
    if (finalRound && a.eliminatedAt === null) {
      const speedA = a.lastResponseMs ?? Number.POSITIVE_INFINITY;
      const speedB = b.lastResponseMs ?? Number.POSITIVE_INFINITY;
      if (speedA !== speedB) return speedA < speedB ? -1 : 1;
    }
    return b.score - a.score || a.joinedAt - b.joinedAt;
  });
  return sorted.map((player, position) => ({
    rank: position + 1,
    playerId: player.playerId,
    nickname: player.nickname,
    score: player.score,
    teamId: null,
    eliminated: player.eliminatedAt !== null,
  }));
}
