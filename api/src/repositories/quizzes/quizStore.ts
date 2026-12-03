import type { Pool } from "pg";
import { QuizInUseError } from "./errors.js";
import { loadQuestions, type QuizRow } from "./rows.js";
import type { Quiz, QuizSummary } from "./types.js";

const RESTRICT_VIOLATIONS = new Set(["23001", "23503"]);

export function createQuizStore(pool: Pool) {
  return {
    async list(ownerId: string): Promise<QuizSummary[]> {
      const result = await pool.query<QuizRow & { question_count: number }>(
        `SELECT q.id, q.title, q.description, q.created_at, q.updated_at,
                count(qs.id)::int AS question_count
           FROM quizzes q
           LEFT JOIN questions qs ON qs.quiz_id = q.id
          WHERE q.owner_id = $1
          GROUP BY q.id
          ORDER BY q.updated_at DESC`,
        [ownerId],
      );
      return result.rows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        questionCount: row.question_count,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    },
    async get(quizId: string, ownerId: string): Promise<Quiz | null> {
      const result = await pool.query<QuizRow>(
        `SELECT id, title, description, created_at, updated_at
           FROM quizzes WHERE id = $1 AND owner_id = $2`,
        [quizId, ownerId],
      );
      const row = result.rows[0];
      if (!row) {
        return null;
      }
      return {
        id: row.id,
        title: row.title,
        description: row.description,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        questions: await loadQuestions(pool, quizId),
      };
    },
    async create(ownerId: string, input: { title: string; description: string }): Promise<Quiz> {
      const result = await pool.query<QuizRow>(
        `INSERT INTO quizzes (owner_id, title, description)
         VALUES ($1, $2, $3)
         RETURNING id, title, description, created_at, updated_at`,
        [ownerId, input.title, input.description],
      );
      const row = result.rows[0]!;
      return {
        id: row.id,
        title: row.title,
        description: row.description,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        questions: [],
      };
    },
    async update(
      quizId: string,
      ownerId: string,
      patch: { title?: string | undefined; description?: string | undefined },
    ): Promise<boolean> {
      const result = await pool.query(
        `UPDATE quizzes
            SET title = COALESCE($3, title),
                description = COALESCE($4, description)
          WHERE id = $1 AND owner_id = $2`,
        [quizId, ownerId, patch.title ?? null, patch.description ?? null],
      );
      return (result.rowCount ?? 0) > 0;
    },
    async remove(quizId: string, ownerId: string): Promise<boolean> {
      try {
        const result = await pool.query("DELETE FROM quizzes WHERE id = $1 AND owner_id = $2", [quizId, ownerId]);
        return (result.rowCount ?? 0) > 0;
      } catch (err) {
        if (
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          typeof err.code === "string" &&
          RESTRICT_VIOLATIONS.has(err.code)
        ) {
          throw new QuizInUseError();
        }
        throw err;
      }
    },
  };
}
