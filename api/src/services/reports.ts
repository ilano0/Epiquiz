import { distribution, rankTeams, type Choice, type RankedTeam } from "../game/engine.js";
import type { ReportAnswer, ReportRepository } from "../repositories/reports.js";
import type { Question } from "../repositories/quizzes.js";
import { NotFoundError } from "./quizzes.js";

export interface QuestionReport {
  position: number;
  text: string;
  type: Question["type"];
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
  game: {
    id: string;
    title: string;
    mode: string;
    pin: string;
    startedAt: Date | null;
    finishedAt: Date;
    playerCount: number;
    questionCount: number;
    averageScore: number;
    correctRate: number;
  };
  teams: RankedTeam[];
  questions: QuestionReport[];
  players: PlayerLine[];
}

export interface PlayerQuestionLine {
  position: number;
  text: string;
  type: Question["type"];
  answered: boolean;
  choice: string | null;
  correctAnswer: string;
  correct: boolean;
  responseMs: number | null;
  points: number;
  streak: number;
}

export interface PlayerReport {
  game: { id: string; title: string; mode: string };
  player: { id: string; nickname: string; teamName: string | null; rank: number; score: number; totalPlayers: number };
  questions: PlayerQuestionLine[];
}

const CSV_HEADER = [
  "Rang",
  "Pseudo",
  "Équipe",
  "Score",
  "Question",
  "Intitulé",
  "Réponse",
  "Correct",
  "Temps (ms)",
  "Points",
  "Série",
];

function average(values: number[]): number | null {
  return values.length === 0 ? null : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function displayChoice(question: Question, choice: Choice): string {
  if (typeof choice === "string") return choice;
  return choice.map((index) => question.options[index]?.text ?? "").join(", ");
}

function displayCorrect(question: Question): string {
  return question.options
    .filter((option) => question.type === "text" || option.isCorrect)
    .map((option) => option.text)
    .join(", ");
}

export function csvCell(value: string | number | boolean): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function createReportService(reports: ReportRepository) {
  async function load(hostId: string, gameId: string) {
    const game = await reports.getFinished(gameId, hostId);
    if (!game) {
      throw new NotFoundError();
    }
    const [teams, players, questions, answers] = await Promise.all([
      reports.getTeams(gameId),
      reports.getPlayers(gameId),
      reports.getQuestions(gameId),
      reports.getAnswers(gameId),
    ]);
    return { game, teams, players, questions, answers };
  }

  return {
    async history(hostId: string) {
      return reports.listFinished(hostId);
    },

    async gameReport(hostId: string, gameId: string): Promise<GameReport> {
      const { game, teams, players, questions, answers } = await load(hostId, gameId);
      const teamName = new Map(teams.map((team) => [team.id, team.name]));
      const questionReports: QuestionReport[] = questions.map(({ position, snapshot }) => {
        const given = answers.filter((answer) => answer.position === position);
        const correct = given.filter((answer) => answer.isCorrect).length;
        return {
          position,
          text: snapshot.text,
          type: snapshot.type,
          points: snapshot.points,
          options: snapshot.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
          answered: given.length,
          correct,
          correctRate: players.length === 0 ? 0 : correct / players.length,
          averageResponseMs: average(given.map((answer) => answer.responseMs)),
          distribution: distribution(
            snapshot,
            given.map((answer) => answer.choice),
          ),
        };
      });
      const lines: PlayerLine[] = players.map((player) => {
        const given = answers.filter((answer) => answer.playerId === player.id);
        return {
          id: player.id,
          nickname: player.nickname,
          teamName: player.teamId ? (teamName.get(player.teamId) ?? null) : null,
          rank: player.rank,
          score: player.score,
          answered: given.length,
          correct: given.filter((answer) => answer.isCorrect).length,
          averageResponseMs: average(given.map((answer) => answer.responseMs)),
        };
      });
      const totalCorrect = answers.filter((answer) => answer.isCorrect).length;
      const possible = players.length * questions.length;
      return {
        game: {
          ...game,
          playerCount: players.length,
          questionCount: questions.length,
          averageScore: average(players.map((player) => player.score)) ?? 0,
          correctRate: possible === 0 ? 0 : totalCorrect / possible,
        },
        teams: rankTeams(
          teams.map((team, position) => ({ id: team.id, name: team.name, position })),
          players.map((player) => ({ teamId: player.teamId, score: player.score })),
        ),
        questions: questionReports,
        players: lines,
      };
    },

    async playerReport(hostId: string, gameId: string, playerId: string): Promise<PlayerReport> {
      const { game, teams, players, questions, answers } = await load(hostId, gameId);
      const player = players.find((candidate) => candidate.id === playerId);
      if (!player) {
        throw new NotFoundError();
      }
      const byPosition = new Map(
        answers.filter((answer) => answer.playerId === playerId).map((answer) => [answer.position, answer]),
      );
      return {
        game: { id: game.id, title: game.title, mode: game.mode },
        player: {
          id: player.id,
          nickname: player.nickname,
          teamName: teams.find((team) => team.id === player.teamId)?.name ?? null,
          rank: player.rank,
          score: player.score,
          totalPlayers: players.length,
        },
        questions: questions.map(({ position, snapshot }) => {
          const answer = byPosition.get(position);
          return {
            position,
            text: snapshot.text,
            type: snapshot.type,
            answered: answer !== undefined,
            choice: answer ? displayChoice(snapshot, answer.choice) : null,
            correctAnswer: displayCorrect(snapshot),
            correct: answer?.isCorrect ?? false,
            responseMs: answer?.responseMs ?? null,
            points: answer?.points ?? 0,
            streak: answer?.streak ?? 0,
          };
        }),
      };
    },

    async exportCsv(hostId: string, gameId: string): Promise<string> {
      const { teams, players, questions, answers } = await load(hostId, gameId);
      const teamName = new Map(teams.map((team) => [team.id, team.name]));
      const byKey = new Map<string, ReportAnswer>(answers.map((answer) => [`${answer.playerId}:${answer.position}`, answer]));
      const lines = [CSV_HEADER.map(csvCell).join(";")];
      for (const player of players) {
        for (const { position, snapshot } of questions) {
          const answer = byKey.get(`${player.id}:${position}`);
          const correct = answer?.isCorrect ?? false;
          lines.push(
            [
              player.rank,
              player.nickname,
              player.teamId ? (teamName.get(player.teamId) ?? "") : "",
              player.score,
              position + 1,
              snapshot.text,
              answer ? displayChoice(snapshot, answer.choice) : "",
              correct ? "oui" : "non",
              answer ? answer.responseMs : "",
              answer ? answer.points : 0,
              answer ? answer.streak : 0,
            ]
              .map(csvCell)
              .join(";"),
          );
        }
      }
      return `\uFEFF${lines.join("\r\n")}\r\n`;
    },
  };
}

export type ReportService = ReturnType<typeof createReportService>;
