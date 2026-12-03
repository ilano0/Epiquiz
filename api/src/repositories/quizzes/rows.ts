import type { Pool, PoolClient } from "pg";
import type { Option, OptionInput, Question, QuestionType } from "./types.js";

export interface QuizRow {
  id: string;
  title: string;
  description: string;
  created_at: Date;
  updated_at: Date;
}

interface QuestionRow {
  id: string;
  position: number;
  type: QuestionType;
  text: string;
  media_key: string | null;
  duration_s: number;
  points: number;
  settings: Record<string, unknown>;
}

interface OptionRow {
  id: string;
  question_id: string;
  position: number;
  text: string;
  media_key: string | null;
  is_correct: boolean;
}

type Db = Pool | PoolClient;

function toOption(row: OptionRow): Option {
  return {
    id: row.id,
    position: row.position,
    text: row.text,
    mediaKey: row.media_key,
    isCorrect: row.is_correct,
  };
}

function toQuestion(row: QuestionRow, options: Option[]): Question {
  return {
    id: row.id,
    position: row.position,
    type: row.type,
    text: row.text,
    mediaKey: row.media_key,
    durationS: row.duration_s,
    points: row.points,
    settings: row.settings,
    options,
  };
}

export async function loadQuestions(db: Db, quizId: string, questionId: string | null = null): Promise<Question[]> {
  const questions = await db.query<QuestionRow>(
    `SELECT id, position, type, text, media_key, duration_s, points, settings
       FROM questions
      WHERE quiz_id = $1 AND ($2::uuid IS NULL OR id = $2::uuid)
      ORDER BY position`,
    [quizId, questionId],
  );
  if (questions.rows.length === 0) {
    return [];
  }

  const options = await db.query<OptionRow>(
    `SELECT id, question_id, position, text, media_key, is_correct
       FROM options
      WHERE question_id = ANY($1::uuid[])
      ORDER BY position`,
    [questions.rows.map((row) => row.id)],
  );

  const byQuestion = new Map<string, Option[]>();
  for (const row of options.rows) {
    const list = byQuestion.get(row.question_id) ?? [];
    list.push(toOption(row));
    byQuestion.set(row.question_id, list);
  }
  return questions.rows.map((row) => toQuestion(row, byQuestion.get(row.id) ?? []));
}

export async function lockQuiz(client: PoolClient, quizId: string, ownerId: string): Promise<boolean> {
  const result = await client.query(
    "SELECT 1 FROM quizzes WHERE id = $1 AND owner_id = $2 FOR UPDATE",
    [quizId, ownerId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function insertOptions(client: PoolClient, questionId: string, options: OptionInput[]): Promise<void> {
  await client.query(
    `INSERT INTO options (question_id, position, text, is_correct)
     SELECT $1::uuid, (t.pos - 1)::int, t.text, t.is_correct
       FROM unnest($2::text[], $3::boolean[]) WITH ORDINALITY AS t(text, is_correct, pos)`,
    [questionId, options.map((o) => o.text), options.map((o) => o.isCorrect)],
  );
}

export async function touchQuiz(client: PoolClient, quizId: string): Promise<void> {
  await client.query("UPDATE quizzes SET updated_at = now() WHERE id = $1", [quizId]);
}
