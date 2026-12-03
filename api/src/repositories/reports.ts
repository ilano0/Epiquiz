import type { Pool } from "pg";
import type { Question } from "./quizzes.js";

export interface HistoryRow {
  id: string;
  title: string;
  mode: string;
  pin: string;
  startedAt: Date | null;
  finishedAt: Date;
  playerCount: number;
  questionCount: number;
  averageScore: number;
}

export interface ReportGame {
  id: string;
  title: string;
  mode: string;
  pin: string;
  startedAt: Date | null;
  finishedAt: Date;
}

export interface ReportTeam {
  id: string;
  name: string;
}

export interface ReportPlayer {
  id: string;
  teamId: string | null;
  nickname: string;
  score: number;
  rank: number;
}

export interface ReportQuestion {
  position: number;
  snapshot: Question;
}

export interface ReportAnswer {
  playerId: string;
  position: number;
  choice: number[] | string;
  isCorrect: boolean;
  responseMs: number;
  points: number;
  streak: number;
}

export function createReportRepository(pool: Pool) {
  return {
    async listFinished(hostId: string): Promise<HistoryRow[]> {
      const result = await pool.query<{
        id: string;
        title: string;
        mode: string;
        pin: string;
        started_at: Date | null;
        finished_at: Date;
        player_count: number;
        question_count: number;
        average_score: number;
      }>(
        `SELECT g.id, q.title, g.mode, g.pin, g.started_at, g.finished_at,
                (SELECT count(*)::int FROM players p WHERE p.game_id = g.id) AS player_count,
                (SELECT count(*)::int FROM game_questions gq WHERE gq.game_id = g.id) AS question_count,
                (SELECT coalesce(round(avg(p.final_score)), 0)::int FROM players p WHERE p.game_id = g.id) AS average_score
           FROM games g
           JOIN quizzes q ON q.id = g.quiz_id
          WHERE g.host_id = $1 AND g.status = 'finished'
          ORDER BY g.finished_at DESC
          LIMIT 200`,
        [hostId],
      );
      return result.rows.map((row) => ({
        id: row.id,
        title: row.title,
        mode: row.mode,
        pin: row.pin,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        playerCount: row.player_count,
        questionCount: row.question_count,
        averageScore: row.average_score,
      }));
    },

    async getFinished(gameId: string, hostId: string): Promise<ReportGame | null> {
      const result = await pool.query<{
        id: string;
        title: string;
        mode: string;
        pin: string;
        started_at: Date | null;
        finished_at: Date;
      }>(
        `SELECT g.id, q.title, g.mode, g.pin, g.started_at, g.finished_at
           FROM games g
           JOIN quizzes q ON q.id = g.quiz_id
          WHERE g.id = $1 AND g.host_id = $2 AND g.status = 'finished'`,
        [gameId, hostId],
      );
      const row = result.rows[0];
      return row
        ? {
            id: row.id,
            title: row.title,
            mode: row.mode,
            pin: row.pin,
            startedAt: row.started_at,
            finishedAt: row.finished_at,
          }
        : null;
    },

    async getTeams(gameId: string): Promise<ReportTeam[]> {
      const result = await pool.query<{ id: string; name: string }>(
        "SELECT id, name FROM teams WHERE game_id = $1 ORDER BY name",
        [gameId],
      );
      return result.rows;
    },

    async getPlayers(gameId: string): Promise<ReportPlayer[]> {
      const result = await pool.query<{
        id: string;
        team_id: string | null;
        nickname: string;
        final_score: number | null;
        final_rank: number | null;
      }>(
        `SELECT id, team_id, nickname, final_score, final_rank
           FROM players
          WHERE game_id = $1
          ORDER BY final_rank NULLS LAST, joined_at`,
        [gameId],
      );
      return result.rows.map((row) => ({
        id: row.id,
        teamId: row.team_id,
        nickname: row.nickname,
        score: row.final_score ?? 0,
        rank: row.final_rank ?? 0,
      }));
    },

    async getQuestions(gameId: string): Promise<ReportQuestion[]> {
      const result = await pool.query<{ position: number; question_snapshot: Question }>(
        "SELECT position, question_snapshot FROM game_questions WHERE game_id = $1 ORDER BY position",
        [gameId],
      );
      return result.rows.map((row) => ({ position: row.position, snapshot: row.question_snapshot }));
    },

    async getAnswers(gameId: string): Promise<ReportAnswer[]> {
      const result = await pool.query<{
        player_id: string;
        position: number;
        choice: number[] | string;
        is_correct: boolean;
        response_ms: number;
        points: number;
        streak: number;
      }>(
        `SELECT a.player_id, gq.position, a.choice, a.is_correct, a.response_ms, a.points, a.streak
           FROM answers a
           JOIN game_questions gq ON gq.id = a.game_question_id
          WHERE gq.game_id = $1`,
        [gameId],
      );
      return result.rows.map((row) => ({
        playerId: row.player_id,
        position: row.position,
        choice: row.choice,
        isCorrect: row.is_correct,
        responseMs: row.response_ms,
        points: row.points,
        streak: row.streak,
      }));
    },
  };
}

export type ReportRepository = ReturnType<typeof createReportRepository>;
