import type { Pool } from "pg";
import { createQuestionStore } from "./quizzes/questionStore.js";
import { createQuizStore } from "./quizzes/quizStore.js";

export * from "./quizzes/errors.js";
export * from "./quizzes/types.js";

export function createQuizRepository(pool: Pool) {
  return {
    ...createQuizStore(pool),
    ...createQuestionStore(pool),
  };
}

export type QuizRepository = ReturnType<typeof createQuizRepository>;
