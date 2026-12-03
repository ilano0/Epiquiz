import type { Pool } from "pg";
import { withTransaction } from "../../db/transaction.js";
import { InvalidOrderError, QuestionLimitError } from "./errors.js";
import { insertOptions, loadQuestions, lockQuiz, touchQuiz } from "./rows.js";
import { MAX_QUESTIONS_PER_QUIZ, type Question, type QuestionInput } from "./types.js";

export function createQuestionStore(pool: Pool) {
  return {
    addQuestion(quizId: string, ownerId: string, input: QuestionInput): Promise<Question | null> {
      return withTransaction(pool, async (client) => {
        if (!(await lockQuiz(client, quizId, ownerId))) {
          return null;
        }

        const stats = await client.query<{ count: number; next: number }>(
          `SELECT count(*)::int AS count, COALESCE(max(position) + 1, 0)::int AS next
             FROM questions WHERE quiz_id = $1`,
          [quizId],
        );
        const { count, next } = stats.rows[0]!;
        if (count >= MAX_QUESTIONS_PER_QUIZ) {
          throw new QuestionLimitError();
        }

        const inserted = await client.query<{ id: string }>(
          `INSERT INTO questions (quiz_id, position, type, text, duration_s, points)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [quizId, next, input.type, input.text, input.durationS, input.points],
        );
        const questionId = inserted.rows[0]!.id;
        await insertOptions(client, questionId, input.options);
        await touchQuiz(client, quizId);
        return (await loadQuestions(client, quizId, questionId))[0]!;
      });
    },
    updateQuestion(
      quizId: string,
      ownerId: string,
      questionId: string,
      input: QuestionInput,
    ): Promise<Question | null> {
      return withTransaction(pool, async (client) => {
        if (!(await lockQuiz(client, quizId, ownerId))) {
          return null;
        }

        const updated = await client.query(
          `UPDATE questions
              SET type = $3, text = $4, duration_s = $5, points = $6
            WHERE id = $1 AND quiz_id = $2`,
          [questionId, quizId, input.type, input.text, input.durationS, input.points],
        );
        if ((updated.rowCount ?? 0) === 0) {
          return null;
        }

        await client.query("DELETE FROM options WHERE question_id = $1", [questionId]);
        await insertOptions(client, questionId, input.options);
        await touchQuiz(client, quizId);
        return (await loadQuestions(client, quizId, questionId))[0]!;
      });
    },
    removeQuestion(quizId: string, ownerId: string, questionId: string): Promise<boolean> {
      return withTransaction(pool, async (client) => {
        if (!(await lockQuiz(client, quizId, ownerId))) {
          return false;
        }

        const deleted = await client.query("DELETE FROM questions WHERE id = $1 AND quiz_id = $2", [
          questionId,
          quizId,
        ]);
        if ((deleted.rowCount ?? 0) === 0) {
          return false;
        }

        await client.query(
          `UPDATE questions q
              SET position = r.rn
             FROM (SELECT id, (row_number() OVER (ORDER BY position) - 1)::int AS rn
                     FROM questions WHERE quiz_id = $1) r
            WHERE q.id = r.id AND q.position <> r.rn`,
          [quizId],
        );
        await touchQuiz(client, quizId);
        return true;
      });
    },
    reorderQuestions(quizId: string, ownerId: string, questionIds: string[]): Promise<boolean> {
      return withTransaction(pool, async (client) => {
        if (!(await lockQuiz(client, quizId, ownerId))) {
          return false;
        }

        const existing = await client.query<{ id: string }>("SELECT id FROM questions WHERE quiz_id = $1", [quizId]);
        const existingIds = new Set(existing.rows.map((row) => row.id));
        const requested = new Set(questionIds);
        const sameSet =
          requested.size === questionIds.length &&
          requested.size === existingIds.size &&
          questionIds.every((id) => existingIds.has(id));
        if (!sameSet) {
          throw new InvalidOrderError();
        }

        await client.query(
          `UPDATE questions q
              SET position = (t.pos - 1)::int
             FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, pos)
            WHERE q.id = t.id AND q.quiz_id = $1`,
          [quizId, questionIds],
        );
        await touchQuiz(client, quizId);
        return true;
      });
    },
  };
}
