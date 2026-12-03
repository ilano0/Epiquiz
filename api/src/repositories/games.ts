import type { Pool } from "pg";
import { withTransaction } from "../db/transaction.js";
import type { Team } from "../game/engine.js";
import type { Question } from "./quizzes.js";

export interface GameRecord {
  id: string;
  quizId: string;
  hostId: string;
  pin: string;
  mode: string;
  status: "lobby" | "running" | "finished";
}

export interface FinalPlayer {
  id: string;
  teamId: string | null;
  nickname: string;
  joinedAt: number;
  score: number;
  rank: number;
}

export interface FinalAnswer {
  playerId: string;
  position: number;
  choice: unknown;
  isCorrect: boolean;
  responseMs: number;
  points: number;
  streak: number;
}

export class PinConflictError extends Error {
  constructor() {
    super("pin_conflict");
  }
}

interface GameRow {
  id: string;
  quiz_id: string;
  host_id: string;
  pin: string;
  mode: string;
  status: GameRecord["status"];
}

function toRecord(row: GameRow): GameRecord {
  return {
    id: row.id,
    quizId: row.quiz_id,
    hostId: row.host_id,
    pin: row.pin,
    mode: row.mode,
    status: row.status,
  };
}

export function createGameRepository(pool: Pool) {
  return {
    async create(input: {
      id: string;
      quizId: string;
      hostId: string;
      pin: string;
      mode: GameRecord["mode"];
      teams: Team[];
      questions: Question[];
    }): Promise<GameRecord> {
      try {
        return await withTransaction(pool, async (client) => {
          const result = await client.query<GameRow>(
            `INSERT INTO games (id, quiz_id, host_id, pin, mode)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, quiz_id, host_id, pin, mode, status`,
            [input.id, input.quizId, input.hostId, input.pin, input.mode],
          );
          if (input.teams.length > 0) {
            await client.query(
              `INSERT INTO teams (id, game_id, name)
               SELECT t.id, $1, t.name
                 FROM jsonb_to_recordset($2::jsonb) AS t(id uuid, name text)`,
              [input.id, JSON.stringify(input.teams.map(({ id, name }) => ({ id, name })))],
            );
          }
          await client.query(
            `INSERT INTO game_questions (game_id, position, question_snapshot)
             SELECT $1, ordinality - 1, snapshot
               FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS t(snapshot, ordinality)`,
            [input.id, JSON.stringify(input.questions)],
          );
          return toRecord(result.rows[0]!);
        });
      } catch (err) {
        if (
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          err.code === "23505" &&
          "constraint" in err &&
          err.constraint === "games_active_pin_unique"
        ) {
          throw new PinConflictError();
        }
        throw err;
      }
    },

    async findActive(gameId: string, hostId: string): Promise<GameRecord | null> {
      const result = await pool.query<GameRow>(
        `SELECT id, quiz_id, host_id, pin, mode, status
           FROM games
          WHERE id = $1 AND host_id = $2 AND status <> 'finished'`,
        [gameId, hostId],
      );
      const row = result.rows[0];
      return row ? toRecord(row) : null;
    },

    async getQuestion(gameId: string, position: number): Promise<Question | null> {
      const result = await pool.query<{ question_snapshot: Question }>(
        "SELECT question_snapshot FROM game_questions WHERE game_id = $1 AND position = $2",
        [gameId, position],
      );
      return result.rows[0]?.question_snapshot ?? null;
    },

    async markRunning(gameId: string): Promise<void> {
      await pool.query(
        "UPDATE games SET status = 'running', started_at = now() WHERE id = $1 AND status = 'lobby'",
        [gameId],
      );
    },

    async finish(gameId: string, players: FinalPlayer[], answers: FinalAnswer[]): Promise<void> {
      await withTransaction(pool, async (client) => {
        const updated = await client.query(
          "UPDATE games SET status = 'finished', finished_at = now() WHERE id = $1 AND status <> 'finished'",
          [gameId],
        );
        if (updated.rowCount === 0) {
          return;
        }
        if (players.length > 0) {
          await client.query(
            `INSERT INTO players (id, game_id, team_id, nickname, final_score, final_rank, joined_at)
             SELECT p.id, $1, p.team_id, p.nickname, p.score, p.rank, to_timestamp(p.joined_at / 1000.0)
               FROM jsonb_to_recordset($2::jsonb)
                 AS p(id uuid, team_id uuid, nickname text, score integer, rank integer, joined_at bigint)`,
            [
              gameId,
              JSON.stringify(
                players.map((player) => ({
                  id: player.id,
                  team_id: player.teamId,
                  nickname: player.nickname,
                  score: player.score,
                  rank: player.rank,
                  joined_at: player.joinedAt,
                })),
              ),
            ],
          );
        }
        if (answers.length > 0) {
          await client.query(
            `INSERT INTO answers (game_question_id, player_id, choice, is_correct, response_ms, points, streak)
             SELECT gq.id, a.player_id, a.choice, a.is_correct, a.response_ms, a.points, a.streak
               FROM jsonb_to_recordset($2::jsonb)
                 AS a(player_id uuid, position integer, choice jsonb, is_correct boolean,
                      response_ms integer, points integer, streak integer)
               JOIN game_questions gq ON gq.game_id = $1 AND gq.position = a.position`,
            [
              gameId,
              JSON.stringify(
                answers.map((answer) => ({
                  player_id: answer.playerId,
                  position: answer.position,
                  choice: answer.choice,
                  is_correct: answer.isCorrect,
                  response_ms: answer.responseMs,
                  points: answer.points,
                  streak: answer.streak,
                })),
              ),
            ],
          );
        }
      });
    },
  };
}

export type GameRepository = ReturnType<typeof createGameRepository>;
